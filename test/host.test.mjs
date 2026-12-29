import test from 'node:test'
import assert from 'node:assert/strict'
import { createApi, apply, normalizeSelection, isLocalRequest, SeatError, ROUTE_PREFIX } from '../lib/index.js'

function makeAgent({ id, model, header }) {
  let current = { ...model }
  return {
    id,
    session: {
      header,
      requestHeader: () => ({ config: { ...current } }),
      append(type, data) { if (type === 'model/selection') current = { ...data } },
    },
    model: {
      current: () => ({ ...current }),
      select(selection) { current = { ...selection } },
    },
    get current() { return current },
  }
}

function makeHost(options = {}) {
  const { live = true, mode = 'continuable' } = options
  const allowRoutes = Object.hasOwn(options, 'allowRoutes') ? options.allowRoutes : [{ provider: 'prov1', model: 'm1' }, { provider: 'prov1', model: 'm2' }]
  const leadHeader = { id: 'lead', origin: 'top' }
  const childHeader = { id: 's1', origin: 'subagent', parentSession: 'lead', title: 'worker' }
  const initialSelection = { provider: 'prov1', model: 'm1' }
  const lead = makeAgent({ id: 'lead', model: initialSelection, header: leadHeader })
  const child = makeAgent({ id: 's1', model: initialSelection, header: childHeader })
  const agents = new Map([['lead', lead]])
  const sessions = new Map()
  if (live) {
    agents.set('s1', child)
    sessions.set('s1', child.session)
  }
  const headers = new Map([['lead', leadHeader], ['s1', childHeader]])
  const projectionValues = new Map([
    ['s1', {
      subagent: { mode, label: 'worker' },
      modelSelection: { lastUsed: { ...initialSelection }, pending: null },
    }],
  ])
  const subagentCalls = []
  const routes = []
  const setProjection = (id, selection) => {
    const values = projectionValues.get(id) ?? {}
    values.modelSelection = { lastUsed: { ...selection }, pending: null }
    projectionValues.set(id, values)
  }
  const ctx = {
    agents: { get: (id) => agents.get(id), list: () => [...agents.values()] },
    logger: { info() {}, warn() {} },
    inject: (names, callback) => {
      if (Array.isArray(names) && names.includes('webServer')) {
        callback({
          effect: (fn) => { fn(); return () => {} },
          webServer: { register: (route) => { routes.push(route); return () => {} } },
        })
      }
    },
    get: (name) => {
      if (name === 'sessions') return { get: (id) => sessions.get(id) }
      if (name === 'sessionProjections') return {
        getProjections: (session, keys) => {
          const id = session?.header?.id ?? session?.id
          const values = projectionValues.get(id) ?? {}
          const selected = {}
          for (const key of keys ?? Object.keys(values)) {
            if (values[key] !== undefined) selected[key] = values[key]
          }
          return { values: selected }
        },
      }
      if (name === 'sessionQuery') return {
        observeSession: async (id) => {
          const header = headers.get(id)
          if (header === undefined) throw new Error('not found')
          return {
            source: 'prepared',
            header,
            projections: { values: projectionValues.get(id) ?? {} },
            data: { append() { throw new Error('readonly') } },
            [Symbol.dispose]() {},
          }
        },
      }
      if (name === 'llm') return {
        listProviders: () => [{ id: 'prov1' }, { id: 'prov2' }],
        resolveModelInfo: async (provider, model) => {
          if (model === 'm9') throw new Error('model not found')
          return { reasoning: { efforts: [{ id: 'low' }, { id: 'high' }] } }
        },
      }
      if (name === 'subagentModelSelection') return {
        allowedRoutes: () => {
          if (allowRoutes instanceof Error) throw allowRoutes
          return allowRoutes
        },
      }
      if (name === 'subagents') return {
        selectModel: async (childId, selection, authority, signal) => {
          subagentCalls.push({ childId, selection: { ...selection }, authority, aborted: signal.aborted })
          setProjection(childId, selection)
          const liveAgent = agents.get(childId)
          if (liveAgent !== undefined) liveAgent.model.select(selection)
          return { ...selection }
        },
      }
      return undefined
    },
  }
  return { ctx, lead, child, agents, sessions, subagentCalls, routes, headerMap: headers, projectionValues }
}

