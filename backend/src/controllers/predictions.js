import { buckets } from '../models/Prediction.js'
import { leaderboard, predictionState, submitPrediction } from '../services/predictions.js'

export async function createPrediction(req, res) {
  const { innings, over, inningsNumber = innings, overNumber = over, bucket } = req.body ?? {}
  if ((innings !== undefined && innings !== inningsNumber) ||
      (over !== undefined && over !== overNumber) ||
      !Number.isSafeInteger(inningsNumber) || inningsNumber < 1 ||
      !Number.isSafeInteger(overNumber) || overNumber < 0 || overNumber >= 20 ||
      !buckets.includes(bucket)) {
    return res.status(400).json({ error: 'Invalid innings, over or prediction bucket' })
  }
  try {
    const result = await submitPrediction(req.match.matchId, req.user.id, { inningsNumber, overNumber, bucket })
    if (result.error) return res.status(result.status).json({ error: result.error })
    res.status(201).json(result.prediction)
  } catch (error) {
    if (error.code !== 11000) throw error
    res.status(409).json({ error: 'You already predicted this over' })
  }
}

export async function getPredictions(req, res) {
  res.set('Cache-Control', 'private, no-store')
  res.json(await predictionState(req.match, req.user?.id))
}

export async function getLeaderboard(req, res) {
  res.json({ leaderboard: await leaderboard(req.match.matchId) })
}
