import mongoose from 'mongoose'

export const buckets = ['0-5', '6-10', '11+']
const integer = { type: Number, required: true, validate: Number.isSafeInteger }

const schema = new mongoose.Schema({
  matchId: { type: String, required: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  inningsNumber: { ...integer, min: 1 },
  overNumber: { ...integer, min: 0, max: 19 },
  bucket: { type: String, enum: buckets, required: true },
  actualRuns: { type: Number, min: 0, default: null, validate: n => n === null || Number.isSafeInteger(n) },
  pointsAwarded: { type: Number, enum: [0, 3, 10], default: null },
  status: { type: String, required: true, enum: ['open', 'locked', 'scored'], default: 'open' }
}, { timestamps: true, versionKey: false })

schema.index({ matchId: 1, userId: 1, inningsNumber: 1, overNumber: 1 }, { unique: true })
schema.index({ matchId: 1, inningsNumber: 1, overNumber: 1, status: 1 })
schema.index({ matchId: 1, status: 1, userId: 1, pointsAwarded: 1 })

export const Prediction = mongoose.model('Prediction', schema)
