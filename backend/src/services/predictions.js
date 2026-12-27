import mongoose from 'mongoose'
import { Prediction, buckets } from '../models/Prediction.js'
import { Match } from '../models/Match.js'
import { Ball } from '../models/Ball.js'
import { User } from '../models/User.js'
import { inningsProgress } from './scoreboard.service.js'

export function pointsFor(bucket, runs) {
  const actual = runs <= 5 ? 0 : runs <= 10 ? 1 : 2
  return [10, 3, 0][Math.abs(actual - buckets.indexOf(bucket))]
}

function history(matchId, inningsNumber, session) {
  const first = inningsNumber % 2 ? inningsNumber : inningsNumber - 1
  return Ball.find({ matchId, inningsNumber: { $gte: first, $lte: inningsNumber } })
    .sort({ inningsNumber: 1, seq: 1 }).session(session).lean()
}

export function predictionWindow(match, rows) {
  const inningsNumber = match.currentInnings
  const { balls, ended } = inningsProgress(inningsNumber, rows)
  const last = balls.at(-1)
  const currentOver = last?.overNumber ?? 0
  const closed = ended || match.status === 'completed'
  const scored = Boolean(last && (closed || (last.isLegalDelivery && last.ballInOver === 6)))
  const next = last ? currentOver + 1 : 0
  return {
    inningsNumber, currentOver,
    status: scored ? 'scored' : last ? 'locked' : closed ? 'closed' : 'open',
    openOver: closed || next >= 20 ? null : next
  }
}

export async function submitPrediction(matchId, userId, { inningsNumber, overNumber, bucket }) {
  return mongoose.connection.transaction(async session => {
    // A real write serializes this check with the allocator's lastSeq increment.
    const match = await Match.findOneAndUpdate({ matchId }, { $inc: { predictionRevision: 1 } },
      { session, timestamps: false }).lean()
    if (!match) return { error: 'Match not found', status: 404 }
    if (inningsNumber !== match.currentInnings) {
      return inningsNumber < match.currentInnings
        ? { error: 'Innings closed', status: 409 }
        : { error: 'Unknown innings', status: 400 }
    }
    const window = predictionWindow(match, await history(matchId, inningsNumber, session))
    if (window.openOver === null || overNumber < window.openOver) {
      return { error: 'Over locked', status: 409 }
    }
    const prediction = new Prediction({ matchId, userId, inningsNumber, overNumber, bucket })
    await prediction.save({ session })
    return { prediction }
  })
}

export async function scoreOver(key, runs, session) {
  // Only locked records qualify. Store the final value once, never increment a balance.
  await Prediction.bulkWrite(buckets.map(bucket => ({
    updateMany: {
      filter: { ...key, status: 'locked', bucket },
      update: { $set: { status: 'scored', actualRuns: runs, pointsAwarded: pointsFor(bucket, runs) } }
    }
  })), { session })
}

export async function settleDelivery(ball, session, verifiedCycle) {
  const { matchId, inningsNumber, overNumber } = ball
  const key = { matchId, inningsNumber, overNumber }
  if (ball.ballInOver === 1) {
    await Prediction.updateMany({ ...key, status: 'open' }, { $set: { status: 'locked' } }, { session })
  }
  const fullOver = ball.isLegalDelivery && ball.ballInOver === 6
  if (!fullOver && !ball.isWicket && inningsNumber % 2 === 1) return
  const rows = verifiedCycle ? [...verifiedCycle, ball] : await history(matchId, inningsNumber, session)
  const { balls, ended } = inningsProgress(inningsNumber, rows)
  if (!fullOver && !ended) return
  const runs = balls.reduce((sum, b) => b.overNumber === overNumber ? sum + b.totalRuns : sum, 0)
  await scoreOver(key, runs, session)
  if (ended) {
    // Unplayed overs are closed without points or a fabricated result.
    await Prediction.updateMany({ matchId, inningsNumber, status: 'open' },
      { $set: { status: 'locked' } }, { session })
  }
}

export async function leaderboard(matchId) {
  const rows = await Prediction.aggregate([
    { $match: { matchId } },
    { $group: {
      _id: '$userId',
      totalPoints: { $sum: { $cond: [{ $eq: ['$status', 'scored'] }, '$pointsAwarded', 0] } },
      predictionsCount: { $sum: { $cond: [{ $eq: ['$status', 'scored'] }, 1, 0] } },
      correctPredictions: { $sum: { $cond: [{ $eq: ['$pointsAwarded', 10] }, 1, 0] } },
      partialPredictions: { $sum: { $cond: [{ $eq: ['$pointsAwarded', 3] }, 1, 0] } }
    } },
    { $lookup: { from: User.collection.name, localField: '_id', foreignField: '_id',
      pipeline: [{ $project: { name: 1 } }], as: 'user' } },
    { $unwind: '$user' },
    { $sort: { totalPoints: -1, correctPredictions: -1, _id: 1 } },
    { $project: { _id: 0, userId: '$_id', name: '$user.name', totalPoints: 1,
      predictionsCount: 1, correctPredictions: 1, partialPredictions: 1 } }
  ])
  return rows.map((row, i) => ({ rank: i + 1, ...row }))
}

export async function predictionState(match, userId) {
  const { matchId, currentInnings } = match
  const rows = await history(matchId, currentInnings)
  const predictions = userId ? await Prediction.find({ matchId, userId })
    .sort({ inningsNumber: -1, overNumber: -1 }).limit(40).lean() : []
  return { ...predictionWindow(match, rows), predictions }
}
