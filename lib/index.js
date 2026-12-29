export const name = 'dsh-subagent-model-selection'
export const inject = ['agents', 'llm']
export const ROUTE_PREFIX = '/dsh-subagent-model'
const ALLOWLIST_ENTRY = 'subagent-model-selection-settings'

export class SeatError extends Error {
  constructor(status, code, message) {
    super(message)
    this.name = 'SeatError'
    this.status = status
    this.code = code
  }
}

function service(ctx, name) {
  try {
    const viaGet = ctx.get?.(name)
    if (viaGet !== undefined && viaGet !== null) return viaGet
  } catch { /* probe-safe */ }
  try { return ctx?.[name] } catch { return undefined }
}

export function sameSelection(left, right) {
  if (left === null || left === undefined || right === null || right === undefined) return left === right
  return left.provider === right.provider
    && left.model === right.model
    && (left.reasoningEffort ?? undefined) === (right.reasoningEffort ?? undefined)
}

export function normalizeSelection(input) {
  const source = input ?? {}
  const provider = source.provider
  const model = source.model
  const effort = source.reasoningEffort
  for (const [field, value] of [['provider', provider], ['model', model], ['reasoningEffort', effort]]) {
    if (value !== undefined && (typeof value !== 'string' || value.length === 0)) {
      throw new SeatError(400, 'invalid-selection', field + ' must be a non-empty string when supplied')
    }
  }
  if (typeof provider !== 'string' || typeof model !== 'string') {
    throw new SeatError(400, 'invalid-selection', 'provider and model are required together')
  }
  return {
    provider,
    model,
    ...effort === undefined ? {} : { reasoningEffort: effort },
  }
}

export function isLocalRequest(request) {
  const address = request?.socket?.remoteAddress ?? request?.connection?.remoteAddress ?? ''
  return address === '' || address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1'
}

function validSelection(value) {
  if (value !== null && typeof value === 'object' && typeof value.provider === 'string' && typeof value.model === 'string') {
    return { provider: value.provider, model: value.model, ...value.reasoningEffort === undefined ? {} : { reasoningEffort: value.reasoningEffort } }
  }
  return undefined
}

function selectionFromAgent(agent) {
  try {
    return validSelection(agent?.model?.current?.())
  } catch { /* no model facade */ }
  return undefined
}

function projectionsFromSession(ctx, session) {
  try {
    const projections = service(ctx, 'sessionProjections')
    const snapshot = projections?.getProjections?.(session, ['subagent', 'modelSelection'])
    if (snapshot !== undefined && snapshot !== null && !('error' in snapshot)) return snapshot.values ?? {}
  } catch { /* no projections */ }
  return {}
}

function selectionFromProjections(values) {
  const state = values?.modelSelection
  return validSelection(state?.pending ?? state?.lastUsed)
}

function selectionFromHeader(session) {
  try {
    const config = session?.requestHeader?.()?.config
    if (config !== null && typeof config === 'object' && typeof config.provider === 'string' && typeof config.model === 'string') {
      return { provider: config.provider, model: config.model, ...config.reasoningEffort === undefined ? {} : { reasoningEffort: config.reasoningEffort } }
    }
  } catch { /* no header */ }
  return undefined
}

async function observeSession(ctx, sessionId) {
  const query = service(ctx, 'sessionQuery')
  if (query === undefined || query === null || typeof query.observeSession !== 'function') return undefined
  try {
    const lease = await query.observeSession(sessionId, { projectionMode: 'all' })
    return lease
  } catch {
    return undefined
  }
}

function disposeObservation(lease) {
  try {
    if (lease !== undefined && lease !== null && typeof lease[Symbol.dispose] === 'function') lease[Symbol.dispose]()
  } catch { /* already disposed */ }
}

