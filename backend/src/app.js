import express from 'express'
import { frontendOrigins } from './config/http.js'
import cors from 'cors'
import { api } from './routes/index.js'
import { handleError } from './middleware/errors.js'
import { moderate } from './services/moderation.service.js'
import { createChatLimit } from './services/chatLimit.js'

export function createApp(origins) {
  const app = express()
  app.locals.moderateChat = moderate
  app.locals.reserveChat = createChatLimit()
  app.disable('x-powered-by')
  if (process.env.TRUST_PROXY_HOPS) {
    const hops = Number(process.env.TRUST_PROXY_HOPS)
    if (!Number.isSafeInteger(hops) || hops < 0) throw new Error('Invalid TRUST_PROXY_HOPS')
    app.set('trust proxy', hops)
  }
  app.use(cors({ origin: frontendOrigins(origins) }))
  app.use(express.json())
  app.use('/api', api)
  app.use((req, res) => res.status(404).json({ error: 'Not found' }))
  app.use(handleError)
  return app
}