async function httpCall(api, { method = 'GET', path, body, remoteAddress = '127.0.0.1' }) {
  const response = { statusCode: 0, headers: {}, body: '', setHeader(k, v) { this.headers[k] = v }, end(value) { this.body = value } }
  const request = {
    method,
    url: ROUTE_PREFIX + path,
    socket: { remoteAddress },
    async *[Symbol.asyncIterator]() { if (body !== undefined) yield Buffer.from(JSON.stringify(body)) },
  }
  await api.handleHttp(request, response)
  return { status: response.statusCode, headers: response.headers, json: response.body === '' ? undefined : JSON.parse(response.body) }
}

test('normalizeSelection requires provider and model together', () => {
  assert.deepEqual(normalizeSelection({ provider: 'p', model: 'm' }), { provider: 'p', model: 'm' })
  assert.deepEqual(normalizeSelection({ provider: 'p', model: 'm', reasoningEffort: 'high' }), { provider: 'p', model: 'm', reasoningEffort: 'high' })
  assert.throws(() => normalizeSelection({ provider: 'p' }), (error) => error instanceof SeatError && error.code === 'invalid-selection')
  assert.throws(() => normalizeSelection({ provider: 'p', model: 'm', reasoningEffort: '' }), (error) => error instanceof SeatError && error.code === 'invalid-selection')
})

test('live continuable subagent selects through ctx.subagents.selectModel', async () => {
  const h = makeHost()
  const api = createApi(h.ctx)
  const result = await api.select('s1', { provider: 'prov1', model: 'm2' })
  assert.equal(result.applied, 'live')
  assert.equal(result.via, 'subagents-select-model')
  assert.equal(h.child.current.model, 'm2')
  assert.equal(h.subagentCalls.length, 1)
  assert.deepEqual(h.subagentCalls[0].authority, { kind: 'user' })
  assert.equal(h.subagentCalls[0].childId, 's1')
  const state = await api.state('s1')
  assert.equal(state.subagent, true)
  assert.equal(state.teammate, true)
  assert.equal(state.mode, 'continuable')
  assert.equal(state.live, true)
  assert.equal(state.current.model, 'm2')
  assert.equal(state.source, 'agent')
})

test('dormant continuable subagent records selection durably without waking', async () => {
  const h = makeHost({ live: false })
  const api = createApi(h.ctx)
  const result = await api.select('s1', { provider: 'prov1', model: 'm2' })
  assert.equal(result.applied, 'recorded')
  assert.equal(result.via, 'subagents-select-model')
  assert.equal(h.child.current.model, 'm1')
  const state = await api.state('s1')
  assert.equal(state.subagent, true)
  assert.equal(state.live, false)
  assert.equal(state.current.model, 'm2')
  assert.equal(state.source, 'session')
})

test('live non-continuable subagent applies through the Agent model facade', async () => {
  const h = makeHost({ mode: 'one-shot' })
  const api = createApi(h.ctx)
  const result = await api.select('s1', { provider: 'prov1', model: 'm2' })
  assert.equal(result.applied, 'live')
  assert.equal(result.via, 'agent-model')
  assert.equal(h.child.current.model, 'm2')
  assert.equal(h.subagentCalls.length, 0)
  const state = await api.state('s1')
  assert.equal(state.mode, 'one-shot')
  assert.equal(state.live, true)
  assert.equal(state.current.model, 'm2')
  assert.equal(state.source, 'agent')
})

test('dormant non-continuable subagent refuses selection', async () => {
  const h = makeHost({ live: false, mode: 'one-shot' })
  const api = createApi(h.ctx)
  await assert.rejects(api.select('s1', { provider: 'prov1', model: 'm2' }), (error) => error instanceof SeatError && error.code === 'subagent-not-live' && error.status === 409)
})

