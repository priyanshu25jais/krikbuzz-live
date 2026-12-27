import { Match } from '../models/Match.js'
import { Ball } from '../models/Ball.js'
import { scoreboard } from '../services/scoreboard.service.js'
import { predictionWindow } from '../services/predictions.js'

const publicFields = '-_id -__v'
const withScore = (match, balls) => ({
  ...match, scoreboard: scoreboard(match.innings, balls), predictionWindow: predictionWindow(match, balls)
})

export async function listMatches(req, res) {
  const matches = await Match.find({}, publicFields).sort({ createdAt: -1 }).lean()
  const grouped = new Map(matches.map(match => [match.matchId, []]))
  const balls = await Ball.find({ matchId: { $in: [...grouped.keys()] } }, publicFields)
    .sort({ matchId: 1, seq: 1 }).lean()
  for (const ball of balls) grouped.get(ball.matchId).push(ball)
  res.json({ matches: matches.map(match => withScore(match, grouped.get(match.matchId))) })
}

export async function loadMatch(req, res, next) {
  const matchId = req.params.id
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(matchId)) return res.status(400).json({ error: 'Invalid match ID' })
  req.match = await Match.findOne({ matchId }, publicFields).lean()
  if (!req.match) return res.status(404).json({ error: 'Match not found' })
  next()
}

function deliveries(matchId, since = 0) {
  return Ball.find({ matchId, seq: { $gt: since } }, publicFields).sort({ seq: 1 }).lean()
}

export async function matchDetails(req, res) {
  // Dashboard bootstrap needs only the active pair of innings, even after days of demo play.
  if (req.query.scope === 'cycle') {
    const { currentInnings, matchId } = req.match
    const first = currentInnings % 2 ? currentInnings : currentInnings - 1
    const innings = req.match.innings.filter(row => row.inningsNumber >= first)
    const balls = await Ball.find({ matchId, inningsNumber: { $gte: first, $lte: currentInnings } }, publicFields)
      .sort({ inningsNumber: 1, seq: 1 }).lean()
    return res.json({ ...withScore({ ...req.match, innings }, balls), balls })
  }
  res.json(withScore(req.match, await deliveries(req.match.matchId)))
}

export async function matchBalls(req, res) {
  const { since = '0' } = req.query
  if (typeof since !== 'string' || !/^\d+$/.test(since) || !Number.isSafeInteger(Number(since))) {
    return res.status(400).json({ error: 'since must be a non-negative safe integer' })
  }
  res.json({ balls: await deliveries(req.match.matchId, Number(since)) })
}
