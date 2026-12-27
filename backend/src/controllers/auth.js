import bcrypt from 'bcryptjs'
import { User, publicProfile } from '../models/User.js'
import { issueToken } from '../services/tokens.js'
import { normalizeEmail, validPassword } from '../utils/credentials.js'

// Spend the same bcrypt work on unknown accounts as on incorrect passwords.
const dummyHash = bcrypt.hashSync('unused login comparison', 12)

function session(user) {
  return { token: issueToken(user), user: publicProfile(user) }
}

export async function signup(req, res) {
  const { name, password } = req.body ?? {}
  const email = normalizeEmail(req.body?.email)
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 100) {
    return res.status(400).json({ error: 'Name must contain 1 to 100 characters' })
  }
  if (!email) return res.status(400).json({ error: 'A valid email is required' })
  if (!validPassword(password)) {
    return res.status(400).json({ error: 'Password must contain at least 8 characters and at most 72 bytes' })
  }
  try {
    const user = await User.create({ name, email, password, role: 'fan' })
    res.status(201).json(session(user))
  } catch (error) {
    if (error.code !== 11000) throw error
    res.status(409).json({ error: 'Email already registered' })
  }
}

export async function login(req, res) {
  const email = normalizeEmail(req.body?.email)
  const password = req.body?.password
  const invalid = () => res.status(401).json({ error: 'Invalid email or password' })
  if (!email || !validPassword(password)) return invalid()
  const user = await User.findOne({ email }).select('+password')
  const matches = await bcrypt.compare(password, user?.password ?? dummyHash)
  if (!user || !matches) return invalid()
  res.json(session(user))
}

export function me(req, res) {
  res.json(req.user)
}
