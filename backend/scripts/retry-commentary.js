import { connectDatabase, disconnectDatabase } from '../src/config/database.js'
import { Commentary } from '../src/models/Commentary.js'

const [matchId, value] = process.argv.slice(2)
const seq = Number(value)
if (!process.env.GEMINI_API_KEY?.trim() || !matchId || !Number.isSafeInteger(seq) || seq < 1) {
  console.error('Set GEMINI_API_KEY and provide a match ID and positive sequence.')
  process.exitCode = 1
} else {
  try {
    await connectDatabase()
    const result = await Commentary.updateOne({ matchId, seq, status: 'failed' },
      { $set: { status: 'pending', attempts: 0, availableAt: new Date() } })
    console.log(result.modifiedCount ? 'Queued for retry by the backend.' : 'No matching failed record.')
  } catch {
    console.error('Could not schedule commentary retry.')
    process.exitCode = 1
  } finally {
    await disconnectDatabase()
  }
}
