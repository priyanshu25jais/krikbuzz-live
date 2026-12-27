import test from 'node:test'
import assert from 'node:assert/strict'
import { mergeMessages } from './messages.js'

test('history merges with socket and POST echoes by ID, breaking timestamp ties by ID', () => {
  const first = { id: 'a', createdAt: '2026-01-01T01:00:00.000Z' }
  const second = { ...first, id: 'b' }
  const latest = { ...first, id: 'c', createdAt: '2026-01-01T01:00:01.000Z' }
  assert.deepEqual(mergeMessages([latest, second], [second, first, latest]), [first, second, latest])
})
