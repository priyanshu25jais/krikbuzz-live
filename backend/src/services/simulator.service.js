import { randomUUID } from 'node:crypto'
import { Match } from '../models/Match.js'
import { Ball } from '../models/Ball.js'
import { recordDelivery } from './matches.js'
import { inningsProgress, scoreInnings } from './scoreboard.service.js'

const teams = [
  ['A. Mehta', 'R. Kapoor', 'V. Nair', 'S. Shah', 'N. Reddy', 'I. Singh', 'D. Rao', 'K. Joshi', 'P. Kumar', 'A. Das', 'M. Khan'],
  ['J. Harris', 'T. Clarke', 'M. Evans', 'L. Scott', 'D. Wilson', 'C. Marsh', 'S. Riley', 'A. Reed', 'B. King', 'N. Cooper', 'F. Grant']
]

function outcome(random) {
  const n = random()
  if (n < .04) return { runsOffBat: 0, extras: { type: 'wide', runs: 1 } }
  if (n < .06) return { runsOffBat: 0, extras: { type: 'no-ball', runs: 1 } }
  if (n < .11) return { runsOffBat: 0, isWicket: true, wicketType: 'bowled' }
  return { runsOffBat: n < .39 ? 0 : n < .72 ? 1 : n < .81 ? 2 : n < .82 ? 3 : n < .94 ? 4 : 6 }
}

export function nextDelivery(match, history, random = Math.random) {
  let inningsNumber = match.currentInnings
  let { balls, score, ended } = inningsProgress(inningsNumber, history)
  if (ended) {
    inningsNumber++
    balls = []
    score = scoreInnings([])
  }
  const side = (inningsNumber - 1) % 2
  const lineup = teams[side]
  let [striker, nonStriker] = lineup
  const last = balls.at(-1)
  if (last) {
    striker = last.isWicket ? lineup[score.wickets + 1] : last.striker
    nonStriker = last.nonStriker
    const crossed = (last.totalRuns - (last.isLegalDelivery ? 0 : 1)) % 2 === 1
    const overEnded = last.isLegalDelivery && score.legalBalls % 6 === 0
    if (crossed !== overEnded) [striker, nonStriker] = [nonStriker, striker]
  }
  const overNumber = Math.floor(score.legalBalls / 6)
  const result = outcome(random)
  // A no-ball gives a free hit through the next legal delivery.
  const freeHit = balls.findLast(b => b.extras?.type !== 'wide')?.extras?.type.startsWith('no-ball')
  if (result.isWicket && freeHit) return nextDelivery(match, history, () => .5)
  return {
    inningsNumber, battingTeam: side ? match.teamB : match.teamA,
    overNumber, ballInOver: score.legalBalls % 6 + 1,
    bowler: teams[1 - side][10 - overNumber % 5], striker, nonStriker,
    ...result, dismissedPlayer: result.isWicket ? striker : null
  }
}

export function simulatorConfig(env = process.env) {
  const enabled = env.SIMULATOR_ENABLED ?? 'true'
  const interval = Number(env.SIMULATOR_INTERVAL_MS ?? 2500)
  if (!['true', 'false'].includes(enabled) || !Number.isInteger(interval) || interval < 100 || interval > 3000) {
    throw new Error('Expected SIMULATOR_ENABLED=true/false and SIMULATOR_INTERVAL_MS between 100 and 3000')
  }
  return { enabled: enabled === 'true', interval }
}

export function acquireDemo(owner) {
  // Use MongoDB time on all hosts. Claim and read the simulation snapshot together.
  return Match.collection.findOneAndUpdate({
    matchId: 'demo', $or: [{ simulatorOwner: owner }, { simulatorUntil: { $exists: false } },
      { $expr: { $lte: ['$simulatorUntil', '$$NOW'] } }]
  }, [{ $set: { simulatorOwner: owner, simulatorUntil: { $add: ['$$NOW', 10000] } } }],
  { returnDocument: 'after', includeResultMetadata: false })
}

async function persist(owner) {
  const match = await acquireDemo(owner)
  if (!match) return null
  const first = match.currentInnings - (match.currentInnings % 2 === 0 ? 1 : 0)
  const history = await Ball.find({ matchId: 'demo', inningsNumber: { $gte: first } })
    .sort({ inningsNumber: 1, seq: 1 }).lean()
  const doc = await recordDelivery('demo', nextDelivery(match, history), match, history)
  return doc.toObject({ versionKey: false, transform: (_, row) => { delete row._id } })
}

export function createSimulator(broadcast, write = persist, interval = 2500, enabled = true) {
  const owner = randomUUID()
  let timer, active
  async function step() {
    if (active || !enabled) return null
    active = Promise.resolve().then(() => write === persist ? persist(owner) : write())
    try {
      const ball = await active
      if (!ball) return null
      try { broadcast(ball) } catch { console.warn('Broadcast failed. Hub recovery will retry.') }
      return ball
    } finally {
      active = undefined
    }
  }
  function tick() {
    step().catch(error => console.error('Simulation step failed', error.name, error.code))
  }
  return {
    step,
    start() {
      if (timer || !enabled) return
      timer = setInterval(tick, interval)
      tick()
    },
    async stop() {
      clearInterval(timer)
      timer = undefined
      await active?.catch(() => {})
      if (write === persist && enabled && Match.db.readyState === 1) {
        await Match.collection.updateOne({ matchId: 'demo', simulatorOwner: owner },
          { $unset: { simulatorOwner: '', simulatorUntil: '' } })
      }
    }
  }
}
