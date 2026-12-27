import { test, before, after, mock } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import jwt from 'jsonwebtoken'
import bcrypt from 'bcryptjs'
import { createApp } from '../src/app.js'
import { User } from '../src/models/User.js'
import { seedAdmin } from '../src/services/admin.js'

const records = new Map()
const fan = { name: 'Test Fan', email: 'fan@example.com', password: 'StrongPassword123' }
const admin = { email: 'admin@example.com', password: randomBytes(24).toString('hex') }
let server, url

before(async () => {
  process.env.JWT_SECRET = randomBytes(32).toString('hex')
  process.env.JWT_EXPIRES_IN = '30m'
  process.env.ADMIN_EMAIL = admin.email
  process.env.ADMIN_PASSWORD = admin.password
  // No database connection. Keep the real schema, hooks and query casting.
  mock.method(User.collection, 'insertOne', async doc => {
    if (records.has(doc.email)) throw Object.assign(new Error('duplicate'), { code: 11000 })
    records.set(doc.email, { ...doc })
    return { acknowledged: true, insertedId: doc._id }
  })
  mock.method(User.collection, 'findOne', async (filter, options) => {
    const doc = filter.email ? records.get(filter.email)
      : [...records.values()].find(row => row._id.equals(filter._id))
    if (!doc) return null
    const copy = { ...doc }
    if (options.projection?.password === 0) delete copy.password
    return copy
  })
  await User.create(fan)
  const app = createApp()
  app.locals.simulator = { step: async () => ({ seq: 1, matchId: 'demo' }) }
  server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  url = 'http://127.0.0.1:' + server.address().port + '/api/auth/'
})

after(() => {
  server?.close()
  mock.restoreAll()
})

async function request(path, status, body, token) {
  const response = await fetch(url + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) },
    body: body ? JSON.stringify(body) : undefined
  })
  const data = await response.json()
  assert.equal(response.status, status)
  if (status >= 400) assert.deepEqual(Object.keys(data), ['error'])
  return data
}

test('signup normalizes fields and returns a signed session', async () => {
  const result = await request('signup', 201, { ...fan, name: ' New ', email: ' NEW@example.com ' })
  const id = String(records.get('new@example.com')._id)
  assert.deepEqual(result.user, { id, name: 'New', email: 'new@example.com', role: 'fan' })
  const claims = jwt.verify(result.token, process.env.JWT_SECRET)
  assert.equal(claims.id, id)
  assert.equal(claims.role, 'fan')
  assert.equal(claims.exp - claims.iat, 1800)
})

test('duplicate email returns 409 regardless of case', async () => {
  await request('signup', 409, { ...fan, email: fan.email.toUpperCase() })
})

test('stored password is a bcrypt hash and excluded from serialization', async () => {
  const stored = records.get(fan.email)
  assert.notEqual(stored.password, fan.password)
  assert.ok(await bcrypt.compare(fan.password, stored.password))
  assert.equal(User.hydrate(stored).toJSON().password, undefined)
})

test('login normalizes email and returns only public fields', async () => {
  const result = await request('login', 200, { ...fan, email: ' FAN@example.com ' })
  assert.deepEqual(Object.keys(result).sort(), ['token', 'user'])
  assert.deepEqual(result.user, {
    id: String(records.get(fan.email)._id), email: fan.email, name: fan.name, role: 'fan'
  })
})

test('wrong password and unknown account give the same 401', async () => {
  const wrong = await request('login', 401, { ...fan, password: 'wrong-password' })
  assert.deepEqual(await request('login', 401, { ...fan, email: 'unknown@example.com' }), wrong)
})

test('missing token returns 401', () => request('me', 401))
test('invalid token returns 401', () => request('me', 401, null, 'invalid'))

test('expired, incorrectly signed and stale role tokens return 401', async () => {
  const payload = { id: String(records.get(fan.email)._id), role: 'fan' }
  const secret = process.env.JWT_SECRET
  for (const token of [
    jwt.sign(payload, secret, { expiresIn: -1 }),
    jwt.sign(payload, randomBytes(32), { expiresIn: 60 }),
    jwt.sign({ ...payload, role: 'admin' }, secret, { expiresIn: 60 })
  ]) await request('me', 401, null, token)
})

test('fan receives 403 on admin route', async () => {
  const { token } = await request('login', 200, fan)
  await request('admin', 403, null, token)
})

test('manual simulation requires an admin JWT', async () => {
  await seedAdmin()
  const endpoint = url.replace('/auth/', '/matches/demo/simulate')
  const trigger = token => fetch(endpoint, {
    method: 'POST', headers: token ? { Authorization: 'Bearer ' + token } : {}
  })
  assert.equal((await trigger()).status, 401)
  assert.equal((await trigger((await request('login', 200, fan)).token)).status, 403)
  const result = await trigger((await request('login', 200, admin)).token)
  assert.equal(result.status, 201)
  assert.equal((await result.json()).ball.seq, 1)
  records.delete(admin.email)
})

test('admin seed is repeatable and admin route allows seeded account', async () => {
  assert.equal(await seedAdmin(), true)
  assert.equal(await seedAdmin(), false)
  const { token, user } = await request('login', 200, admin)
  assert.equal(user.role, 'admin')
  assert.deepEqual(await request('admin', 200, null, token), user)
})

test('seed cannot promote an existing fan', async () => {
  process.env.ADMIN_EMAIL = fan.email
  try {
    assert.equal(await seedAdmin(), false)
    assert.equal(records.get(fan.email).role, 'fan')
  } finally {
    process.env.ADMIN_EMAIL = admin.email
  }
})

test('signup ignores supplied admin role', async () => {
  const { user } = await request('signup', 201, { ...fan, email: 'other@example.com', role: 'admin' })
  assert.equal(user.role, 'fan')
  assert.equal(records.get(user.email).role, 'fan')
})

test('me returns the authenticated public profile', async () => {
  const { token, user } = await request('login', 200, fan)
  assert.deepEqual(await request('me', 200, null, token), user)
})

test('signup rejects malformed input and bcrypt truncation', async () => {
  for (const fields of [{ name: ' ' }, { email: 'bad' }, { email: { $ne: '' } },
    { password: 'short' }, { password: 'é'.repeat(37) }]) {
    await request('signup', 400, { ...fan, ...fields })
  }
})

test('signup and login eventually return 429 for repeated attempts', async () => {
  for (const path of ['signup', 'login']) {
    let response
    for (let i = 0; i < 21; i++) {
      response = await fetch(url + path, { method: 'POST' })
      if (response.status === 429) break
    }
    assert.equal(response.status, 429)
    assert.ok(response.headers.has('Retry-After'))
  }
})