test('rejects top-level sessions but accepts durable subagent evidence', async () => {
  const h = makeHost({ live: false })
  const api = createApi(h.ctx)
  await assert.rejects(api.select('lead', { provider: 'prov1', model: 'm1' }), (error) => error instanceof SeatError && error.code === 'not-a-subagent')
  await assert.rejects(api.select('lead', { parentSessionId: 'lead', provider: 'prov1', model: 'm1' }), (error) => error instanceof SeatError && error.code === 'not-a-subagent')
  const result = await api.select('s1', { provider: 'prov1', model: 'm2' })
  assert.equal(result.applied, 'recorded')
  const leadState = await api.state('lead')
  assert.equal(leadState.subagent, false)
  assert.equal(leadState.reason, 'not-a-subagent')
})

test('rejects unknown routes, bad efforts and allowlist misses', async () => {
  const h = makeHost()
  const api = createApi(h.ctx)
  await assert.rejects(api.select('s1', { provider: 'prov2', model: 'm2' }), (error) => error instanceof SeatError && error.code === 'route-not-allowed')
  await assert.rejects(api.select('s1', { provider: 'prov1', model: 'm9' }), (error) => error instanceof SeatError && error.code === 'unknown-model')
  await assert.rejects(api.select('s1', { provider: 'prov1', model: 'm2', reasoningEffort: 'max' }), (error) => error instanceof SeatError && error.code === 'unknown-effort')
  const ok = await api.select('s1', { provider: 'prov1', model: 'm2', reasoningEffort: 'high' })
  assert.equal(ok.current.reasoningEffort, 'high')
})

test('allowlist disabled means any registered route is accepted', async () => {
  const h = makeHost({ allowRoutes: undefined })
  const api = createApi(h.ctx)
  const result = await api.select('s1', { provider: 'prov2', model: 'm2' })
  assert.equal(result.ok, true)
  assert.equal(result.current.provider, 'prov2')
})

test('invalid allowlist settings surface as policy-invalid', async () => {
  const h = makeHost({ allowRoutes: new Error('broken settings') })
  const api = createApi(h.ctx)
  await assert.rejects(api.select('s1', { provider: 'prov1', model: 'm2' }), (error) => error instanceof SeatError && error.code === 'policy-invalid')
})

test('HTTP surface: health, state, select are loopback JSON', async () => {
  const h = makeHost()
  const api = createApi(h.ctx)
  const health = await httpCall(api, { path: '/health' })
  assert.equal(health.status, 200)
  assert.equal(health.json.ok, true)
  assert.equal(health.json.name, 'dsh-subagent-model-selection')
  const state = await httpCall(api, { path: '/state?sessionId=s1' })
  assert.equal(state.status, 200)
  assert.equal(state.json.subagent, true)
  const selected = await httpCall(api, { method: 'POST', path: '/select', body: { sessionId: 's1', provider: 'prov1', model: 'm2' } })
  assert.equal(selected.status, 200)
  assert.equal(selected.json.applied, 'live')
  const forbidden = await httpCall(api, { path: '/health', remoteAddress: '10.0.0.1' })
  assert.equal(forbidden.status, 403)
  const badJsonResponse = { statusCode: 0, headers: {}, body: '', setHeader(k, v) { this.headers[k] = v }, end(value) { this.body = value } }
  await api.handleHttp({
    method: 'POST', url: ROUTE_PREFIX + '/select', socket: { remoteAddress: '127.0.0.1' },
    async *[Symbol.asyncIterator]() { yield Buffer.from('{') },
  }, badJsonResponse)
  assert.equal(badJsonResponse.statusCode, 400)
  assert.equal(JSON.parse(badJsonResponse.body).code, 'invalid-json')
})

test('apply wires only the prefix route', () => {
  const h = makeHost()
  const api = apply(h.ctx, {})
  assert.equal(typeof api.select, 'function')
  assert.equal(h.routes.length, 1)
  assert.equal(h.routes[0].kind, 'prefix')
  assert.equal(h.routes[0].path, ROUTE_PREFIX)
  assert.equal(isLocalRequest({ socket: { remoteAddress: '10.0.0.1' } }), false)
})
