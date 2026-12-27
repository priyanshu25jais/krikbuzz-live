import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { setTimeout as delay } from 'node:timers/promises'
import { WebSocket } from 'ws'
import { attachHub } from '../src/services/hub.js'
import { frontendOrigins, listenAddress } from '../src/config/http.js'

test('production binds to the supplied port and honors explicit host overrides', () => {
  assert.deepEqual(listenAddress({}), { host: '127.0.0.1', port: 5000 })
  assert.deepEqual(listenAddress({ NODE_ENV: 'production', PORT: '9090' }), { host: '0.0.0.0', port: 9090 })
  assert.equal(listenAddress({ NODE_ENV: 'production', HOST: '127.0.0.1' }).host, '127.0.0.1')
  assert.throws(() => listenAddress({ PORT: 'not-a-port' }), /Invalid PORT/)
})

test('upgrade uses configured exact browser origins and permits native clients', async t => {
  const origins = frontendOrigins('https://example.org/, https://app.example.org')
  const { connect, base } = await setup(t, { origins })
  await connect('demo', 0, { origin: 'https://example.org' })
  await connect()
  const rejected = new WebSocket(base + 'matchId=demo', { origin: 'https://example.org.evil.test' })
  const [error] = await once(rejected, 'error')
  assert.match(error.message, /403/)
})

const ball = (seq, matchId = 'demo') => ({ matchId, seq })
async function until(condition) {
  for (let i = 0; i < 300; i++) {
    if (condition()) return
    await delay(10)
  }
  assert.fail('WebSocket condition timed out')
}

async function setup(t, options = {}) {
  const server = createServer()
  const hub = attachHub(server, {
    exists: async id => ['demo', 'second'].includes(id),
    read: async () => [], recoveryMs: 60000, ...options
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = 'ws://127.0.0.1:' + server.address().port + '/ws?'
  t.after(() => { hub.close(); server.close() })
  async function connect(id = 'demo', since = 0, config = {}) {
    const ws = new WebSocket(base + 'matchId=' + id + '&since=' + since, config)
    const events = []
    ws.on('message', data => {
      const event = JSON.parse(data)
      assert.equal(event.type, 'ball')
      assert.equal(event.seq, event.ball.seq)
      assert.equal(event.matchId, id)
      events.push(event.seq)
    })
    await once(ws, 'open')
    return { ws, events }
  }
  return { hub, connect, base }
}

test('demo since=0 replays multiple ascending pages', async t => {
  const rows = Array.from({ length: 260 }, (_, i) => ball(i + 1))
  const { connect } = await setup(t, { read: async (_, since) => rows.slice(since, since + 128) })
  const { events } = await connect()
  await until(() => events.length >= 260)
  assert.deepEqual(events, rows.map(b => b.seq))
})

test('reject malformed IDs, unknown matches and invalid cursors before upgrade', async t => {
  const { base } = await setup(t)
  for (const [query, status] of [['matchId=bad!', 400], ['matchId=missing', 404],
    ['matchId=demo&since=-1', 400], ['matchId=demo&since=1&since=2', 400], ['since=1', 400]]) {
    const ws = new WebSocket(base + query)
    const [error] = await once(ws, 'error')
    assert.match(error.message, new RegExp(String(status)))
  }
})

test('since=4 buffers concurrent live deliveries, deduplicates and waits for gaps', async t => {
  const gate = Promise.withResolvers()
  const { connect, hub } = await setup(t, { read: async (_, since) => {
    assert.equal(since, 4)
    return gate.promise
  } })
  const { events } = await connect('demo', 4)
  for (const seq of [8, 6, 7, 6]) hub.broadcast(ball(seq))
  assert.equal(events.length, 0)
  gate.resolve([ball(5), ball(6)])
  await until(() => events.length >= 4)
  for (const seq of [7, 10, 9]) hub.broadcast(ball(seq))
  await until(() => events.length >= 6)
  assert.deepEqual(events, [5, 6, 7, 8, 9, 10])
})

test('fanout isolates matches and removes disconnected clients', async t => {
  const { connect, hub } = await setup(t)
  const [a, b, c] = await Promise.all([connect(), connect(), connect('second')])
  hub.broadcast(ball(1))
  hub.broadcast(ball(2))
  hub.broadcast(ball(1, 'second'))
  await until(() => a.events.length === 2 && b.events.length === 2 && c.events.length === 1)
  assert.deepEqual(a.events, b.events)
  a.ws.close()
  await until(() => hub.size('demo') === 1)
})

test('heartbeat removes an unresponsive socket', async t => {
  const { connect, hub } = await setup(t, { heartbeatMs: 50 })
  await connect('demo', 0, { autoPong: false })
  await until(() => hub.size('demo') === 0)
})

test('shared recovery repairs a missed broadcast', async t => {
  let stored = []
  const { connect } = await setup(t, { recoveryMs: 20, read: async () => stored })
  const { events } = await connect()
  stored = [ball(1)]
  await until(() => events.length === 1)
  assert.deepEqual(events, [1])
})
