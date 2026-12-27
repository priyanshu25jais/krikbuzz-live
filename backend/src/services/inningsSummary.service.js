import { InningsSummary } from '../models/InningsSummary.js'
import { Match } from '../models/Match.js'
import { Ball } from '../models/Ball.js'
import { inningsProgress } from './scoreboard.service.js'
import { generateJSON } from './gemini.js'

export function publicSummary(row) {
  const { matchId, inningsNumber, status, battingTeam, runs, wickets, overs,
    highestScorer, bestBowler, highlights } = row
  return { matchId, inningsNumber, status, battingTeam, runs, wickets, overs,
    highestScorer, bestBowler, highlights }
}

// Reconcile after commit, including a crash between the final ball and the worker.
export async function discoverSummaries(match) {
  const { matchId } = match
  const known = new Set(await InningsSummary.distinct('inningsNumber', { matchId }))
  for (const { inningsNumber, battingTeam } of match.innings) {
    if (known.has(inningsNumber) || inningsNumber > match.currentInnings) continue
    const first = inningsNumber % 2 ? inningsNumber : inningsNumber - 1
    const rows = await Ball.find({ matchId, inningsNumber: { $gte: first, $lte: inningsNumber } })
      .sort({ inningsNumber: 1, seq: 1 }).lean()
    const { score, ended, balls } = inningsProgress(inningsNumber, rows)
    if (!ended || !balls.length) continue
    const { runs, wickets, overs, batters, bowlers } = score
    const highestScorer = batters.sort((a, b) => b.runs - a.runs || a.ballsFaced - b.ballsFaced)[0]
    const bestBowler = bowlers.sort((a, b) => b.wickets - a.wickets || a.runsConceded - b.runsConceded)[0]
    const key = { matchId, inningsNumber }
    await InningsSummary.updateOne(key, { $setOnInsert: { ...key, battingTeam, runs, wickets, overs,
      highestScorer, bestBowler, status: 'pending', availableAt: new Date() } }, { upsert: true })
    // Bound historical work per sweep.
    return
  }
}

export async function generateHighlights(facts, options) {
  const { battingTeam, runs, wickets, overs, highestScorer: bat, bestBowler: bowl } = facts
  const choices = {
    score: [battingTeam + ' finished on ' + runs + '/' + wickets + ' in ' + overs + ' overs.',
      'After ' + overs + ' overs, ' + battingTeam + ' closed on ' + runs + '/' + wickets + '.'],
    batting: [bat.name + ' led the scoring with ' + bat.runs + ' off ' + bat.ballsFaced + ' balls.',
      'Top score for ' + battingTeam + ': ' + bat.name + ' with ' + bat.runs + ' runs.'],
    bowling: [bowl.name + ' returned ' + bowl.wickets + '/' + bowl.runsConceded + ' in ' + bowl.overs + ' overs.',
      'Best bowling figures: ' + bowl.name + ' with ' + bowl.wickets + ' for ' + bowl.runsConceded + '.']
  }
  const keys = Object.keys(choices)
  const schema = { type: 'object', required: keys, additionalProperties: false,
    properties: Object.fromEntries(keys.map(k => [k, { type: 'string', enum: choices[k] }])) }
  const { value } = await generateJSON('Compose three concise cricket highlights using only the supplied innings facts and permitted sentences.',
    JSON.stringify(facts), schema, options) ?? {}
  if (!value || Object.keys(value).length !== 3 || !keys.every(k => choices[k].includes(value[k]))) return null
  return keys.map(k => value[k])
}

export async function processSummary(publish, options = {}) {
  const job = await InningsSummary.findOneAndUpdate(
    { status: { $ne: 'completed' }, availableAt: { $lte: new Date() } },
    { $inc: { attempts: 1 }, $set: { status: 'pending', availableAt: new Date(Date.now() + 30000) } },
    { sort: { availableAt: 1 }, returnDocument: 'after' }).lean()
  if (!job) return
  let delay = Math.min(900000, 30000 * 2 ** Math.min(job.attempts - 1, 5))
  const highlights = await generateHighlights(publicSummary(job), { ...options, onRateLimit(ms) {
    delay = Math.max(delay, ms)
    options.onRateLimit?.(ms)
  } })
  const changes = highlights ? { status: 'completed', highlights, availableAt: null }
    : { status: 'failed', availableAt: new Date(Date.now() + delay) }
  const saved = await InningsSummary.findOneAndUpdate({ _id: job._id, attempts: job.attempts, status: 'pending' },
    { $set: changes }, { runValidators: true, returnDocument: 'after' }).lean()
  if (saved && highlights) publish(publicSummary(saved))
}

export function createSummaryWorker(publish) {
  let timer, running, resumeAt = 0
  async function sweep() {
    for await (const match of Match.find().select('matchId currentInnings innings').lean()) {
      await discoverSummaries(match)
    }
    if (Date.now() >= resumeAt && process.env.GEMINI_API_KEY?.trim()) {
      await processSummary(publish, { onRateLimit(ms) { resumeAt = Date.now() + ms } })
    }
  }
  function wake() {
    if (running) return
    running = sweep().catch(() => console.warn('Innings summary will retry.'))
      .finally(() => { running = undefined })
  }
  return {
    start() {
      if (timer) return
      timer = setInterval(wake, 10000)
      wake()
    },
    async stop() { clearInterval(timer); await running }
  }
}

export async function summaryHistory(req, res) {
  const { innings } = req.query
  if (typeof innings !== 'string' || !/^[1-9]\d*$/.test(innings) || !Number.isSafeInteger(Number(innings))) {
    return res.status(400).json({ error: 'Invalid innings' })
  }
  const inningsNumber = Number(innings)
  const { matchId } = req.match
  if (!req.match.innings.some(i => i.inningsNumber === inningsNumber)) {
    return res.status(404).json({ error: 'Unknown innings' })
  }
  const row = await InningsSummary.findOne({ matchId, inningsNumber }).lean()
  res.set('Cache-Control', 'no-store')
  res.json({ summary: row ? publicSummary(row) : { matchId, inningsNumber, status: 'pending' } })
}
