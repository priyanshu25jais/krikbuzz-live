import test from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { createSimulator, nextDelivery } from '../src/services/simulator.service.js'
import { Ball } from '../src/models/Ball.js'

const match = { currentInnings: 1, teamA: 'India', teamB: 'Australia' }

test('automatic immediate start and subsequent delivery within three seconds', async t => {
  const events = []
  const sim = createSimulator(b => events.push(b), async () => events.length + 1)
  t.after(() => sim.stop())
  sim.start()
  sim.start()
  await delay(100)
  assert.deepEqual(events, [1])
  await delay(2500)
  assert.deepEqual(events, [1, 2])
})

test('database failure prevents publication, concurrent step is refused and retry succeeds', async () => {
  const gate = Promise.withResolvers()
  const events = []
  let calls = 0
  const sim = createSimulator(b => events.push(b), () => ++calls === 1 ? gate.promise : 1)
  const first = sim.step()
  assert.equal(await sim.step(), null)
  gate.reject(new Error('database down'))
  await assert.rejects(first)
  assert.deepEqual(events, [])
  await sim.step()
  assert.deepEqual(events, [1])
})

test('strike changes for odd runs and completed overs, extras repeat the slot', async () => {
  const rows = []
  for (const n of [.5, .01, .05, .3, .3, .3, .3, .3, .08, .4]) {
    const doc = new Ball({ ...nextDelivery(match, rows, () => n), seq: rows.length + 1, matchId: 'demo' })
    await doc.validate()
    rows.push(doc.toObject())
  }
  assert.equal(rows[1].striker, rows[0].nonStriker)
  assert.equal(rows[3].ballInOver, 2)
  assert.equal(rows[8].overNumber, 1)
  assert.equal(rows[8].striker, rows[0].striker)
  assert.notEqual(rows[8].bowler, rows[0].bowler)
  assert.notEqual(rows[9].striker, rows[8].striker)
})

test('20 overs start a chase, a winning run starts the next cycle', () => {
  const dot = { ...nextDelivery(match, [], () => .3), totalRuns: 0, isLegalDelivery: true }
  const rows = Array(120).fill(dot)
  const chase = nextDelivery(match, rows, () => .5)
  assert.equal(chase.inningsNumber, 2)
  assert.equal(chase.battingTeam, 'Australia')
  rows.push({ ...chase, isLegalDelivery: true, totalRuns: 1 })
  const next = nextDelivery({ ...match, currentInnings: 2 }, rows)
  assert.equal(next.inningsNumber, 3)
  assert.equal(next.battingTeam, 'India')
  assert.equal(next.ballInOver, 1)
})
