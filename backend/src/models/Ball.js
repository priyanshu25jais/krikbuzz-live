import mongoose from 'mongoose'
import { deliveryFacts } from '../services/scoreboard.service.js'

const text = { type: String, trim: true, required: true }
const count = { type: Number, min: 0, required: true, validate: Number.isSafeInteger }
const positive = { ...count, min: 1 }
const extras = new mongoose.Schema({
  type: {
    type: String, required: true, default: 'none',
    enum: ['none', 'wide', 'no-ball', 'bye', 'leg-bye', 'no-ball+bye', 'no-ball+leg-bye']
  },
  runs: { ...count, default: 0 }
}, { _id: false })

const schema = new mongoose.Schema({
  matchId: text,
  inningsNumber: positive,
  seq: positive,
  overNumber: count,
  ballInOver: { ...positive, max: 6 },
  battingTeam: text,
  striker: text,
  nonStriker: text,
  bowler: text,
  runsOffBat: count,
  extras: { type: extras, required: true, default: () => ({}) },
  totalRuns: count,
  isLegalDelivery: { type: Boolean, required: true },
  isWicket: { type: Boolean, default: false, required: true },
  wicketType: {
    type: String, default: null,
    enum: ['bowled', 'caught', 'lbw', 'stumped', 'hit-wicket', 'run-out', 'obstructing-field', 'hit-ball-twice']
  },
  dismissedPlayer: { type: String, trim: true, default: null },
  timestamp: { type: Date, required: true, default: Date.now }
})

schema.index({ matchId: 1, seq: 1 }, { unique: true })
schema.index({ matchId: 1, inningsNumber: 1, seq: 1 })

schema.pre('validate', function () {
  if (!this.extras?.type) return
  const { type, runs } = this.extras
  const min = type.includes('+') ? 2 : 1
  if (type === 'none' ? runs !== 0 : runs < min || (type === 'no-ball' && runs !== 1)) {
    this.invalidate('extras.runs', 'Inconsistent extras')
  }
  if (this.runsOffBat && !['none', 'no-ball'].includes(type)) {
    this.invalidate('runsOffBat', 'Bat runs cannot accompany wides or byes')
  }
  const facts = deliveryFacts(this)
  this.totalRuns = facts.totalRuns
  this.isLegalDelivery = facts.isLegalDelivery
  if (this.isWicket) {
    const allowed = type === 'wide' ? ['stumped', 'hit-wicket', 'run-out', 'obstructing-field']
      : ['run-out', 'obstructing-field', 'hit-ball-twice']
    if (!this.wicketType || (!facts.isLegalDelivery && !allowed.includes(this.wicketType))) {
      this.invalidate('wicketType', 'Invalid dismissal for delivery')
    }
    if (![this.striker, this.nonStriker].includes(this.dismissedPlayer)) {
      this.invalidate('dismissedPlayer', 'Expected a batter at the crease')
    }
  } else if (this.wicketType || this.dismissedPlayer) {
    this.invalidate('isWicket', 'Unexpected dismissal details')
  }
})

export const Ball = mongoose.model('Ball', schema)
