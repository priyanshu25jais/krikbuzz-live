import { User, publicProfile } from '../models/User.js'
import { readToken } from '../services/tokens.js'

export async function verifyJWT(req, res, next) {
  const bearer = /^Bearer +([^\s]+)$/i.exec(req.get('authorization') ?? '')
  const claims = bearer && readToken(bearer[1])
  const user = claims && await User.findById(claims.id)
  if (!user || user.role !== claims.role) {
    return res.status(401).json({ error: 'Authentication required' })
  }
  req.user = publicProfile(user)
  next()
}

export function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Authentication required' })
    if (!roles.includes(req.user.role)) return res.status(403).json({ error: 'Forbidden' })
    next()
  }
}