async function resolveSubagent(ctx, sessionId, hint) {
  if (typeof sessionId !== 'string' || sessionId.length === 0) {
    return { ok: false, reason: 'invalid-session' }
  }
  let liveAgent
  try { liveAgent = ctx.agents?.get?.(sessionId) } catch { liveAgent = undefined }
  let liveSession
  if (liveAgent?.session !== undefined) liveSession = liveAgent.session
  else {
    try { liveSession = service(ctx, 'sessions')?.get?.(sessionId) } catch { liveSession = undefined }
  }
  let observation
  if (liveSession === undefined) observation = await observeSession(ctx, sessionId)
  try {
    const header = liveSession?.header ?? observation?.header
    const hintParent = typeof hint?.parentSessionId === 'string' && hint.parentSessionId.length > 0 ? hint.parentSessionId : undefined
    if (header === undefined) {
      return { ok: false, reason: hintParent === undefined ? 'session-unavailable' : 'not-a-subagent' }
    }
    const observedProjections = observation?.projections?.values ?? {}
    const sessionProjections = liveSession === undefined ? {} : projectionsFromSession(ctx, liveSession)
    const values = { ...observedProjections, ...sessionProjections }
    const subagentIdentity = values.subagent
    const mode = typeof subagentIdentity?.mode === 'string' ? subagentIdentity.mode : 'unknown'
    if (header.origin !== 'subagent' && subagentIdentity?.mode === undefined) {
      return { ok: false, reason: 'not-a-subagent' }
    }
    const parentSessionId = typeof header.parentSession === 'string' && header.parentSession.length > 0
      ? header.parentSession
      : hintParent
    const displayName = typeof subagentIdentity?.label === 'string' && subagentIdentity.label.length > 0
      ? subagentIdentity.label
      : (typeof header.title === 'string' && header.title.length > 0 ? header.title : 'subagent')
    return {
      ok: true,
      sessionId,
      liveAgent,
      session: liveSession,
      header,
      values,
      mode,
      parentSessionId,
      name: displayName,
      selection: selectionFromProjections(values)
        ?? (liveSession === undefined ? undefined : selectionFromAgent(liveAgent))
        ?? selectionFromHeader(liveSession),
    }
  } finally {
    disposeObservation(observation)
  }
}

async function validateSelection(ctx, raw) {
  const selection = normalizeSelection(raw)
  const llm = service(ctx, 'llm')
  if (llm === undefined || llm === null) {
    throw new SeatError(500, 'llm-unavailable', 'the LLM service is unavailable; cannot validate a model route')
  }
  let providers = []
  try {
    const listed = typeof llm.listProviders === 'function' ? llm.listProviders() : []
    providers = typeof listed?.then === 'function' ? await listed : listed
  } catch { providers = [] }
  if (Array.isArray(providers) && providers.length > 0 && !providers.some((entry) => entry?.id === selection.provider)) {
    throw new SeatError(400, 'unknown-provider', 'LLM provider "' + selection.provider + '" is not registered')
  }
  let info
  try {
    if (typeof llm.resolveModelInfo === 'function') info = await llm.resolveModelInfo(selection.provider, selection.model)
    else if (typeof llm.resolveCallConfig === 'function') info = await llm.resolveCallConfig({ provider: selection.provider, model: selection.model })
    else throw new Error('neither llm.resolveModelInfo nor llm.resolveCallConfig is available')
  } catch (error) {
    throw new SeatError(400, 'unknown-model', 'LLM route "' + selection.provider + '/' + selection.model + '" could not be resolved: ' + (error instanceof Error ? error.message : String(error)))
  }
  if (selection.reasoningEffort !== undefined) {
    const efforts = info?.reasoning?.efforts
    const available = Array.isArray(efforts) ? efforts.map((entry) => entry?.id).filter(Boolean) : []
    if (!available.includes(selection.reasoningEffort)) {
      throw new SeatError(400, 'unknown-effort', 'reasoning effort "' + selection.reasoningEffort + '" is not advertised by "' + selection.provider + '/' + selection.model + '"; available: ' + (available.join(', ') || '(none)'))
    }
  }
  const policy = service(ctx, 'subagentModelSelection')
  if (policy !== undefined && policy !== null && typeof policy.allowedRoutes === 'function') {
    let allowed
    try {
      allowed = policy.allowedRoutes()
    } catch (error) {
      throw new SeatError(400, 'policy-invalid', 'the subagent model-selection settings are invalid: ' + (error instanceof Error ? error.message : String(error)))
    }
    if (allowed !== undefined) {
      const routes = Array.isArray(allowed) ? allowed : []
      if (!routes.some((route) => route?.provider === selection.provider && route?.model === selection.model)) {
        throw new SeatError(403, 'route-not-allowed', 'route "' + selection.provider + '/' + selection.model + '" is not allowed for delegation by this profile; change ' + ALLOWLIST_ENTRY + ' or pick an allowed route')
      }
    }
  }
  return selection
}

