import { before, after, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import mongoose from 'mongoose'
import { MongoMemoryReplSet } from 'mongodb-memory-server-core'
import { createApp } from '../src/app.js'
import { Prediction } from '../src/models/Prediction.js'
import { Match } from '../src/models/Match.js'
import { Ball } from '../src/models/Ball.js'
import { User } from '../src/models/User.js'
import { issueToken } from '../src/services/tokens.js'
import { recordDelivery } from '../src/services/matches.js'
import { settleDelivery, pointsFor } from '../src/services/predictions.js'

let replica, server, base, fans, admin
before(async () => {
  process.env.JWT_SECRET = randomBytes(32).toString('hex')
  // No dotenv, application connection helper or external database URI.
  replica = await MongoMemoryReplSet.create({
    binary: { version: '7.0.24', downloadDir: fileURLToPath(new URL('../../node_modules/.cache/mongodb-binaries', import.meta.url)) },
    replSet: { count: 1 }
  })
  await mongoose.connect(replica.getUri('prediction_tests'))
  await Promise.all([Match.init(), Prediction.init(), Ball.init(), User.init()])
  const users = await User.create(['Asha', 'Ben', 'Cam', 'Dev', 'Admin'].map(name => ({
    name, email: name + '@example.org', password: randomBytes(16).toString('hex'),
    role: name === 'Admin' ? 'admin' : 'fan'
  })))
  fans = users.slice(0, 4).map(issueToken)
  admin = issueToken(users[4])
  server = createApp().listen(0, '127.0.0.1')
  await once(server, 'listening')
  base = 'http://127.0.0.1:' + server.address().port + '/api/matches/'
})

after(async () => {
  server?.close()
  await mongoose.disconnect()
  await replica?.stop()
})

function fixture(matchId, status = 'live') {
  return Match.create({ matchId, title: 'Test', status, venue: 'Ground', teamA: 'A', teamB: 'B',
    innings: [{ inningsNumber: 1, battingTeam: 'A' }] })
}

function request(path, token, body) {
  return fetch(base + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) },
    body: JSON.stringify(body)
  })
}

function predict(id, token, fields = {}) {
  return request(id + '/predictions', token, { inningsNumber: 1, overNumber: 0, bucket: '0-5', ...fields })
}

test('competition fields and legacy fields refer to the same prediction', async () => {
  await fixture('contract')
  const submit = fields => request('contract/predictions', fans[0],
    { innings: 1, over: 5, bucket: '6-10', ...fields })
  for (const fields of [{ inningsNumber: 2 }, { overNumber: 4 }, { over: null },
    { innings: '1' }, { over: '5' }, { bucket: '6-10 ' }]) {
    assert.equal((await submit(fields)).status, 400)
  }
  const response = await submit({})
  assert.equal(response.status, 201)
  const pick = await response.json()
  assert.equal(pick.inningsNumber, 1)
  assert.equal(pick.overNumber, 5)
  assert.equal(pick.bucket, '6-10')
  assert.equal((await predict('contract', fans[0], { overNumber: 5 })).status, 409)
  await play('contract', 1, { extras: { type: 'wide', runs: 1 } })
  assert.equal((await submit({ over: 0 })).status, 409)
})

function play(id, ballInOver, fields = {}) {
  return recordDelivery(id, { inningsNumber: 1, overNumber: 0, ballInOver,
    striker: 'A', nonStriker: 'B', bowler: 'C', runsOffBat: 0, ...fields })
}

test('only fans may submit, identity and points are server controlled', async () => {
  await fixture('roles')
  assert.equal((await predict('roles')).status, 401)
  assert.equal((await predict('roles', admin)).status, 403)
  assert.equal((await predict('missing', fans[0])).status, 404)
  const response = await predict('roles', fans[0], { role: 'admin', userId: 'fake', pointsAwarded: 10 })
  assert.equal(response.status, 201)
  const saved = await response.json()
  assert.equal(saved.status, 'open')
  assert.equal(saved.pointsAwarded, null)
  assert.equal((await User.findById(saved.userId)).name, 'Asha')
  assert.equal((await predict('roles', fans[0])).status, 409)
  for (const [token, count] of [[fans[0], 1], [fans[1], 0], [null, 0]]) {
    const state = await (await request('roles/predictions', token)).json()
    assert.equal(state.predictions.length, count)
  }
})

test('reject invalid buckets, innings and over numbers', async () => {
  await fixture('invalid')
  for (const fields of [{ bucket: '11' }, { bucket: ['0-5'] }, { inningsNumber: 0 },
    { inningsNumber: 2 }, { inningsNumber: '1' }, { overNumber: -1 }, { overNumber: 20 },
    { overNumber: 1.5 }, { overNumber: '0' }]) {
    assert.equal((await predict('invalid', fans[0], fields)).status, 400)
  }
  await fixture('done', 'completed')
  assert.equal((await predict('done', fans[0])).status, 409)
})

test('concurrent predictions produce exactly one record and unique index protects direct inserts', async () => {
  await fixture('race')
  const results = await Promise.all(Array.from({ length: 4 }, () => predict('race', fans[0])))
  assert.deepEqual(results.map(r => r.status).sort(), [201, 409, 409, 409])
  const rows = await Prediction.find({ matchId: 'race' }).lean()
  assert.equal(rows.length, 1)
  const { _id, ...copy } = rows[0]
  await assert.rejects(Prediction.create(copy), { code: 11000 })
})

test('prediction racing the first ball is either locked or rejected', async () => {
  await fixture('first')
  const [response] = await Promise.all([predict('first', fans[1]), play('first', 1)])
  assert.ok([201, 409].includes(response.status))
  const saved = await Prediction.find({ matchId: 'first' })
  assert.deepEqual(saved.map(p => p.status), response.status === 201 ? ['locked'] : [])
  assert.equal((await predict('first', fans[2])).status, 409)
})

