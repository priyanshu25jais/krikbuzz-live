import { Chat, publicMessage, maxMessageLength } from '../models/Chat.js'

export async function postChat(req, res) {
  const { matchId } = req.match
  const { id: userId, name: userName } = req.user
  const text = typeof req.body?.text === 'string' ? req.body.text.trim() : ''
  if (!text || text.length > maxMessageLength) {
    return res.status(400).json({ error: 'Enter a message of 1 to 500 characters.' })
  }
  const { reserveChat, moderateChat } = req.app.locals
  const finish = reserveChat(userId)
  if (!finish) {
    return res.status(429).json({ error: 'You can send 5 messages per 10 seconds. Please wait and try again.' })
  }
  let saved
  try {
    const result = await moderateChat(text)
    if (result.decision === 'reject') {
      return res.status(422).json({ error: 'Message rejected. Please keep chat respectful and try rephrasing.' })
    }
    if (result.decision !== 'accept') {
      return res.status(503).json({ error: 'Moderation unavailable. Your message was not sent. Try again later.' })
    }
    saved = await Chat.create({ matchId, userId, userName, text, moderationStatus: 'accepted' })
  } finally {
    finish(Boolean(saved))
  }
  const message = publicMessage(saved)
  req.app.emit('chat', matchId, message)
  res.status(201).json(message)
}

export async function getChat(req, res) {
  const { limit = '50', before } = req.query
  if (typeof limit !== 'string' || !/^(?:[1-9]\d?|100)$/.test(limit)) {
    return res.status(400).json({ error: 'Limit must be between 1 and 100.' })
  }
  const filter = { matchId: req.match.matchId, moderationStatus: 'accepted' }
  if (before !== undefined) {
    const cursor = typeof before === 'string' && /^[a-f\d]{24}$/i.test(before) &&
      await Chat.findOne({ ...filter, _id: before }).select('createdAt').lean()
    if (!cursor) return res.status(400).json({ error: 'Invalid chat cursor.' })
    filter.$or = [
      { createdAt: { $lt: cursor.createdAt } },
      { createdAt: cursor.createdAt, _id: { $lt: cursor._id } }
    ]
  }
  const rows = await Chat.find(filter).sort({ createdAt: -1, _id: -1 }).limit(Number(limit) + 1).lean()
  const more = rows.length > Number(limit)
  if (more) rows.pop()
  const messages = rows.reverse().map(publicMessage)
  res.json({ messages, nextBefore: more ? messages[0].id : null })
}
