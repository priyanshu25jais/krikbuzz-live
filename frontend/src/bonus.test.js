import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mergeCommentary } from './commentary.js'
import { readCard, saveCard } from './offline.js'
import { localRecognition, voiceError } from './voice.js'

test('standalone manifest points to correctly sized PNG assets', () => {
  const read = name => readFileSync(new URL('../public/' + name, import.meta.url))
  const manifest = JSON.parse(read('manifest.webmanifest'))
  assert.equal(manifest.name, 'Krikbuzz Live')
  assert.equal(manifest.display, 'standalone')
  assert.equal(manifest.start_url, '/')
  assert.match(manifest.theme_color, /^#[0-9a-f]{6}$/)
  assert.deepEqual(manifest.icons.map(i => i.sizes), ['192x192', '512x512'])
  for (const i of manifest.icons) {
    const png = read(i.src.slice(1))
    assert.equal(png.readUInt32BE(16) + 'x' + png.readUInt32BE(20), i.sizes)
  }
})

test('offline snapshot only includes scorecard fields', () => {
  let data
  const storage = { setItem(_, value) { data = value }, getItem() { return data } }
  const secret = 'must-never-be-cached'
  saveCard({ token: secret, messages: [secret], teamA: 'A' },
    [{ seq: 23, user: secret, extras: { type: 'none', token: secret } }], storage)
  assert.ok(!data.includes(secret))
  assert.equal(readCard(storage).balls[0].seq, 23)
  data = '{'
  assert.equal(readCard(storage), null)
})

test('commentary merges preserve identity on unchanged recovery', () => {
  const row = { matchId: 'demo', seq: 1, status: 'pending' }
  const old = mergeCommentary(new Map(), [row], 'demo')
  assert.equal(mergeCommentary(old, [{ ...row }], 'demo'), old)
  assert.notEqual(mergeCommentary(old, [{ ...row, status: 'completed' }], 'demo'), old)
})

test('speech requires on-device support and installed local language', async () => {
  assert.equal(await localRecognition({}), null)
  assert.equal(await localRecognition({ SpeechRecognition: class {} }), null)
  class Recognition {
    processLocally = false
    static async available(options) {
      assert.equal(options.processLocally, true)
      return 'downloadable'
    }
  }
  assert.equal(await localRecognition({ SpeechRecognition: Recognition }), null)
  Recognition.available = async () => 'available'
  assert.ok((await localRecognition({ webkitSpeechRecognition: Recognition })).processLocally)
  assert.match(voiceError('not-allowed'), /permission denied/)
})
