import mongoose from 'mongoose'

const schema = new mongoose.Schema({
  matchId: { type: String, required: true },
  inningsNumber: { type: Number, required: true, min: 1, validate: Number.isSafeInteger },
  status: { type: String, enum: ['pending', 'failed', 'completed'], default: 'pending' },
  battingTeam: String, runs: Number, wickets: Number, overs: String,
  highestScorer: { name: String, runs: Number, ballsFaced: Number },
  bestBowler: { name: String, wickets: Number, runsConceded: Number, overs: String },
  highlights: { type: [String], default: undefined, validate: lines => lines.length === 3 },
  attempts: { type: Number, default: 0 },
  availableAt: { type: Date, default: Date.now }
}, { timestamps: true, versionKey: false })

schema.index({ matchId: 1, inningsNumber: 1 }, { unique: true })
schema.index({ availableAt: 1 })
export const InningsSummary = mongoose.model('InningsSummary', schema)
