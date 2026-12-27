import { Commentary } from '../models/Commentary.js'
import { answerQuestion } from '../services/matchQA.service.js'

export async function ask(req, res) {
  const question = req.body?.question
  if (typeof question !== 'string' || !question.trim() || question.trim().length > 300) {
    return res.status(400).json({ error: 'Enter a question of 1 to 300 characters.' })
  }
  const answer = await answerQuestion(req.match, question.trim(), req.app.locals.generateAnswer)
  res.set('Cache-Control', 'no-store').json({ answer })
}

export async function commentaryHistory(req, res) {
  const { since = '0', limit = '50' } = req.query
  if (typeof since !== 'string' || !/^\d+$/.test(since) || !Number.isSafeInteger(Number(since)) ||
      typeof limit !== 'string' || !/^(?:[1-9]\d?|100)$/.test(limit)) {
    return res.status(400).json({ error: 'Use a non-negative integer since and a limit of 1 to 100.' })
  }
  const commentary = await Commentary.find({ matchId: req.match.matchId, seq: { $gt: Number(since) } },
    'matchId inningsNumber seq status text model createdAt updatedAt -_id')
    .sort({ seq: 1 }).limit(Number(limit) + 1).lean()
  const more = commentary.length > Number(limit)
  if (more) commentary.pop()
  res.set('Cache-Control', 'no-store').json({ commentary, nextSince: more ? commentary.at(-1).seq : null })
}