function userAuthority() {
  return { kind: 'user' }
}

function abortSignal() {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(new Error('subagent model selection timed out')), 15000)
  timer.unref?.()
  return { signal: controller.signal, done: () => clearTimeout(timer) }
}

async function applyToSubagent(ctx, resolved, selection) {
  const subagents = service(ctx, 'subagents')
  if (subagents !== undefined && subagents !== null && typeof subagents.selectModel === 'function') {
    const { signal, done } = abortSignal()
    try {
      await subagents.selectModel(resolved.sessionId ?? resolved.header?.id, selection, userAuthority(), signal)
      return 'subagents-select-model'
    } finally {
      done()
    }
  }
  if (resolved.liveAgent !== undefined) return applyToAgent(ctx, resolved, selection)
  throw new SeatError(500, 'no-apply-path', 'the subagents service does not expose selectModel and the subagent is not live')
}

async function applyToAgent(ctx, resolved, selection) {
  const sessionId = resolved.sessionId ?? resolved.header?.id ?? resolved.liveAgent?.id
  let target = resolved.liveAgent
  if (target?.model === undefined || typeof target.model?.select !== 'function') {
    await Promise.resolve()
    target = ctx.agents?.get?.(sessionId) ?? target
  }
  if (target?.model !== undefined && typeof target.model.select === 'function') {
    target.model.select(selection)
    return 'agent-model'
  }
  if (resolved.session !== undefined && typeof resolved.session.append === 'function') {
    resolved.session.append('model/selection', selection)
    return 'session-append'
  }
  throw new SeatError(500, 'no-apply-path', 'no Agent model facade or writable Session was available')
}

function sendJson(response, status, value) {
  const body = JSON.stringify(value)
  try {
    response.statusCode = status
    response.setHeader('content-type', 'application/json; charset=utf-8')
    response.setHeader('cache-control', 'no-store')
    response.end(body)
  } catch { /* response already closed */ }
}

async function readJson(request) {
  let text = ''
  for await (const chunk of request) {
    text += chunk
    if (text.length > 65536) throw new SeatError(413, 'body-too-large', 'request body is too large')
  }
  if (text.trim() === '') return {}
  try { return JSON.parse(text) } catch { throw new SeatError(400, 'invalid-json', 'request body must be JSON') }
}

