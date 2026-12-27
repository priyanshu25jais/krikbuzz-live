import { after, before, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { MongoMemoryServer } from 'mongodb-memory-server-core'
import mongoose from 'mongoose'
import { WebSocket } from 'ws'
import { createApp } from '../src/app.js'
import { Chat } from '../src/models/Chat.js'
import { Match } from '../src/models/Match.js'
import { User } from '../src/models/User.js'
import { Ball } from '../src/models/Ball.js'
import { issueToken } from '../src/services/tokens.js'
import { attachHub } from '../src/services/hub.js'
import { moderate } from '../src/services/moderation.service.js'
import { createChatLimit } from '../src/services/chatLimit.js'

let db, server, hub, base, app, fan, other
const reply = decision => Response.json({ candidates: [{
  finishReason: 'STOP', content: { parts: [{ text: JSON.stringify({ decision }) }] }
}] })
const mockReview = text => moderate(text, {
  key: 'test-only', fetchImpl: async () => reply(text === 'abusive fixture' ? 'reject' : 'accept')
})

before(async () => {
  process.env.JWT_SECRET = randomBytes(32).toString('hex')
  db = await MongoMemoryServer.create({ binary: {
    version: '7.0.24', downloadDir: fileURLToPath(new URL('../../node_modules/.cache/mongodb-binaries', import.meta.url))
  } })
  await mongoose.connect(db.getUri('chat_tests'))
  await Promise.all([Chat.init(), User.init(), Match.init(), Ball.init()])
  for (const matchId of ['demo', 'second']) {
    await Match.create({ matchId, teamA: 'A', teamB: 'B', title: matchId, venue: 'Test',
      innings: [{ inningsNumber: 1, battingTeam: 'A' }] })
  }
  const users = await User.create(['Asha', 'Ben'].map(name => ({
    name, email: name + '@example.org', password: randomBytes(16).toString('hex')
  })))
  ;[fan, other] = users.map(issueToken)
  app = createApp()
  server = createServer(app)
  hub = attachHub(server, { recoveryMs: 60000 })
  app.on('chat', hub.broadcastChat)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  base = 'http://127.0.0.1:' + server.address().port
})

beforeEach(async () => {
  app.locals.moderateChat = mockReview
  app.locals.reserveChat = createChatLimit()
  await Chat.deleteMany({})
})

after(async () => {
  hub?.close()
  server?.close()
  await mongoose.disconnect()
  await db?.stop()
})

function post(text, token = fan, match = 'demo') {
  return fetch(base + '/api/matches/' + match + '/chat', {
    method: 'POST', headers: { 'Content-Type': 'application/json',
      ...(token && { Authorization: 'Bearer ' + token }) },
    body: JSON.stringify({ text, userName: 'Imposter', moderationStatus: 'accepted' })
  })
}

const history = (query = '', match = 'demo') => fetch(base + '/api/matches/' + match + '/chat' + query)

async function subscribe(t, id = 'demo') {
  const ws = new WebSocket(base.replace('http:', 'ws:') + '/ws?matchId=' + id + '&since=0')
  const frames = []
  ws.on('message', data => frames.push(JSON.parse(data)))
  t.after(() => ws.terminate())
  await once(ws, 'open')
  return frames
}

async function received(frames, n) {
  for (let i = 0; i < 100 && frames.length < n; i++) await delay(10)
  assert.equal(frames.length, n)
}

test('201 persists a trimmed message with server identity and public fields only', async () => {
  const response = await post('  Brilliant six!  ')
  assert.equal(response.status, 201)
  const message = await response.json()
  assert.deepEqual(Object.keys(message).sort(), ['createdAt','id','text','userId','userName'])
  assert.equal(message.text, 'Brilliant six!')
  assert.equal(message.userName, 'Asha')
  const stored = await Chat.findById(message.id)
  assert.equal(stored.moderationStatus, 'accepted')
  assert.equal(String(stored.userId), message.userId)
  assert.deepEqual((await (await history()).json()).messages, [message])
})

test('anonymous posting returns 401', async () => {
  assert.equal((await post('Hello', null)).status, 401)
})

test('unknown match returns 404 for both routes', async () => {
  assert.equal((await post('Hello', fan, 'none')).status, 404)
  assert.equal((await history('', 'none')).status, 404)
})

test('invalid text never reaches moderation', async () => {
  let calls = 0
  app.locals.moderateChat = async () => { calls++ }
  for (const text of ['', '  \n ', 'x'.repeat(501), {}, 123, null]) {
    assert.equal((await post(text)).status, 400)
  }
  assert.equal(calls, 0)
})

test('five accepted, sixth blocked across rooms, independent account still allowed', async () => {
  assert.equal((await post('abusive fixture')).status, 422)
  for (let i = 0; i < 5; i++) assert.equal((await post('hello')).status, 201)
  assert.equal((await post('sixth', fan, 'second')).status, 429)
  assert.equal((await post('another fan', other)).status, 201)
  assert.equal(await Chat.countDocuments(), 6)
})

test('rolling limit expires individual slots, measured from success', () => {
  let clock = 0
  const reserve = createChatLimit(() => clock)
  const finish = reserve('id')
  clock = 7000
  finish(true)
  for (let i = 1; i <= 4; i++) {
    clock += 500
    reserve('id')(true)
  }
  clock = 16999
  assert.equal(reserve('id'), null)
  clock++
  reserve('id')(true)
  assert.equal(reserve('id'), null)
})

test('ten simultaneous requests cannot bypass five reservations', async () => {
  app.locals.moderateChat = async text => { await delay(50); return mockReview(text) }
  const responses = await Promise.all(Array.from({ length: 10 }, () => post('shot')))
  assert.deepEqual(responses.map(r => r.status).sort(), [...Array(5).fill(201), ...Array(5).fill(429)])
  assert.equal(await Chat.countDocuments(), 5)
})

test('422 rejection neither stores nor broadcasts, and exposes no provider details', async t => {
  const frames = await subscribe(t)
  const response = await post('abusive fixture')
  assert.equal(response.status, 422)
  assert.deepEqual(Object.keys(await response.json()), ['error'])
  assert.equal(await Chat.countDocuments(), 0)
  await post('safe')
  await received(frames, 1)
  assert.equal(frames[0].message.text, 'safe')
})

test('Gemini accepts structured safe decision and receives only message text as user content', async () => {
  let request
  const result = await moderate('Great shot!', { key: 'test-only', fetchImpl: async (url, options) => {
    request = { url, options }
    return reply('accept')
  } })
  assert.equal(result.decision, 'accept')
  assert.ok(!request.url.includes('test-only'))
  assert.deepEqual(JSON.parse(request.options.body).contents, [{ role: 'user', parts: [{ text: 'Great shot!' }] }])
})

test('safety blocks are rejections', async () => {
  const result = await moderate('fixture', { key: 'test', fetchImpl: async () =>
    Response.json({ promptFeedback: { blockReason: 'SAFETY' } }) })
  assert.equal(result.decision, 'reject')
})

test('missing key, failed, truncated and malformed decisions fail closed', async () => {
  assert.equal((await moderate('test', { key: '' })).decision, 'unavailable')
  for (const fetchImpl of [
    async () => { throw new Error('offline') }, async () => new Response('', { status: 429 }),
    async () => Response.json({}), async () => reply(true), async () => new Response('invalid'),
    async () => Response.json({ candidates: [{ finishReason: 'MAX_TOKENS' }] }),
    async (_, { signal }) => { await delay(1000, null, { signal }) }
  ]) {
    const result = await moderate('fixture', { key: 'stub', fetchImpl, timeoutMs: 20 })
    assert.equal(result.decision, 'unavailable')
  }
})

test('provider outage returns 503, no persistence or broadcast and releases reservations', async t => {
  const frames = await subscribe(t)
  app.locals.moderateChat = text => moderate(text, { key: 'stub', fetchImpl: async () => new Response('', { status: 500 }) })
  for (let i = 0; i < 6; i++) assert.equal((await post('test')).status, 503)
  assert.equal(await Chat.countDocuments(), 0)
  app.locals.moderateChat = mockReview
  assert.equal((await post('recovered')).status, 201)
  await received(frames, 1)
  assert.equal(frames[0].message.text, 'recovered')
})

test('failed persistence never publishes', async t => {
  const frames = await subscribe(t)
  const failure = t.mock.method(Chat, 'create', async () => { throw new Error('write failed') })
  assert.equal((await post('unsaved')).status, 500)
  failure.mock.restore()
  await post('saved')
  await received(frames, 1)
  assert.equal(frames[0].message.text, 'saved')
})

test('accepted chat is isolated by match and does not change ball frames or gap handling', async t => {
  const a = await subscribe(t)
  const b = await subscribe(t, 'second')
  const ball = seq => ({ matchId: 'demo', seq })
  hub.broadcast(ball(2))
  const message = await (await post('Great shot')).json()
  hub.broadcast(ball(1))
  hub.broadcast(ball(2))
  await post('second room', other, 'second')
  await received(a, 3)
  await received(b, 1)
  assert.deepEqual(a, [
    { type: 'chat', matchId: 'demo', message },
    ...[1,2].map(seq => ({ type: 'ball', matchId: 'demo', seq, ball: ball(seq) }))
  ])
  assert.equal(b[0].message.text, 'second room')
  assert.equal(await Ball.countDocuments(), 0)
})

test('history is chronological, cursor is exclusive and only accepted records are public', async () => {
  for (const text of ['one','two','three']) await post(text)
  const row = await Chat.findOne().lean()
  await Chat.collection.insertOne({ ...row, _id: new mongoose.Types.ObjectId(), moderationStatus: 'rejected' })
  const page = await (await history('?limit=2')).json()
  assert.deepEqual(page.messages.map(m => m.text), ['two','three'])
  const earlier = await (await history('?before=' + page.nextBefore)).json()
  assert.deepEqual(earlier.messages.map(m => m.text), ['one'])
  assert.equal(earlier.nextBefore, null)
  assert.equal((await history('?before=' + page.nextBefore, 'second')).status, 400)
  for (const query of ['?limit=0','?limit=101','?before=invalid','?limit=1&limit=2']) {
    assert.equal((await history(query)).status, 400)
  }
})
