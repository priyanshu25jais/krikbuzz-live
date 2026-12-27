import { Router } from 'express'
import { summaryHistory } from '../services/inningsSummary.service.js'
import { rateLimit } from 'express-rate-limit'
import { ask, commentaryHistory } from '../controllers/matchAI.js'
import { getChat, postChat } from '../controllers/chat.js'
import { verifyJWT, requireRole } from '../middleware/auth.js'
import { listMatches, loadMatch, matchDetails, matchBalls } from '../controllers/matches.js'
import { createPrediction, getPredictions, getLeaderboard } from '../controllers/predictions.js'

export const matches = Router()
matches.get('/', listMatches)
matches.get('/:id', loadMatch, matchDetails)
matches.get('/:id/balls', loadMatch, matchBalls)
matches.get('/:id/summary', loadMatch, summaryHistory)
matches.get('/:id/commentary', loadMatch, commentaryHistory)
matches.post('/:id/ask', verifyJWT, rateLimit({
  windowMs: 60000, limit: 10, keyGenerator: req => req.user.id,
  standardHeaders: 'draft-8', legacyHeaders: false,
  message: { error: 'Question limit reached. Try again in a minute.' }
}), loadMatch, ask)
matches.get('/:id/chat', loadMatch, getChat)
matches.post('/:id/chat', verifyJWT, loadMatch, postChat)
matches.post('/:id/predictions', verifyJWT, requireRole('fan'), loadMatch, createPrediction)
matches.get('/:id/predictions', (req, res, next) => {
  if (req.get('authorization')) return verifyJWT(req, res, next)
  next()
}, loadMatch, getPredictions)
matches.get('/:id/leaderboard', loadMatch, getLeaderboard)
matches.post('/:id/simulate', verifyJWT, requireRole('admin'), async (req, res) => {
  if (req.params.id !== 'demo') return res.status(404).json({ error: 'Simulator not found' })
  const ball = await req.app.locals.simulator.step()
  if (!ball) return res.status(409).json({ error: 'Simulation step in progress' })
  res.status(201).json({ ball })
})
