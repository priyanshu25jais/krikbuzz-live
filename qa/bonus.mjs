import assert from 'node:assert/strict'

export async function checkVoice(page, demo) {
  const mic = page.getByRole('button', { name: 'Ask by voice' })
  await page.evaluate(() => {
    window.SpeechRecognition = undefined
    window.webkitSpeechRecognition = undefined
  })
  await mic.click()
  await page.getByText(/On-device recognition unavailable/).waitFor()
  await page.evaluate(() => {
    window.SpeechRecognition = class {
      processLocally = false
      start() {
        if (!this.processLocally) throw Error('network speech prohibited')
        window.mic = this
      }
      abort() {}
    }
    window.speechSynthesis.speak = line => { window.spoken = line.text }
    window.speechSynthesis.cancel = () => { window.cancelled = true }
  })
  await mic.click()
  await page.getByText('Listening…', { exact: true }).waitFor()
  await page.evaluate(() => window.mic.onerror({ error: 'not-allowed' }))
  await page.getByText(/Microphone permission denied/).waitFor()
  await mic.click()
  const request = page.waitForResponse(r => r.url() === demo + '/ask')
  await page.evaluate(() => window.mic.onresult({ results: [[{ transcript: 'Who is the top scorer?' }]] }))
  const response = await request
  assert.equal(response.status(), 200)
  assert.deepEqual(response.request().postDataJSON(), { question: 'Who is the top scorer?' })
  await page.getByText('Speaking…', { exact: true }).waitFor()
  assert.equal(await page.evaluate(() => window.spoken), (await response.json()).answer)
  await page.getByRole('button', { name: 'Stop speaking' }).click()
  assert.ok(await page.evaluate(() => window.cancelled))
  console.log('PASS simulated local voice, denied permission, unsupported fallback, spoken API answer and stop')
}

export async function checkPwa(page, token, demo) {
  await page.waitForFunction(() => navigator.serviceWorker.controller)
  const cdp = await page.context().newCDPSession(page)
  const result = await cdp.send('Page.getInstallabilityErrors')
  assert.deepEqual(result.installabilityErrors, [])
  await cdp.detach()
  await page.evaluate(() => {
    const event = new Event('beforeinstallprompt', { cancelable: true })
    event.prompt = () => { window.offered = true }
    window.dispatchEvent(event)
  })
  await page.getByRole('button', { name: 'Install app' }).click()
  assert.ok(await page.evaluate(() => window.offered))
  const card = await page.evaluate(async token => {
    const names = await caches.keys()
    if (!names.some(n => n.startsWith('krikbuzz-shell-'))) throw Error('Missing cache')
    for (const name of names) {
      for (const req of await (await caches.open(name)).keys()) {
        if (req.method !== 'GET' || req.headers.has('authorization') || req.url.includes('/api/')) throw Error('Private cache entry')
      }
    }
    if (JSON.stringify(localStorage).includes(token) || JSON.stringify(localStorage).includes('QA Fan')) throw Error('Private scorecard')
    return JSON.parse(localStorage.getItem('krikbuzz:demo:score:v1'))
  }, token)
  console.log('PASS service worker, installability, simulated install prompt and private cache exclusions')
  const context = page.context()
  try {
    await context.setOffline(true)
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.getByText('OFFLINE', { exact: true }).waitFor()
    await page.getByText(/Offline scorecard · Last updated/).waitFor()
    const last = Number((await page.getByText(/^#\d+$/).first().innerText()).slice(1))
    assert.ok(last >= card.balls.at(-1).seq)
    const rows = card.balls.filter(b => b.inningsNumber === card.balls.at(-1).inningsNumber)
    if (last === rows.at(-1).seq) {
      assert.equal(await page.locator('.hero strong').innerText(),
        rows.reduce((sum,b) => sum + b.totalRuns, 0) + '/' + rows.filter(b => b.isWicket).length)
    }
    await page.waitForTimeout(3200)
    const fresh = page.waitForResponse(r => r.url() === demo + '?scope=cycle' && r.ok())
    await context.setOffline(false)
    await fresh
    await page.getByText('LIVE', { exact: true }).waitFor()
    await page.waitForFunction(n => [...document.querySelectorAll('main span')].some(el =>
      /^#\d+$/.test(el.textContent) && Number(el.textContent.slice(1)) > n), last)
  } finally {
    await context.setOffline(false)
  }
  console.log('PASS offline shell and cached scorecard, online fresh score recovery')
}
