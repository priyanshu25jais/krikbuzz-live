import mongoose from 'mongoose'
import { Match } from '../models/Match.js'
import { Ball } from '../models/Ball.js'
import { settleDelivery } from './predictions.js'
import { Commentary } from '../models/Commentary.js'
import { commentaryRecord } from './commentary.service.js'

export async function initializeDemo() {
  // Insert only. Even updatedAt must stay unchanged on subsequent runs.
  const demo = new Match({
    matchId: 'demo', title: 'India vs Australia', teamA: 'India', teamB: 'Australia',
    venue: 'Wankhede Stadium, Mumbai', innings: [{ inningsNumber: 1, battingTeam: 'India' }]
  })
  try {
    await demo.save()
  } catch (error) {
    if (error.code !== 11000 || !error.keyPattern?.matchId) throw error
  }
}

// Serialize writers on the match document. The counter and delivery become visible together.
export async function recordDelivery(matchId, delivery, snapshot, cycle) {
  return mongoose.connection.transaction(async session => {
    const filter = { matchId, currentInnings: delivery.inningsNumber, lastSeq: { $lt: Number.MAX_SAFE_INTEGER } }
    const update = { $inc: { lastSeq: 1 } }
    if (snapshot) {
      if (snapshot.lastSeq >= Number.MAX_SAFE_INTEGER) throw new Error('Sequence exhausted')
      filter.lastSeq = snapshot.lastSeq
      if (snapshot.simulatorOwner) {
        filter.simulatorOwner = snapshot.simulatorOwner
        filter.$expr = { $gt: ['$simulatorUntil', '$$NOW'] }
      }
      filter.currentInnings = snapshot.currentInnings
      update.$set = { status: 'live' }
      if (delivery.inningsNumber === snapshot.currentInnings + 1) {
        update.$set.currentInnings = delivery.inningsNumber
        update.$push = { innings: { inningsNumber: delivery.inningsNumber, battingTeam: delivery.battingTeam } }
      }
    }
    const match = await Match.findOneAndUpdate(
      filter, update,
      { session, returnDocument: 'after' }
    ).select('+lastSeq')
    if (!match) throw new Error('Match or active innings unavailable')
    const innings = match.innings.find(row => row.inningsNumber === match.currentInnings)
    const ball = new Ball({ ...delivery, matchId, seq: match.lastSeq,
      inningsNumber: match.currentInnings, battingTeam: innings.battingTeam })
    await ball.save({ session })
    // The conditional lastSeq update above fences the simulator's append-only snapshot.
    const verifiedCycle = snapshot && cycle?.at(-1)?.seq === match.lastSeq - 1 ? cycle : undefined
    await settleDelivery(ball, session, verifiedCycle)
    await new Commentary(commentaryRecord(ball)).save({ session })
    return ball
  })
}