export function createApi(ctx, config = {}) {
  const log = {
    info: (message) => ctx.logger?.info?.(name + ': ' + message),
    warn: (message) => ctx.logger?.warn?.(name + ': ' + message),
  }

  async function state(sessionId, hint) {
    const resolved = await resolveSubagent(ctx, sessionId, hint)
    if (!resolved.ok) {
      return { ok: true, sessionId, subagent: false, current: null, source: 'none', reason: resolved.reason, live: false }
    }
    const live = selectionFromAgent(resolved.liveAgent)
    const projected = resolved.selection
    const header = resolved.liveAgent === undefined && resolved.session !== undefined ? selectionFromHeader(resolved.session) : undefined
    const current = resolved.liveAgent !== undefined
      ? (live ?? projected ?? header ?? null)
      : (projected ?? header ?? null)
    let source = 'none'
    if (resolved.liveAgent !== undefined && live !== undefined) source = 'agent'
    else if (projected !== undefined) source = 'session'
    else if (header !== undefined) source = 'request'
    return {
      ok: true,
      sessionId,
      subagent: true,
      teammate: resolved.mode === 'continuable',
      mode: resolved.mode,
      live: resolved.liveAgent !== undefined,
      name: resolved.name,
      parentSessionId: resolved.parentSessionId ?? null,
      current,
      pending: null,
      source,
    }
  }

  async function select(sessionId, raw) {
    const resolved = await resolveSubagent(ctx, sessionId, raw)
    if (!resolved.ok) {
      throw new SeatError(400, 'not-a-subagent', 'session "' + sessionId + '" is not an addressed subagent session (' + resolved.reason + ')')
    }
    const selection = await validateSelection(ctx, raw)
    if (resolved.liveAgent !== undefined || resolved.mode === 'continuable') {
      let via
      if (resolved.mode === 'continuable') via = await applyToSubagent(ctx, resolved, selection)
      else via = await applyToAgent(ctx, resolved, selection)
      const applied = resolved.liveAgent !== undefined ? 'live' : 'recorded'
      log.info((applied === 'live' ? 'applied ' : 'recorded ') + selection.provider + '/' + selection.model + ' to ' + sessionId + ' via ' + via)
      return { ok: true, sessionId, applied, via, current: selection }
    }
    throw new SeatError(409, 'subagent-not-live', 'subagent "' + sessionId + '" is not live and cannot record a model selection (mode: ' + resolved.mode + ')')
  }

  async function handleHttp(request, response) {
    if (!isLocalRequest(request)) {
      sendJson(response, 403, { ok: false, code: 'forbidden', error: 'this endpoint is loopback-only' })
      return
    }
    try {
      const url = new URL(request.url ?? '/', 'http://localhost')
      if (request.method === 'GET' && url.pathname === ROUTE_PREFIX + '/health') {
        sendJson(response, 200, { ok: true, name })
        return
      }
      if (request.method === 'GET' && url.pathname === ROUTE_PREFIX + '/state') {
        const sessionId = url.searchParams.get('sessionId') ?? ''
        if (sessionId === '') throw new SeatError(400, 'invalid-session', 'sessionId is required')
        sendJson(response, 200, await state(sessionId, { parentSessionId: url.searchParams.get('parentSessionId') ?? undefined }))
        return
      }
      if (request.method === 'POST' && url.pathname === ROUTE_PREFIX + '/select') {
        const body = await readJson(request)
        const sessionId = typeof body.sessionId === 'string' ? body.sessionId : ''
        if (sessionId === '') throw new SeatError(400, 'invalid-session', 'sessionId is required')
        sendJson(response, 200, await select(sessionId, body))
        return
      }
      sendJson(response, 404, { ok: false, code: 'not-found', error: 'unknown route' })
    } catch (error) {
      const status = error instanceof SeatError ? error.status : 500
      const code = error instanceof SeatError ? error.code : 'internal'
      sendJson(response, status, { ok: false, code, error: error instanceof Error ? error.message : String(error) })
    }
  }

  return { state, select, handleHttp }
}

export function apply(ctx, config = {}) {
  const api = createApi(ctx, config)
  try {
    ctx.inject?.(['webServer'], (scope) => {
      try {
        const register = () => scope.webServer.register({
          kind: 'prefix',
          path: ROUTE_PREFIX,
          handler: (request, response) => { void api.handleHttp(request, response) },
        })
        if (typeof scope.effect === 'function') scope.effect(register, name + ': routes')
        else register()
      } catch (error) {
        ctx.logger?.warn?.(name + ': could not register routes: ' + (error instanceof Error ? error.message : String(error)))
      }
    })
  } catch (error) {
    ctx.logger?.warn?.(name + ': webServer unavailable: ' + (error instanceof Error ? error.message : String(error)))
  }
  return api
}
