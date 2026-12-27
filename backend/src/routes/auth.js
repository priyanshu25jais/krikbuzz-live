import { Router } from 'express'
import { rateLimit } from 'express-rate-limit'
import { login, me, signup } from '../controllers/auth.js'
import { requireRole, verifyJWT } from '../middleware/auth.js'

function limitAttempts(limit) {
  return rateLimit({
    windowMs: 15 * 60 * 1000,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: 'Too many attempts. Try again later.' }
  })
}

export const auth = Router()
auth.use((req, res, next) => {
  res.set('Cache-Control', 'no-store')
  next()
})
auth.post('/signup', limitAttempts(10), signup)
auth.post('/login', limitAttempts(20), login)
auth.get('/me', verifyJWT, me)
auth.get('/admin', verifyJWT, requireRole('admin'), me)
