import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const source = await fs.readFile(path.join(here, '..', 'lib', 'client.js'), 'utf8')

function loadClient() {
  let registered
  const react = {
    createElement: () => ({}),
    useState: () => [null, () => {}],
    useSyncExternalStore: () => ({}),
    useEffect: () => {},
  }
  const context = {
    window: { __ModuleLoader__: { load: (definition) => { registered = definition } } },
    fetch: async () => ({ ok: false, status: 404, json: async () => null }),
  }
  vm.runInNewContext(source, context)
  assert.ok(registered, 'client module registers with ModuleLoader')
  const module = registered.factory((id) => {
    if (id === 'react') return react
    throw new Error('unexpected require: ' + id)
  })
  return { id: registered.id, module }
}

test('client loader id is the renamed package and it is a minimal standalone module', () => {
  assert.match(source, /id: "dsh-subagent-model-selection"/)
  assert.match(source, /ROUTE_PREFIX = "\/dsh-subagent-model"/)
  assert.match(source, /ROUTE_PREFIX \+ "\/state/)
  assert.match(source, /ROUTE_PREFIX \+ "\/select"/)
  assert.doesNotMatch(source, /dsh-teammate-model/)
  assert.doesNotMatch(source, /conversation\.input\.model/)
  assert.doesNotMatch(source, /ModelDirectory/)
  assert.doesNotMatch(source, /useAnchoredPosition/)
  assert.doesNotMatch(source, /querySelectorAll/)
  assert.doesNotMatch(source, /showPopover/)
  assert.doesNotMatch(source, /2147483647/)
  assert.equal(loadClient().id, 'dsh-subagent-model-selection')
})

test('client mounts a right-slot picker only for non-continuable addressed subagents', () => {
  const { module } = loadClient()
  assert.deepEqual([...module.inject], ['locale', 'sessions', 'slots', 'modelDirectories'])
  assert.equal(typeof module.apply, 'function')
  let dictionaries
  let captured
  const scope = {
    slots: {
      inject(slotName, register) {
        assert.equal(slotName, 'conversation.input.right')
        register()
      },
      register(options, component) {
        captured = { options, component }
        return () => {}
      },
    },
    modelDirectories: {
      catalogState: { subscribe() {}, getSnapshot() { return { value: null, status: 'idle', error: null } } },
      readCatalog() { return Promise.resolve({}) },
    },
    sessions: {
      subagentAddress(id) {
        if (id === 'teammate') return { parentSessionId: 'lead', childSessionId: id, mode: 'continuable' }
        if (id === 'one-shot') return { parentSessionId: 'lead', childSessionId: id, mode: 'one-shot' }
        return undefined
      },
    },
    locale: { register(ns, value) { dictionaries = { ns, value }; return () => {} } },
  }
  module.apply({
    effect(fn) { fn() },
    locale: scope.locale,
    inject(names, callback) { callback(scope) },
  })
  assert.equal(dictionaries.ns, 'subagentModelSelection')
  assert.equal(typeof dictionaries.value.zh.label, 'string')
  assert.equal(typeof dictionaries.value.en.label, 'string')
  assert.ok(captured)
  assert.equal(captured.options.name, 'conversation.input.right')
  assert.equal(captured.options.id, 'subagent-model-selection')
  assert.equal(captured.options.locale, 'subagentModelSelection')
  assert.equal(typeof captured.options.inject, 'function')
  assert.equal(typeof captured.component, 'function')
  assert.equal(Object.keys(captured.options.inject('root')).length, 0)
  assert.equal(Object.keys(captured.options.inject('teammate')).length, 0)
  const oneShot = captured.options.inject('one-shot')
  assert.equal(oneShot.sessionId, 'one-shot')
  assert.equal(oneShot.address.mode, 'one-shot')
  assert.equal(typeof oneShot.catalogState.subscribe, 'function')
  assert.equal(typeof oneShot.readCatalog, 'function')
})
