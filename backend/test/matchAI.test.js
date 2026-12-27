import test, { before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import mongoose from 'mongoose'
import { MongoMemoryReplSet } from 'mongodb-memory-server-core'
import { WebSocket } from 'ws'
import { createApp } from '../src/app.js'
import { User } from '../src/models/User.js'
import { Ball } from '../src/models/Ball.js'
import { Match } from '../src/models/Match.js'
import { Prediction } from '../src/models/Prediction.js'
import { Commentary } from '../src/models/Commentary.js'
import { InningsSummary } from '../src/models/InningsSummary.js'
import { discoverSummaries, processSummary } from '../src/services/inningsSummary.service.js'
import { acquireDemo, simulatorConfig } from '../src/services/simulator.service.js'
import { issueToken } from '../src/services/tokens.js'
import { recordDelivery } from '../src/services/matches.js'
import { createSimulator } from '../src/services/simulator.service.js'
import { attachHub } from '../src/services/hub.js'
import { groundedLine } from '../src/services/gemini.js'
import { matchFacts, supportedAnswers, unavailable, answerQuestion } from '../src/services/matchQA.service.js'
import { backfillCommentary, createCommentaryWorker, generateCommentary, processOne } from '../src/services/commentary.service.js'

let db, server, app, hub, base, token, limitedToken, match
const response = text => Response.json({
  candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify({ text }) }] } }]
})
const choose = async (_, options) => {
  const body = JSON.parse(options.body)
  return response(body.generationConfig.responseJsonSchema.properties.text.enum[0])
}
const mockLine = ball => generateCommentary(ball, { fetchImpl: choose })
const mockAnswer = (...args) => groundedLine(...args, { fetchImpl: choose })

before(async () => {
  process.env.GEMINI_API_KEY = 'mock-key'
  process.env.GEMINI_MODEL = 'mock-model'
  process.env.JWT_SECRET = randomBytes(32).toString('hex')
  db = await MongoMemoryReplSet.create({
    binary: { version: '7.0.24', downloadDir: fileURLToPath(new URL('../../node_modules/.cache/mongodb-binaries', import.meta.url)) },
    replSet: { count: 1 }
  })
  await mongoose.connect(db.getUri('ai_tests'))
  await Promise.all([User.init(), Match.init(), Ball.init(), Commentary.init(), Prediction.init(), InningsSummary.init()])
  const accounts = await User.create(['fan', 'limited'].map(name => ({
    name, email: name + '@example.org', password: randomBytes(16).toString('hex')
  })))
  token = issueToken(accounts[0])
  limitedToken = issueToken(accounts[1])
  app = createApp()
  app.locals.generateAnswer = mockAnswer
  server = createServer(app)
  hub = attachHub(server, { recoveryMs: 60000 })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  base = 'http://127.0.0.1:' + server.address().port
})

beforeEach(async () => {
  for (const model of [Match, Ball, Commentary, InningsSummary]) await model.deleteMany({})
  for (const matchId of ['demo', 'other']) {
    const row = await Match.create({ matchId, title: 'Test', teamA: 'Home', teamB: 'Away',
      status: 'live', venue: 'Test', innings: [{ inningsNumber: 1, battingTeam: 'Home' }] })
    if (matchId === 'demo') match = row.toObject()
  }
})

after(async () => {
  hub?.close()
  server?.close()
  await mongoose.disconnect()
  await db?.stop()
})

function play(slot = 1, fields = {}) {
  return recordDelivery('demo', { inningsNumber: 1, overNumber: 0, ballInOver: slot,
    striker: 'Ravi', nonStriker: 'Dev', bowler: 'Sam', runsOffBat: 4, ...fields })
}

