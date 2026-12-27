import test from 'node:test'
import assert from 'node:assert/strict'
import { checkHealth } from './api.js'

test('health URL accepts a trailing slash', async t => {
  const request = t.mock.method(globalThis, 'fetch', async () => Response.json({ status: 'ok' }))
  await checkHealth('/api/')
  assert.equal(request.mock.calls[0].arguments[0], '/api/health')
})

test('unexpected health responses fail', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ status: 'down' }))
  await assert.rejects(checkHealth('/api'), /unavailable/)
})
