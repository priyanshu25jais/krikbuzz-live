import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createApp } from '../src/app.js'

let server, url
before(async () => {
  server = createApp('https://one.test, https://two.test').listen(0, '127.0.0.1')
  await once(server, 'listening')
  url = 'http://127.0.0.1:' + server.address().port + '/api'
})
after(() => server.close())

test('health returns exactly the expected object', async () => {
  const response = await fetch(url + '/health')
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { status: 'ok' })
})

test('CORS allows only listed origins', async () => {
  for (const origin of ['https://two.test', 'https://other.test']) {
    const response = await fetch(url + '/health', { headers: { origin } })
    assert.equal(response.headers.get('access-control-allow-origin'), origin.includes('two.') ? origin : null)
  }
})

test('missing routes use JSON', async () => {
  const response = await fetch(url + '/missing')
  assert.equal(response.status, 404)
  assert.deepEqual(await response.json(), { error: 'Not found' })
})

test('invalid JSON is handled centrally', async () => {
  const response = await fetch(url, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{'
  })
  assert.equal(response.status, 400)
  assert.deepEqual(await response.json(), { error: 'Invalid request' })
})