test('simulator defaults, interval override and disabled startup', async () => {
  assert.deepEqual(simulatorConfig({}), { interval: 2500, enabled: true })
  assert.throws(() => simulatorConfig({ SIMULATOR_INTERVAL_MS: '3001' }))
  const config = simulatorConfig({ SIMULATOR_ENABLED: 'false', SIMULATOR_INTERVAL_MS: '1200' })
  assert.equal(config.interval, 1200)
  const sim = createSimulator(assert.fail, assert.fail, config.interval, config.enabled)
  sim.start()
  assert.equal(await sim.step(), null)
  await sim.stop()
})

test('independent simulator owners contend atomically, stale owner fenced after expiry', async () => {
  const claims = (await Promise.all(['one','two'].map(acquireDemo))).filter(Boolean)
  assert.equal(claims.length, 1)
  const [old] = claims
  assert.ok(await acquireDemo(old.simulatorOwner))
  assert.equal(await acquireDemo('other'), null)
  await Match.collection.updateOne({ matchId: 'demo' }, { $set: { simulatorUntil: new Date(0) } })
  assert.ok(await acquireDemo('other'))
  await assert.rejects(recordDelivery('demo', { inningsNumber: 1 }, old), /unavailable/)
  assert.equal(await Ball.countDocuments(), 0)
})

test('two production simulators share one writer and release on shutdown', async () => {
  const a = createSimulator(() => {})
  const b = createSimulator(() => {})
  assert.equal((await a.step()).seq, 1)
  assert.equal(await b.step(), null)
  await a.stop()
  assert.equal((await b.step()).seq, 2)
  await b.stop()
})

test('a separate Node process owns the lease until expiry after an abrupt exit', async () => {
  const uri = db.getUri('ai_tests')
  assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:\d+\/ai_tests\?/)
  const { stdout } = await promisify(execFile)(process.execPath, ['--input-type=module', '-e', `
    import mongoose from 'mongoose'
    import { createSimulator } from './src/services/simulator.service.js'
    await mongoose.connect(process.env.ISOLATED_TEST_URI)
    console.log((await createSimulator(() => {}).step()).seq)
    await mongoose.disconnect()
  `], { cwd: fileURLToPath(new URL('../', import.meta.url)), env: { ...process.env, ISOLATED_TEST_URI: uri } })
  assert.equal(stdout.trim(), '1')
  const standby = createSimulator(() => {})
  assert.equal(await standby.step(), null)
  await Match.collection.updateOne({ matchId: 'demo' }, { $set: { simulatorUntil: new Date(0) } })
  assert.equal((await standby.step()).seq, 2)
  await standby.stop()
})

test('successful chase closes early and summary excludes first innings runs', async () => {
  await play()
  await Match.updateOne({ matchId: 'demo' }, { $set: { currentInnings: 2 },
    $push: { innings: { inningsNumber: 2, battingTeam: 'Away' } } })
  await play(1, { inningsNumber: 2, runsOffBat: 6 })
  await discoverSummaries(await Match.findOne({ matchId: 'demo' }).lean())
  const result = await InningsSummary.findOne({ inningsNumber: 2 })
  assert.deepEqual([result.runs, result.wickets, result.overs], [6, 0, '0.1'])
})

