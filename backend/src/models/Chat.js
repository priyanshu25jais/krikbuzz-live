import mongoose from 'mongoose'

export const maxMessageLength = 500

const schema = new mongoose.Schema({
  matchId: { type: String, required: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  userName: { type: String, required: true, trim: true, maxlength: 100 },
  text: { type: String, required: true, trim: true, maxlength: maxMessageLength },
  moderationStatus: { type: String, required: true, enum: ['accepted'] },
  createdAt: { type: Date, required: true, default: Date.now, immutable: true }
}, { versionKey: false })

schema.index({ matchId: 1, moderationStatus: 1, createdAt: -1, _id: -1 })

export const Chat = mongoose.model('Chat', schema)

export function publicMessage({ _id, userId, userName, text, createdAt }) {
  return { id: String(_id), userId: String(userId), userName, text, createdAt }
}
