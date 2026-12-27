import mongoose from 'mongoose'

const positive = { type: Number, min: 1, required: true, validate: Number.isSafeInteger }
const schema = new mongoose.Schema({
  matchId: { type: String, required: true },
  inningsNumber: positive,
  seq: positive,
  text: { type: String, default: null, maxlength: 500 },
  status: { type: String, enum: ['pending', 'completed', 'failed'], required: true },
  model: { type: String, required: true },
  attempts: { type: Number, default: 0 },
  availableAt: { type: Date, default: null }
}, { timestamps: true, versionKey: false })

schema.index({ matchId: 1, seq: 1 }, { unique: true })
schema.index({ availableAt: 1, _id: 1 })
schema.index({ status: 1, availableAt: 1, updatedAt: 1, _id: 1 })
schema.index({ _id: -1, status: 1 }, { partialFilterExpression: { availableAt: { $type: 'date' } } })

export const Commentary = mongoose.model('Commentary', schema)
