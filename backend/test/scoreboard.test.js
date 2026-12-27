import test from 'node:test'
import assert from 'node:assert/strict'
import { scoreboard, scoreInnings } from '../src/services/scoreboard.service.js'
import { Ball } from '../src/models/Ball.js'

const dot = { striker: 'A', nonStriker: 'B', bowler: 'C', runsOffBat: 0, inningsNumber: 1 }
const extra = (type, runs = 1) => ({ ...dot, extras: { type, runs } })
const dots = n => Array(n).fill(dot)

test('empty innings', () => {
  assert.deepEqual(scoreInnings([]), {
    runs: 0, wickets: 0, legalBalls: 0, overs: '0.0', runRate: 0, batters: [], bowlers: []
  })
})

test('dot ball counts for striker and bowler', () => {
  const result = scoreInnings([dot])
  assert.equal(result.overs, '0.1')
  assert.equal(result.batters[0].ballsFaced, 1)
  assert.equal(result.batters[1].ballsFaced, 0)
  assert.equal(result.bowlers[0].legalBalls, 1)
  assert.equal(result.runs, 0)
})

for (const runs of [4, 6]) {
  test(runs + ' off the bat', () => {
    const result = scoreInnings([{ ...dot, runsOffBat: runs }])
    assert.equal(result.runs, runs)
    assert.equal(result.batters[0].runs, runs)
    assert.equal(result.bowlers[0].runsConceded, runs)
  })
}

test('wide charges bowler but counts for neither batter nor over', () => {
  const result = scoreInnings([extra('wide', 3)])
  assert.equal(result.runs, 3)
  assert.equal(result.legalBalls, 0)
  assert.equal(result.batters[0].ballsFaced, 0)
  assert.equal(result.bowlers[0].runsConceded, 3)
})

test('no-ball with a boundary', () => {
  const result = scoreInnings([{ ...extra('no-ball'), runsOffBat: 4 }])
  assert.equal(result.runs, 5)
  assert.equal(result.legalBalls, 0)
  assert.equal(result.batters[0].runs, 4)
  assert.equal(result.batters[0].ballsFaced, 1)
  assert.equal(result.bowlers[0].runsConceded, 5)
})

for (const type of ['bye', 'leg-bye']) {
  test(type + ' is legal unless combined with a no-ball', () => {
    const result = scoreInnings([extra(type, 2), extra('no-ball+' + type, 3)])
    assert.equal(result.runs, 5)
    assert.equal(result.legalBalls, 1)
    assert.equal(result.batters[0].runs, 0)
    assert.equal(result.bowlers[0].runsConceded, 1)
  })
}

test('run-out counts only for the team, caught also credits bowler', () => {
  const result = scoreInnings([
    { ...dot, isWicket: true, wicketType: 'run-out', dismissedPlayer: 'B' },
    { ...dot, nonStriker: 'D', isWicket: true, wicketType: 'caught', dismissedPlayer: 'A' }
  ])
  assert.equal(result.wickets, 2)
  assert.equal(result.bowlers[0].wickets, 1)
})

test('six legal balls complete an over', () => {
  assert.equal(scoreInnings(dots(6)).overs, '1.0')
})

test('seven events with one wide complete one over', () => {
  const result = scoreInnings([extra('wide'), ...dots(6)])
  assert.equal(result.overs, '1.0')
  assert.equal(result.bowlers[0].overs, '1.0')
})

test('rate uses integer legal balls including partial overs', () => {
  const result = scoreInnings([...dots(7), extra('wide', 3)])
  assert.equal(result.runRate, 2.57)
  assert.equal(result.overs, '1.1')
})

test('zero legal balls cannot divide by zero', () => {
  assert.equal(scoreInnings([extra('wide'), extra('no-ball')]).runRate, 0)
})

test('innings remain separate', () => {
  const result = scoreboard([{ inningsNumber: 1 }, { inningsNumber: 2 }],
    [extra('wide'), { ...dot, inningsNumber: 2, runsOffBat: 6 }])
  assert.deepEqual(result.map(row => [row.runs, row.legalBalls]), [[1, 0], [6, 1]])
})

const delivery = { ...dot, matchId: 'test', seq: 1, overNumber: 0, ballInOver: 1, battingTeam: 'Team' }

test('storage derives authoritative totals and legality', async () => {
  const ball = new Ball({ ...delivery, ...extra('no-ball+bye', 3), totalRuns: 100, isLegalDelivery: true })
  await ball.validate()
  assert.equal(ball.totalRuns, 3)
  assert.equal(ball.isLegalDelivery, false)
})

test('reject invalid numeric fields, impossible extras and invalid dismissals', async () => {
  for (const fields of [{ seq: 0 }, { inningsNumber: 1.5 }, { runsOffBat: -1 },
    { overNumber: -1 }, { ballInOver: 7 }, extra('wide', -1), extra('no-ball+bye', 1),
    { ...extra('bye'), runsOffBat: 1 }, { ...extra('no-ball'), isWicket: true,
      wicketType: 'bowled', dismissedPlayer: 'A' }]) {
    await assert.rejects(new Ball({ ...delivery, ...fields }).validate(), { name: 'ValidationError' })
  }
})
