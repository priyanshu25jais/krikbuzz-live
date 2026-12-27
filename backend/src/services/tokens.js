import jwt from 'jsonwebtoken'

const algorithm = 'HS256'

export function tokenConfig() {
  const secret = process.env.JWT_SECRET
  const duration = process.env.JWT_EXPIRES_IN ?? '1h'
  if (!secret || Buffer.byteLength(secret.trim()) < 32) {
    throw new Error('JWT_SECRET must contain at least 32 bytes')
  }
  const match = /^([1-9]\d*)([smhdw]?)$/.exec(duration)
  const units = { '': 1, s: 1, m: 60, h: 3600, d: 86400, w: 604800 }
  const expiresIn = match && Number(match[1]) * units[match[2]]
  if (!Number.isSafeInteger(expiresIn)) throw new Error('Invalid JWT_EXPIRES_IN. Use seconds or a duration like 1h.')
  return { secret, expiresIn }
}

export function issueToken({ id, role }) {
  const { secret, expiresIn } = tokenConfig()
  return jwt.sign({ id, role }, secret, { algorithm, expiresIn })
}

export function readToken(token) {
  const { secret } = tokenConfig()
  try {
    const claims = jwt.verify(token, secret, { algorithms: [algorithm] })
    if (typeof claims.id === 'string' && /^[a-f0-9]{24}$/.test(claims.id) &&
        Number.isFinite(claims.exp) && ['fan', 'admin'].includes(claims.role)) return claims
  } catch (error) {
    if (!(error instanceof jwt.JsonWebTokenError)) throw error
  }
  return null
}
