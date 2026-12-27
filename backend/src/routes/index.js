import { Router } from 'express'
import { health } from '../controllers/health.js'
import { auth } from './auth.js'
import { matches } from './matches.js'

export const api = Router()
api.get('/health', health)
api.use('/auth', auth)
api.use('/matches', matches)
