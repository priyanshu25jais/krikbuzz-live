import isEmail from 'validator/lib/isEmail.js'

export function normalizeEmail(value) {
  if (typeof value !== 'string') return null
  const email = value.trim().toLowerCase()
  return isEmail(email) ? email : null
}

export function validPassword(value) {
  return typeof value === 'string' && value.trim().length > 0 &&
    Buffer.byteLength(value) <= 72 && Array.from(value).length >= 8
}
