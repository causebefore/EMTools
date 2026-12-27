import assert from 'node:assert/strict'
import test from 'node:test'
import { createApp, effectScope, nextTick, shallowRef } from 'vue'
import { useEntryFile } from '../src/useEntryFile.js'

test('file entries are delivered once to the matching tool on mount and on re-entry', async t => {
  const entry = shallowRef({ code: 'hex-tool', path: '/app.hex' })
  const app = createApp({}).provide('entryFile', entry)
  const scope = effectScope()
  t.after(() => scope.stop())
  const files = []
  scope.run(() => app.runWithContext(() => {
    useEntryFile('map-analyzer', () => assert.fail('wrong tool'))
    useEntryFile('hex-tool', path => files.push(path))
  }))
  assert.deepEqual(files, ['/app.hex'])
  assert.equal(entry.value, null)
  entry.value = { code: 'hex-tool', path: '/app.hex' }
  await nextTick()
  assert.deepEqual(files, ['/app.hex', '/app.hex'])
  assert.equal(entry.value, null)
})
