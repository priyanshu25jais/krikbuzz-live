import test from 'node:test'
import assert from 'node:assert/strict'
import { mergeCommentary } from './commentary.js'

test('commentary recovery isolates matches and cannot overwrite a live result with old history', () => {
  const row = { matchId: 'demo', seq: 7, status: 'completed', text: 'No run.' }
  const feed = mergeCommentary(new Map(), [row, row, { ...row, matchId: 'other' }], 'demo')
  const restored = mergeCommentary(feed, [{ ...row, status: 'pending', text: null }], 'demo')
  assert.equal(restored.size, 1)
  assert.equal(restored.get('demo:7').text, row.text)
})
