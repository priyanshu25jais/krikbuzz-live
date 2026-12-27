import mongoose from 'mongoose'

const text = { type: String, trim: true, required: true }
const positive = { type: Number, min: 1, required: true, validate: Number.isSafeInteger }
const innings = new mongoose.Schema({
  inningsNumber: positive,
  battingTeam: text
}, { _id: false })

const schema = new mongoose.Schema({
  matchId: { ...text, unique: true, match: /^[A-Za-z0-9_-]{1,80}$/ },
  title: text,
  teamA: text,
  teamB: text,
  venue: text,
  status: { type: String, enum: ['upcoming', 'live', 'completed'], default: 'upcoming', required: true },
  currentInnings: { ...positive, default: 1 },
  predictionRevision: { type: Number, default: 0, select: false },
  simulatorOwner: { type: String, select: false },
  simulatorUntil: { type: Date, select: false },
  innings: {
    type: [innings],
    required: true,
    validate(rows) {
      const numbers = new Set(rows.map(row => row.inningsNumber))
      return numbers.size === rows.length && numbers.has(this.currentInnings) &&
        rows.every(row => [this.teamA, this.teamB].includes(row.battingTeam))
    }
  },
  lastSeq: { type: Number, default: 0, min: 0, validate: Number.isSafeInteger, select: false }
}, { timestamps: true })

export const Match = mongoose.model('Match', schema)
