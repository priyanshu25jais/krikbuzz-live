// Only launched by the browser test, in a separate process without dotenv.
import assert from 'node:assert/strict'
import { connectDatabase, disconnectDatabase } from '../backend/src/config/database.js'
import { seedAdmin } from '../backend/src/services/admin.js'

assert.match(process.env.MONGODB_URI, /^mongodb:\/\/127\.0\.0\.1:\d+\/browser_qa\?/)
assert.equal(process.env.GEMINI_API_KEY, 'isolated-fixture')
await connectDatabase()
await seedAdmin()
await disconnectDatabase()

// Keep the real REST client, schemas, scoring, storage and socket hub in the loop.
globalThis.fetch = async (url, options) => {
  assert.equal(new URL(url).hostname, 'generativelanguage.googleapis.com')
  const { contents, generationConfig } = JSON.parse(options.body)
  const properties = generationConfig.responseJsonSchema.properties
  const data = properties.decision
    ? { decision: contents[0].parts[0].text === 'reject fixture' ? 'reject' : 'accept' }
    : Object.fromEntries(Object.entries(properties).map(([key, field]) => [key, field.enum[0]]))
  return Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(data) }] } }] })
}
await import('../backend/src/server.js')
