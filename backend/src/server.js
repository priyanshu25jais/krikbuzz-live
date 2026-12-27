import { createServer } from 'node:http'
import { listenAddress } from './config/http.js'
import { once } from 'node:events'
import { createApp } from './app.js'
import { tokenConfig } from './services/tokens.js'
import { User } from './models/User.js'
import { Match } from './models/Match.js'
import { Ball } from './models/Ball.js'
import { Prediction } from './models/Prediction.js'
import { Chat } from './models/Chat.js'
import { Commentary } from './models/Commentary.js'
import { InningsSummary } from './models/InningsSummary.js'
import { createSummaryWorker } from './services/inningsSummary.service.js'
import { createCommentaryWorker } from './services/commentary.service.js'
import { initializeDemo } from './services/matches.js'
import { connectDatabase, disconnectDatabase } from './config/database.js'

import { attachHub } from './services/hub.js'
import { createSimulator, simulatorConfig } from './services/simulator.service.js'

const app = createApp()
const server = createServer(app)
const hub = attachHub(server)
app.on('chat', hub.broadcastChat)
const commentary = createCommentaryWorker(hub.broadcastCommentary)
const summaries = createSummaryWorker(hub.broadcastSummary)
const config = simulatorConfig()
const simulator = createSimulator(ball => {
  hub.broadcast(ball)
  commentary.wake()
}, undefined, config.interval, config.enabled)
app.locals.simulator = simulator
const { port, host } = listenAddress()
let stopping = false

async function shutdown() {
  if (stopping) return
  stopping = true
  setTimeout(() => process.exit(1), 10000).unref()
  try {
    hub.close()
    const drained = server.listening ? new Promise(resolve => server.close(resolve)) : Promise.resolve()
    await Promise.all([drained, simulator.stop(), commentary.stop(), summaries.stop()])
    await disconnectDatabase()
  } catch {
    console.error('Shutdown failed')
    process.exitCode = 1
  }
}

try {
  tokenConfig()
  await connectDatabase()
  await Promise.all([User.init(), Match.init(), Ball.init(), Prediction.init(), Chat.init(), Commentary.init(), InningsSummary.init()])
    .catch(() => { throw new Error('Could not initialize database indexes') })
  await initializeDemo().catch(() => { throw new Error('Could not initialize demo match') })
  console.log(`MongoDB connected. Starting API on ${host}:${port}`)
  server.listen(port, host)
  await once(server, 'listening')
  if (!process.env.GEMINI_API_KEY?.trim()) console.warn('Gemini unavailable. Chat posting and AI commentary disabled. Ask uses stored facts.')
  commentary.start()
  simulator.start()
  summaries.start()
  console.log(`API listening on ${host}:${server.address().port}`)
  process.on('SIGTERM', shutdown)
  process.on('SIGINT', shutdown)
} catch (error) {
  if (error.code === 'EACCES') {
    console.error(`Startup failed (EACCES): permission denied for ${host}:${port}. Check HOST and Windows port reservations or set PORT to another available port.`)
  } else if (error.code === 'EADDRINUSE') {
    console.error(`Startup failed (EADDRINUSE): ${host}:${port} is already in use. Stop the conflicting server or change PORT.`)
  } else {
    console.error('Startup failed:', error.message)
  }
  process.exitCode = 1
  await shutdown()
}