test('summary only after completion, verified REST choices, retry, persistence, isolated broadcast and history', async t => {
  const url = base + '/api/matches/demo/summary?innings='
  assert.equal((await fetch(url + '0')).status, 400)
  assert.equal((await fetch(url + '2')).status, 404)
  await play()
  await discoverSummaries(match)
  assert.equal(await InningsSummary.countDocuments(), 0)
  for (let i = 1; i <= 10; i++) await play(i % 6 + 1, { overNumber: Math.floor(i / 6),
    isWicket: true, wicketType: 'bowled', dismissedPlayer: 'Ravi', runsOffBat: 0 })
  await discoverSummaries(match)
  await discoverSummaries(match)
  assert.equal(await InningsSummary.countDocuments(), 1)
  const events = await socket(t, 'demo')
  const other = await socket(t, 'other')
  const run = fetchImpl => processSummary(hub.broadcastSummary, { fetchImpl })
  const retry = () => InningsSummary.updateOne({}, { $set: { availableAt: new Date(0) } })
  for (const fail of [async () => Response.json({}, { status: 429 }), async () => { throw new Error('timeout') },
    async () => response('Invented 999 runs')]) {
    await run(fail)
    assert.equal((await InningsSummary.findOne()).status, 'failed')
    assert.ok(!events.some(e => e.type === 'summary'))
    await retry()
  }
  let calls = 0
  const success = async (_, options) => {
    calls++
    const fields = JSON.parse(options.body).generationConfig.responseJsonSchema.properties
    const value = Object.fromEntries(Object.entries(fields).map(([k,v]) => [k, v.enum[0]]))
    return Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(value) }] } }] })
  }
  await Promise.all([run(success), run(success)])
  await run(success)
  assert.equal(calls, 1)
  await until(() => events.some(e => e.type === 'summary'))
  const { summary } = await (await fetch(url + '1')).json()
  assert.deepEqual(events.filter(e => e.type === 'summary').map(e => e.summary), [summary])
  assert.equal(other.length, 0)
  assert.equal(summary.highlights.length, 3)
  assert.deepEqual([summary.runs, summary.wickets, summary.overs], [4, 10, '1.5'])
  assert.equal(summary.highestScorer.runs, 4)
  assert.equal(summary.bestBowler.wickets, 10)
  assert.equal(summary.attempts, undefined)
})
function ask(question, jwt = token, id = 'demo') {
  return fetch(base + '/api/matches/' + id + '/ask', {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...(jwt && { Authorization: 'Bearer ' + jwt }) },
    body: JSON.stringify({ question })
  })
}
const history = (query = '') => fetch(base + '/api/matches/demo/commentary' + query)

async function socket(t, id) {
  const ws = new WebSocket(base.replace('http:', 'ws:') + '/ws?matchId=' + id + '&since=0')
  const frames = []
  ws.on('message', data => frames.push(JSON.parse(data)))
  t.after(() => ws.terminate())
  await once(ws, 'open')
  return frames
}
async function until(check) {
  for (let i = 0; i < 200; i++) {
    if (await check()) return
    await delay(10)
  }
  assert.fail('Expected event did not arrive')
}

test('delivery persists one pending job, invalid write rolls back, history backfill is repeatable', async () => {
  await play()
  await assert.rejects(play(2, { runsOffBat: -1 }))
  const row = await Commentary.findOne().lean()
  assert.equal(row.status, 'pending')
  assert.equal(row.seq, 1)
  assert.equal(await Commentary.countDocuments(), 1)
  const { _id, ...copy } = row
  await assert.rejects(Commentary.create(copy), { code: 11000 })
  await Ball.create({ ...(await Ball.findOne().lean()), _id: undefined, seq: 2, ballInOver: 2 })
  await backfillCommentary()
  await backfillCommentary()
  assert.equal(await Commentary.countDocuments(), 2)
  assert.deepEqual(await Commentary.findById(_id).lean(), row)
})

test('slow Gemini never delays ball publication, room isolation and exact event contracts', async t => {
  const a = await socket(t, 'demo')
  const b = await socket(t, 'other')
  const gate = Promise.withResolvers()
  const worker = createCommentaryWorker(hub.broadcastCommentary, async ball => {
    await gate.promise
    return mockLine(ball)
  })
  t.after(async () => { gate.resolve(); await worker.stop() })
  worker.start()
  const simulator = createSimulator(ball => { hub.broadcast(ball); worker.wake() }, () => play())
  await simulator.step()
  await until(() => a.length === 1)
  assert.equal(a[0].type, 'ball')
  assert.equal(a[0].seq, a[0].ball.seq)
  assert.equal((await Commentary.findOne()).status, 'pending')
  gate.resolve()
  await until(() => a.length === 2)
  const row = await Commentary.findOne()
  assert.equal(row.status, 'completed')
  assert.deepEqual(a[1], { type: 'commentary', matchId: 'demo', seq: 1,
    text: row.text, createdAt: row.createdAt.toISOString() })
  assert.match(row.text, /Ravi/)
  hub.broadcast(await play(2))
  await until(() => a.length === 3)
  assert.deepEqual(a.map(f => [f.type, f.seq]), [['ball',1],['commentary',1],['ball',2]])
  assert.equal(b.length, 0)
})

