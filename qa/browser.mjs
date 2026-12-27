import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { fork } from 'node:child_process'
import { createServer } from 'node:net'
import { setTimeout as delay } from 'node:timers/promises'
import { resolve } from 'node:path'
import { build, preview } from 'vite'
import { chromium } from 'playwright'
import { checkVoice, checkPwa } from './bonus.mjs'
import { MongoMemoryReplSet } from 'mongodb-memory-server-core'

async function port() {
  const s = createServer().listen(0, '127.0.0.1')
  await once(s, 'listening')
  const value = s.address().port
  await new Promise(done => s.close(done))
  return value
}
const backendPort = await port()
const frontendPort = await port()
const origin = 'http://127.0.0.1:' + frontendPort
const backend = 'http://127.0.0.1:' + backendPort
const api = backend + '/api'
const demo = api + '/matches/demo'
const password = randomBytes(24).toString('hex')
const admin = { email: 'qa-admin@example.org', password: randomBytes(24).toString('hex') }
const email = 'qa-fan@example.org'
let db, server, web, browser, desktop, load
const errors = []
const button = (page, name) => page.getByRole('button', { name, exact: true })
async function open(page, name) {
  await button(page, name).click()
  await page.getByRole('heading', { name, exact: true, level: 1 }).waitFor()
}
async function post(url, body, token) {
  return fetch(url, { method: 'POST', headers: {
    'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token })
  }, body: JSON.stringify(body) })
}
async function startPage(config) {
  const page = config.isMobile ? await browser.newPage(config) : await desktop.newPage()
  await page.addInitScript(() => {
    window.WebSocket = class extends WebSocket {
      constructor(...args) {
        super(...args)
        window.qaSocket = this
      }
    }
  })
  page.setDefaultTimeout(12000)
  page.on('pageerror', err => errors.push(err.message))
  page.on('console', event => { if (event.type() === 'error') errors.push(event.text()) })
  await page.goto(origin)
  await page.locator('header').getByText('LIVE', { exact: true }).waitFor()
  return page
}
async function checkMobile(page) {
  const audit = await page.evaluate(() => ({
    width: document.documentElement.scrollWidth, screen: window.innerWidth,
    unnamed: [...document.querySelectorAll('button,input,textarea')].filter(el =>
      !el.labels?.length && !el.textContent.trim() && !el.getAttribute('aria-label')).length
  }))
  assert.ok(audit.width <= audit.screen, JSON.stringify(audit))
  assert.equal(audit.unnamed, 0)
}
try {
  process.env.VITE_API_URL = api
  const vite = { root: resolve('frontend'), logLevel: 'error', mode: 'production',
    build: { outDir: resolve('node_modules/.cache/krikbuzz-qa'), emptyOutDir: false } }
  await build(vite)
  web = await preview({ ...vite, preview: { host: '127.0.0.1', port: frontendPort, strictPort: true } })
  db = await MongoMemoryReplSet.create({ replSet: { count: 1 }, binary: {
    version: '7.0.24', downloadDir: resolve('node_modules/.cache/mongodb-binaries')
  } })
  server = fork(resolve('qa/isolated-server.mjs'), [], { env: {
    ...process.env, NODE_ENV: 'production', PORT: String(backendPort), HOST: '127.0.0.1',
    MONGODB_URI: db.getUri('browser_qa'), JWT_SECRET: randomBytes(48).toString('hex'),
    ADMIN_EMAIL: admin.email, ADMIN_PASSWORD: admin.password, FRONTEND_ORIGINS: origin,
    GEMINI_API_KEY: 'isolated-fixture', GEMINI_MODEL: 'fixture',
    SIMULATOR_ENABLED: 'true', SIMULATOR_INTERVAL_MS: '2500'
  } })
  for (let i = 0; i < 150; i++) {
    if (server.exitCode !== null) throw new Error('QA backend exited')
    if (await fetch(api + '/health').then(r => r.ok).catch(() => false)) break
    await delay(200)
  }
  assert.equal(await (await fetch(api + '/health')).text(), '{"status":"ok"}')
  const login = await post(api + '/auth/login', admin)
  assert.equal(login.status, 200)
  const adminToken = (await login.json()).token
  assert.equal((await post(demo + '/predictions', {}, adminToken)).status, 403)
  assert.equal((await post(demo + '/simulate', {}, adminToken)).status, 201)

  browser = await chromium.launch({ channel: process.env.QA_BROWSER || 'chrome', headless: true })
  desktop = await chromium.launchPersistentContext('', {
    channel: process.env.QA_BROWSER || 'chrome', headless: true, viewport: { width: 1366, height: 800 }
  })
  console.log('Browser', browser.version())
  const page = await startPage({ viewport: { width: 1366, height: 800 } })
  await page.getByText(/^Innings 1 · /).first().waitFor()
  const initial = await page.locator('.hero strong').innerText()
  const first = await page.locator('.hero span').last().innerText()
  await page.waitForFunction(({ initial, first }) =>
    document.querySelector('.hero strong').innerText !== initial ||
    !document.querySelector('.hero').innerText.includes(first), { initial, first })
  const details = await (await fetch(demo)).json()
  const score = details.scoreboard.at(-1)
  await page.locator('.hero').getByText(score.runs + '/' + score.wickets, { exact: true }).waitFor()
  console.log('PASS live scoreboard, automatic generation, persisted commentary')
  await page.keyboard.press('Tab')
  assert.equal(await page.evaluate(() => document.activeElement.textContent.trim()), 'Overview')
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await page.getByText('No predictions yet.', { exact: false }).waitFor()
  await button(page, 'New here? Create a fan account').click()
  await page.getByLabel('Name', { exact: true }).fill('QA Fan')
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password').fill(password)
  await button(page, 'Create account').click()
  await button(page, 'Sign out').click()
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password').fill(password)
  const loggedIn = page.waitForResponse(r => r.url() === api + '/auth/login' && r.request().method() === 'POST')
  await button(page, 'Sign in').click()
  const token = (await (await loggedIn).json()).token
  assert.equal((await post(demo + '/simulate', {}, token)).status, 403)
  await page.getByText('Signed in as QA Fan').waitFor()
  console.log('PASS keyboard navigation, signup, sign-out, login, fan/admin authorization')
  const mobile = await startPage({ viewport: { width: 360, height: 800 }, isMobile: true, hasTouch: true })
  for (const name of ['Overview', 'Predictions', 'Leaderboard', 'Ask the Match', 'Chat']) {
    await open(mobile, name)
    await checkMobile(mobile)
  }
  await mobile.getByText('No messages yet.', { exact: false }).waitFor()
  console.log('PASS mobile tabs, control labels, empty chat')
  load = fork(resolve('backend/scripts/load.js'), [], { env: { ...process.env, LOAD_URL: backend, LOAD_DELIVERIES: '30' } })
  let traffic
  load.on('message', data => { if (typeof data === 'object') traffic = data })
  const loadResult = once(load, 'exit')
  const [ready] = await once(load, 'message', { signal: AbortSignal.timeout(15000) })
  assert.equal(ready, 'ready')
  // Wait for a fresh over so the target cannot close while the form is being filled.
  const live = await (await fetch(demo)).json()
  if (live.scoreboard.at(-1).legalBalls % 6 >= 5) await delay(4500)
  await button(page, '6-10').click()
  const submission = page.waitForResponse(r => r.url() === demo + '/predictions' && r.request().method() === 'POST')
  await button(page, 'Submit prediction').click()
  const prediction = await submission
  assert.equal(prediction.status(), 201)
  const pick = await prediction.json()
  assert.deepEqual(prediction.request().postDataJSON(), {
    innings: pick.inningsNumber, over: pick.overNumber, bucket: pick.bucket
  })
  await page.getByText(/Saved 6-10/).waitFor()
  await open(page, 'Chat')
  await page.getByLabel('Message as QA Fan').fill('Great bowling today!')
  await button(page, 'Send').click()
  await page.getByText('Message sent').waitFor()
  await mobile.getByText('Great bowling today!').waitFor()
  await mobile.reload()
  await open(mobile, 'Chat')
  await mobile.getByText('Great bowling today!').waitFor()
  await checkMobile(mobile)
  assert.equal(await page.getByText('Great bowling today!').count(), 1)
  await open(page, 'Ask the Match')
  await button(page, 'How many wickets have fallen?').click()
  await button(page, 'Ask').click()
  await page.locator('main [role=status]').getByText(/^\d+ wickets? (have|has) fallen/).waitFor()
  await page.getByLabel('Your question').fill('What is the weather?')
  await button(page, 'Ask').click()
  await page.getByText('The available match data cannot answer that question.').waitFor()
  console.log('PASS session sharing, persisted and realtime chat, grounded answers and refusal')
  await open(page, 'Predictions')
  await page.getByText('locked', { exact: true }).waitFor({ timeout: 25000 })
  assert.equal((await post(demo + '/predictions', pick, token)).status, 409)
  await page.getByText(/runs · \+/).waitFor({ timeout: 30000 })
  const result = (await (await fetch(demo + '/leaderboard')).json()).leaderboard[0]
  assert.equal(result.predictionsCount, 1)
  await open(page, 'Leaderboard')
  const row = page.getByRole('row').filter({ hasText: 'QA Fan' })
  await row.waitFor()
  assert.equal(await row.getByRole('cell').last().innerText(), String(result.totalPoints))
  console.log('PASS prediction locking, scoring, leaderboard')
  await open(mobile, 'Leaderboard')
  await mobile.getByText('QA Fan').waitFor()
  await checkMobile(mobile)
  await open(page, 'Overview')
  const before = Number((await page.getByText(/^#\d+$/).first().innerText()).slice(1))
  await page.evaluate(() => window.qaSocket.close())
  await page.getByText('RECONNECTING').waitFor()
  const missed = await post(demo + '/simulate', {}, adminToken)
  assert.equal(missed.status, 201)
  const seq = (await missed.json()).ball.seq
  assert.ok(seq > before)
  await page.getByText('#' + seq, { exact: true }).waitFor()
  const resumed = new URL(await page.evaluate(() => window.qaSocket.url))
  assert.equal(Number(resumed.searchParams.get('since')), before)
  for (let i = before; i <= seq; i++) assert.equal(await page.getByText('#' + i, { exact: true }).count(), 1)
  console.log('PASS browser reconnect and exclusive replay through', seq)
  const commentary = (await (await fetch(demo + '/commentary')).json()).commentary.filter(r => r.status === 'completed').at(-1)
  await page.getByText(commentary.text, { exact: true }).first().waitFor()
  assert.deepEqual(errors, [])
  console.log('PASS normal browser console clean and commentary recovery')
  // Deliberately exercise error states after checking for normal console failures.
  await open(page, 'Chat')
  await page.getByLabel('Message as QA Fan').fill('reject fixture')
  await button(page, 'Send').click()
  await page.getByRole('alert').filter({ hasText: 'Message rejected' }).waitFor()
  assert.equal((await (await fetch(demo + '/chat')).json()).messages.length, 1)
  await page.route('**/matches/demo/leaderboard', async route => {
    await delay(800)
    await route.fulfill({ status: 503, json: { error: 'Temporarily unavailable' } })
  }, { times: 1 })
  await open(page, 'Leaderboard')
  await page.getByText('Loading standings…').waitFor()
  await button(page, 'Standings unavailable. Retry').click()
  await row.waitFor()
  console.log('PASS moderation rejection, leaderboard loading, failure and retry')
  await open(page, 'Ask the Match')
  await checkVoice(page, demo)
  await open(page, 'Overview')
  await checkPwa(page, token, demo)
  const [code] = await loadResult
  assert.equal(code, 0)
  assert.equal(traffic.chatFrames, 50)
  assert.ok(traffic.commentaryFrames >= 50)
  // Finish the first innings in the disposable replica using the real admin endpoint.
  for (let i = 0; i < 180; i++) {
    const step = await post(demo + '/simulate', {}, adminToken)
    if (step.status === 409) { await delay(100); continue }
    assert.equal(step.status, 201)
    if ((await step.json()).ball.inningsNumber > 1) break
  }
  const lines = page.locator('section').filter({ hasText: 'Match Highlights' }).locator('li')
  await lines.first().waitFor({ timeout: 35000 })
  assert.equal(await lines.count(), 3)
  await page.reload()
  await lines.first().waitFor()
  assert.deepEqual(await lines.allTextContents(), (await (await fetch(demo + '/summary?innings=1')).json()).summary.highlights)
  console.log('PASS end of innings, three highlights, reload recovery')
} finally {
  if (load && load.exitCode === null) load.kill()
  await desktop?.close()
  await browser?.close()
  if (server && server.exitCode === null) {
    const exited = once(server, 'exit')
    server.kill()
    await exited
  }
  await web?.close()
  await db?.stop()
}
