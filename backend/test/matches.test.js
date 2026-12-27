import { test, before, after, mock } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import mongoose from 'mongoose'
import { createApp } from '../src/app.js'
import { Match } from '../src/models/Match.js'
import { Ball } from '../src/models/Ball.js'
import { Prediction } from '../src/models/Prediction.js'
import { Commentary } from '../src/models/Commentary.js'
import { initializeDemo, recordDelivery } from '../src/services/matches.js'

const match = {
  matchId: 'test', innings: [{ inningsNumber: 1, battingTeam: 'Home' }]
}
const balls = [3, 1, 2].map(seq => ({
  matchId: 'test', seq, inningsNumber: 1, striker: 'A', nonStriker: 'B', bowler: 'C', runsOffBat: seq
}))
balls.push({ ...balls[0], matchId: 'other' })
let server, url

before(async () => {
  // Substitute only collection operations. No database URI or connection is used.
  mock.method(Prediction.collection, 'updateMany', async () => ({ modifiedCount: 0 }))
  mock.method(Commentary.collection, 'insertOne', async row => ({ insertedId: row._id }))
  mock.method(Match.collection, 'findOne', async ({ matchId }) => matchId === 'test' ? match : null)
  mock.method(Match.collection, 'find', () => ({ toArray: async () => [match] }))
  mock.method(Ball.collection, 'find', (filter, options) => {
    const ids = filter.matchId.$in ?? [filter.matchId]
    const rows = balls.filter(row => ids.includes(row.matchId) && row.seq > (filter.seq?.$gt ?? 0))
    if (options.sort?.seq === 1) rows.sort((a, b) => a.seq - b.seq)
    return { toArray: async () => rows }
  })
  server = createApp().listen(0, '127.0.0.1')
  await once(server, 'listening')
  url = 'http://127.0.0.1:' + server.address().port + '/api/matches'
})
after(() => {
  server.close()
  mock.restoreAll()
})

async function get(path, status = 200) {
  const response = await fetch(url + path)
  assert.equal(response.status, status)
  return response.json()
}

test('list and detail include the same match-specific scoreboard', async () => {
  const detail = await get('/test')
  assert.equal(detail.scoreboard[0].runs, 6)
  assert.deepEqual(await get(''), { matches: [detail] })
})

test('since is exclusive and excludes other matches', async () => {
  assert.deepEqual((await get('/test/balls?since=1')).balls.map(row => row.seq), [2, 3])
  assert.deepEqual(await get('/test/balls?since=3'), { balls: [] })
})

test('default cursor returns ascending delivery order', async () => {
  assert.deepEqual((await get('/test/balls')).balls.map(row => row.seq), [1, 2, 3])
})

test('unknown match returns 404 for details and balls', async () => {
  await get('/missing', 404)
  await get('/missing/balls', 404)
})

test('invalid cursor and malformed match ID rejected', async () => {
  for (const value of ['-1', '1.5', 'abc', '', '2e3', '9007199254740992', '1&since=2']) {
    await get('/test/balls?since=' + value, 400)
  }
  await get('/bad%20id', 400)
})

test('unique compound index rejects duplicate sequences within a match', async t => {
  const index = Ball.schema.indexes().find(([keys]) => keys.matchId === 1 && keys.seq === 1)
  assert.deepEqual(index[0], { matchId: 1, seq: 1 })
  assert.equal(index[1].unique, true)
  const seen = new Set()
  t.mock.method(Ball.collection, 'insertOne', async doc => {
    const key = JSON.stringify(Object.keys(index[0]).map(field => doc[field]))
    if (seen.has(key)) throw Object.assign(new Error('duplicate'), { code: 11000 })
    seen.add(key)
    return { insertedId: doc._id }
  })
  const row = { ...balls[0], overNumber: 0, ballInOver: 3, battingTeam: 'Home' }
  await Ball.create(row)
  await assert.rejects(Ball.create({ ...row, inningsNumber: 2 }), { code: 11000 })
  await Ball.create({ ...row, matchId: 'different' })
})

test('allocator uses one transaction for the counter and each delivery, including extras', async t => {
  class TestSession {}
  const session = new TestSession()
  let lastSeq = 0
  t.mock.method(mongoose.connection, 'transaction', callback => callback(session))
  t.mock.method(Match.collection, 'findOneAndUpdate', async (filter, update, options) => {
    assert.equal(options.session, session)
    assert.equal(options.returnDocument, 'after')
    assert.equal(filter.matchId, 'test')
    assert.equal(filter.currentInnings, 1)
    assert.equal(update.$inc.lastSeq, 1)
    return { ...match, currentInnings: 1, lastSeq: ++lastSeq }
  })
  t.mock.method(Ball.collection, 'insertOne', async (doc, options) => {
    assert.equal(options.session, session)
    return { insertedId: doc._id }
  })
  const row = { ...balls[0], overNumber: 0, ballInOver: 1, runsOffBat: 0 }
  for (const type of ['wide', 'no-ball']) {
    const ball = await recordDelivery('test', { ...row, extras: { type, runs: 1 } })
    assert.equal(ball.seq, type === 'wide' ? 1 : 2)
    assert.equal(ball.isLegalDelivery, false)
  }
  assert.equal((await recordDelivery('test', row)).seq, 3)
})

test('innings transition increments the previous match sequence in the same transaction', async t => {
  t.mock.method(mongoose.connection, 'transaction', fn => fn({}))
  t.mock.method(Match.collection, 'findOneAndUpdate', async (filter, update) => {
    assert.equal(filter.lastSeq, 124)
    assert.equal(filter.currentInnings, 1)
    assert.equal(update.$set.currentInnings, 2)
    assert.equal(update.$inc.lastSeq, 1)
    return { lastSeq: 125, currentInnings: 2, innings: [...match.innings, update.$push.innings] }
  })
  t.mock.method(Ball.collection, 'insertOne', async doc => ({ insertedId: doc._id }))
  const ball = await recordDelivery('demo', {
    ...balls[0], inningsNumber: 2, battingTeam: 'Away', overNumber: 0, ballInOver: 1
  }, { lastSeq: 124, currentInnings: 1 })
  assert.equal(ball.seq, 125)
  assert.equal(ball.inningsNumber, 2)
})

test('initializing twice preserves existing demo and never creates deliveries', async t => {
  let saved
  t.mock.method(Match.collection, 'insertOne', async doc => {
    if (saved) throw Object.assign(new Error('duplicate'), { code: 11000, keyPattern: { matchId: 1 } })
    saved = doc
    return { insertedId: doc._id }
  })
  const insert = t.mock.method(Ball.collection, 'insertOne', async () => {})
  await initializeDemo()
  assert.equal(saved.matchId, 'demo')
  assert.equal(saved.lastSeq, 0)
  saved.status = 'live'
  await initializeDemo()
  assert.equal(saved.status, 'live')
  assert.equal(insert.mock.callCount(), 0)
})