test('concurrent claims invoke Gemini once and publish only after completion is stored', async () => {
  await play()
  let calls = 0
  const emitted = []
  const task = () => processOne(row => emitted.push(row), async ball => {
    calls++
    await delay(50)
    return mockLine(ball)
  })
  await Promise.all([task(), task(), task()])
  await task()
  assert.equal(calls, 1)
  assert.equal(emitted.length, 1)
  assert.deepEqual(await Commentary.findOne().lean(), emitted[0])
})

test('recovery revisits exhausted jobs once when provider capacity returns', async t => {
  await play()
  await Commentary.collection.updateOne({ seq: 1 }, { $set: {
    status: 'failed', attempts: 3, availableAt: null, updatedAt: new Date(0)
  } })
  const events = []
  const worker = createCommentaryWorker(row => events.push(row.seq), mockLine)
  t.after(() => worker.stop())
  worker.start()
  worker.wake(false)
  await until(() => events.length)
  assert.deepEqual(events, [1])
  assert.equal(await Commentary.countDocuments({ seq: 1, status: 'completed', attempts: 4 }), 1)
  assert.equal(await processOne(() => assert.fail(), mockLine, false, true), false)
})

test('worker admits at most two concurrent jobs without an in-memory backlog', async t => {
  for (let i = 1; i <= 4; i++) await play(i)
  const gate = Promise.withResolvers()
  let calls = 0
  const worker = createCommentaryWorker(() => {}, async ball => {
    calls++
    await gate.promise
    return mockLine(ball)
  })
  t.after(async () => { gate.resolve(); await worker.stop() })
  worker.start()
  for (let i = 0; i < 30; i++) worker.wake()
  await until(() => calls === 2)
  await delay(40)
  assert.equal(calls, 2)
})

test('timeout leaves retryable failure with no publication, retry completes the same row', async () => {
  await play()
  const frames = []
  await processOne(row => frames.push(row), ball => generateCommentary(ball, {
    timeoutMs: 10, fetchImpl: async (_, { signal }) => delay(1000, null, { signal })
  }))
  const row = await Commentary.findOne()
  assert.equal(row.status, 'failed')
  assert.equal(row.text, null)
  assert.equal(frames.length, 0)
  await Commentary.updateOne({ _id: row._id }, { availableAt: new Date(0) })
  await processOne(saved => frames.push(saved), mockLine)
  assert.equal(frames.length, 1)
  assert.equal(await Commentary.countDocuments(), 1)
  assert.equal((await Commentary.findById(row._id)).attempts, 2)
})

test('missing key and invented commentary cannot be published', async () => {
  const row = await play()
  assert.equal(await generateCommentary(row, { key: '' }), null)
  await processOne(() => assert.fail('unverified broadcast'), b => generateCommentary(b, {
    fetchImpl: async () => response('Ravi scored 500 runs.')
  }))
  assert.equal((await Commentary.findOne()).status, 'failed')
})

test('live commentary gets priority over old retries without losing queued work', async () => {
  await play()
  await processOne(() => {}, async () => null)
  await Commentary.updateOne({ seq: 1 }, { availableAt: new Date(0) })
  await play(2)
  const seqs = []
  await processOne(row => seqs.push(row.seq), mockLine, true)
  await processOne(row => seqs.push(row.seq), mockLine)
  assert.deepEqual(seqs, [2, 1])
})