for (const [runs, expected] of [[0,[10,3,0]], [5,[10,3,0]], [6,[3,10,3]], [10,[3,10,3]], [11,[0,3,10]]]) {
  test('exact, adjacent and distant buckets for ' + runs + ' runs', () => {
    assert.deepEqual(['0-5','6-10','11+'].map(bucket => pointsFor(bucket, runs)), expected)
  })
}

test('first wide locks, all extras count, six legal balls score once and leaderboard is public and ordered', async () => {
  await fixture('score')
  for (const [i, bucket] of ['0-5','6-10','11+'].entries()) {
    assert.equal((await predict('score', fans[i], { bucket })).status, 201)
  }
  await play('score', 1, { extras: { type: 'wide', runs: 2 } })
  assert.equal(await Prediction.countDocuments({ matchId: 'score', status: 'locked' }), 3)
  assert.equal((await predict('score', fans[3])).status, 409)
  assert.equal((await predict('score', fans[3], { overNumber: 1 })).status, 201)
  await play('score', 1, { extras: { type: 'no-ball', runs: 1 }, runsOffBat: 4 })
  await play('score', 1, { extras: { type: 'bye', runs: 2 } })
  await play('score', 2, { extras: { type: 'leg-bye', runs: 2 } })
  for (let i = 3; i <= 5; i++) await play('score', i)
  assert.equal(await Prediction.countDocuments({ matchId: 'score', status: 'scored' }), 0)
  const last = await play('score', 6)
  const scored = () => Prediction.find({ matchId: 'score', status: 'scored' }).sort({ pointsAwarded: -1 }).lean()
  const rows = await scored()
  assert.deepEqual(rows.map(p => [p.actualRuns, p.pointsAwarded]), [[11,10],[11,3],[11,0]])
  await mongoose.connection.transaction(session => settleDelivery(last, session))
  assert.deepEqual(await scored(), rows)
  const match = await (await request('score')).json()
  assert.equal(match.predictionWindow.status, 'scored')
  assert.equal(match.predictionWindow.openOver, 1)
  const { leaderboard } = await (await request('score/leaderboard')).json()
  assert.deepEqual(leaderboard.map(r => r.totalPoints), [10,3,0,0])
  assert.deepEqual(leaderboard.map(r => r.rank), [1,2,3,4])
  assert.equal(leaderboard[0].correctPredictions, 1)
  assert.equal(leaderboard[1].partialPredictions, 1)
  assert.equal(leaderboard.find(r => r.name === 'Dev').predictionsCount, 0)
  assert.ok(leaderboard[2].userId < leaderboard[3].userId)
  for (const row of leaderboard) {
    assert.deepEqual(Object.keys(row).sort(), ['correctPredictions','name','partialPredictions',
      'predictionsCount','rank','totalPoints','userId'])
  }
})

test('a winning wide scores a shortened chase and closes unplayed overs without points', async () => {
  const match = await fixture('chase')
  match.innings.push({ inningsNumber: 2, battingTeam: 'B' })
  match.currentInnings = 2
  await match.save()
  for (const overNumber of [0,1]) {
    assert.equal((await predict('chase', fans[0], { inningsNumber: 2, overNumber })).status, 201)
  }
  await play('chase', 1, { inningsNumber: 2, extras: { type: 'wide', runs: 1 } })
  const rows = await Prediction.find({ matchId: 'chase' }).sort({ overNumber: 1 })
  assert.deepEqual(rows.map(r => [r.status, r.pointsAwarded]), [['scored',10],['locked',null]])
  assert.equal((await predict('chase', fans[1], { inningsNumber: 2, overNumber: 1 })).status, 409)
})

test('a failed settlement rolls back the ball, sequence and scoring together', async t => {
  await fixture('rollback')
  await predict('rollback', fans[0])
  for (let slot = 1; slot <= 5; slot++) await play('rollback', slot)
  const fail = t.mock.method(Prediction, 'bulkWrite', async () => { throw new Error('write interrupted') })
  await assert.rejects(play('rollback', 6), /write interrupted/)
  fail.mock.restore()
  const filter = { matchId: 'rollback' }
  assert.equal(await Ball.countDocuments(filter), 5)
  assert.equal((await Match.findOne(filter).select('+lastSeq')).lastSeq, 5)
  assert.equal((await Prediction.findOne(filter)).status, 'locked')
  assert.equal((await play('rollback', 6)).seq, 6)
  assert.equal((await Prediction.findOne(filter)).pointsAwarded, 10)
})

test('standings sum separate overs and the same slot can be predicted again next innings', async () => {
  await fixture('multiple')
  for (const overNumber of [0, 1]) {
    assert.equal((await predict('multiple', fans[0], { overNumber })).status, 201)
    for (let slot = 1; slot <= 6; slot++) {
      await play('multiple', slot, { overNumber, runsOffBat: overNumber })
    }
  }
  await Match.updateOne({ matchId: 'multiple' }, {
    $set: { currentInnings: 2 }, $push: { innings: { inningsNumber: 2, battingTeam: 'B' } }
  })
  assert.equal((await predict('multiple', fans[0], { inningsNumber: 2 })).status, 201)
  assert.equal((await predict('multiple', fans[1], { inningsNumber: 1, overNumber: 2 })).status, 409)
  const { leaderboard: [row] } = await (await request('multiple/leaderboard')).json()
  assert.equal(row.totalPoints, 13)
  assert.equal(row.predictionsCount, 2)
  assert.equal(row.correctPredictions, 1)
  assert.equal(row.partialPredictions, 1)
})
