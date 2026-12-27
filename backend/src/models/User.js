import mongoose from 'mongoose'
import bcrypt from 'bcryptjs'
import { normalizeEmail, validPassword } from '../utils/credentials.js'

const schema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, maxlength: 100 },
  email: {
    type: String, required: true, unique: true, trim: true, lowercase: true,
    validate: value => Boolean(normalizeEmail(value))
  },
  password: { type: String, required: true, select: false, validate: validPassword },
  role: { type: String, enum: ['fan', 'admin'], default: 'fan', required: true, immutable: true }
}, {
  timestamps: true,
  toJSON: { transform: doc => publicProfile(doc) }
})

schema.pre('save', async function () {
  if (this.isModified('password')) this.password = await bcrypt.hash(this.password, 12)
})

export function publicProfile({ id, name, email, role }) {
  return { id, name, email, role }
}

export const User = mongoose.model('User', schema)
