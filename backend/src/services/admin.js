import { User } from '../models/User.js'
import { normalizeEmail, validPassword } from '../utils/credentials.js'

export async function seedAdmin() {
  const email = normalizeEmail(process.env.ADMIN_EMAIL)
  const password = process.env.ADMIN_PASSWORD
  if (!email || !validPassword(password)) throw new Error('Invalid admin configuration')
  if (await User.exists({ email })) return false
  try {
    await User.create({ name: 'Administrator', email, password, role: 'admin' })
    return true
  } catch (error) {
    if (error.code === 11000) return false
    throw error
  }
}
