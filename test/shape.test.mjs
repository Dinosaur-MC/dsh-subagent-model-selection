import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { apply, name, inject, ROUTE_PREFIX } from '../lib/index.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.join(here, '..')

test('package declares the DSH bundle, client and DSH 0.4 contract', async () => {
  const pkg = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'))
  assert.equal(pkg.name, 'dsh-subagent-model-selection')
  assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml')
  assert.equal(pkg.dsh.client.platform, 'web')
  assert.ok(pkg.engines.dsh, 'engines.dsh must be declared')
  assert.match(pkg.engines.dsh, /^>=0\.4\.0-rc\.1 <0\.5\.0-0$/)
  assert.equal(pkg.exports['./client'], './lib/client.js')
  assert.ok(pkg.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-model-selection'))
})

test('host entry exports name, inject list, apply and route prefix', () => {
  assert.equal(name, 'dsh-subagent-model-selection')
  assert.deepEqual(inject, ['agents', 'llm'])
  assert.equal(typeof apply, 'function')
  assert.equal(ROUTE_PREFIX, '/dsh-subagent-model')
})

test('cordis patch inserts the renamed plugin row', async () => {
  const patch = await fs.readFile(path.join(root, 'cordis.patch.yml'), 'utf8')
  assert.match(patch, /id: dsh-subagent-model-selection/)
  assert.match(patch, /name: dsh-subagent-model-selection/)
  assert.doesNotMatch(patch, /agent-team-model-selection/)
})