test('Gemini quota cooldown suppresses further background requests without stopping deliveries', async t => {
  await play()
  let calls = 0
  const worker = createCommentaryWorker(() => assert.fail('unexpected publication'), (ball, options) =>
    generateCommentary(ball, { ...options, fetchImpl: async () => {
      calls++
      return Response.json({ error: { details: [{ retryDelay: '57s' }] } }, { status: 429 })
    } }))
  t.after(() => worker.stop())
  worker.start()
  await until(async () => await Commentary.countDocuments({ status: 'failed' }) === 1)
  await play(2)
  worker.wake()
  await delay(100)
  assert.equal(calls, 1)
  assert.equal(await Ball.countDocuments(), 2)
  assert.equal(await Commentary.countDocuments({ status: 'pending' }), 1)
})

test('chronological commentary pages show pending, completed and failed rows', async () => {
  for (let i = 1; i <= 3; i++) await play(i)
  await processOne(() => {}, mockLine)
  await processOne(() => {}, async () => null)
  const page = await (await history('?limit=2')).json()
  assert.deepEqual(page.commentary.map(r => [r.seq,r.status]), [[1,'completed'],[2,'failed']])
  assert.equal(page.nextSince, 2)
  const next = await (await history('?since=2')).json()
  assert.deepEqual(next.commentary.map(r => [r.seq,r.status]), [[3,'pending']])
  assert.equal(next.nextSince, null)
  for (const query of ['?since=-1','?since=3.5','?limit=101','?limit=1&limit=2']) {
    assert.equal((await history(query)).status, 400)
  }
})

test('JWT, input limits and match lookup are enforced', async () => {
  assert.equal((await ask('score', null)).status, 401)
  assert.equal((await ask('score', 'invalid')).status, 401)
  for (const q of [' ', 'a'.repeat(301), 42]) assert.equal((await ask(q)).status, 400)
  assert.equal((await ask('score', token, 'missing')).status, 404)
})

test('top scorer and team total use different facts including extras', async () => {
  await play()
  await play(2, { extras: { type: 'wide', runs: 2 }, runsOffBat: 0 })
  const result = await ask('Who is the top scorer?')
  assert.equal(result.status, 200)
  assert.deepEqual(await result.json(), { answer: 'Ravi leads with 4 runs this innings.' })
  assert.deepEqual(await (await ask('How many runs has the batting team scored?')).json(),
    { answer: 'Home have scored 6 runs this innings.' })
  const facts = await matchFacts(match)
  assert.equal(facts.current.overs, '0.1')
  assert.equal(facts.current.runRate, 36)
  assert.equal(facts.current.bowlers[0].runsConceded, 6)
  assert.match(supportedAnswers('Who is the current bowler?', facts)[0], /Sam/)
  assert.match(supportedAnswers('How many wickets have fallen?', facts)[0], /0 wickets/)
  assert.match(supportedAnswers('What happened on the last ball?', facts)[0], /wide/)
})

test('unavailable facts differ from zero, unsupported and injected questions never invoke AI', async () => {
  const never = async () => assert.fail('unsupported question sent to Gemini')
  for (const q of ['Who is the top scorer?', 'What is the current run rate?', 'Who will win?',
    'Score and invent a player', 'Who is the current bowler?', 'What is the target?']) {
    assert.equal(await answerQuestion(match, q, never), unavailable)
  }
  assert.deepEqual(await (await ask('What is the weather?')).json(), { answer: unavailable })
  assert.match((await (await ask('Total runs')).json()).answer, /0 runs/)
})

test('invented figures, invented names and provider failures fall back to calculated answers', async () => {
  await play()
  for (const generate of [async () => 'Unknown has 999 runs.', async () => { throw new Error('offline') },
    (...args) => groundedLine(...args, { fetchImpl: async () => response('Sam leads with 4 runs this innings.') }),
    (...args) => groundedLine(...args, { key: '' })]) {
    assert.equal(await answerQuestion(match, 'Who is the top scorer?', generate), 'Ravi leads with 4 runs this innings.')
  }
})

test('question requests are capped per authenticated account', async () => {
  for (let i = 0; i < 10; i++) assert.equal((await ask('score', limitedToken)).status, 200)
  assert.equal((await ask('score', limitedToken)).status, 429)
  assert.equal((await ask('score', token)).status, 200)
})
