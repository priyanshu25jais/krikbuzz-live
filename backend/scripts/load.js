import { WebSocket } from 'ws'

const base = new URL(process.env.LOAD_URL || 'http://127.0.0.1:5050')
const response = await fetch(new URL('/api/matches/demo/balls', base), { signal: AbortSignal.timeout(10000) })
if (!response.ok) throw new Error('Cannot read initial sequence')
const since = (await response.json()).balls.at(-1)?.seq ?? 0
const url = new URL('/ws?matchId=demo&since=' + since, base)
url.protocol = base.protocol === 'https:' ? 'wss:' : 'ws:'
const clients = []
const target = Number(process.env.LOAD_DELIVERIES || 30)
if (!Number.isSafeInteger(target) || target < 1 || target > 1000) throw new Error('Invalid LOAD_DELIVERIES')
let chatFrames = 0, commentaryFrames = 0
const latencies = []
let connected = 0, duplicates = 0, violations = 0, errors = 0, disconnects = 0
let complete = false
const deadline = setTimeout(finish, 15000 + 3000 * target)
function finish() {
  if (complete) return
  complete = true
  clearTimeout(deadline)
  const counts = clients.map(c => c.seen.size)
  const end = since + target
  let missing = 0
  for (const c of clients) {
    for (let seq = since + 1; seq <= end; seq++) if (!c.seen.has(seq)) missing++
  }
  latencies.sort((a,b) => a - b)
  const max = latencies.at(-1)
  process.send?.({ chatFrames, commentaryFrames })
  console.log(JSON.stringify({ connected, since, end, counts, missing, duplicates, violations, chatFrames, commentaryFrames,
    errors, disconnects, latencyMs: { min: latencies[0], median: latencies[Math.floor(latencies.length / 2)],
      p95: latencies[Math.ceil(latencies.length * .95) - 1], max } }))
  if (connected !== 50 || missing || duplicates || violations || errors || disconnects || !(max < 1000)) process.exitCode = 1
  for (const c of clients) c.ws.terminate()
}

for (let i = 0; i < 50; i++) {
  const ws = new WebSocket(url)
  const client = { ws, seen: new Set(), last: since }
  clients.push(client)
  ws.on('open', () => {
    connected++
    if (connected === 50) process.send?.('ready')
  })
  ws.on('error', () => { if (!complete) errors++ })
  ws.on('close', () => { if (!complete) disconnects++ })
  ws.on('message', data => {
    if (complete) return
    const { type, seq, matchId, ball } = JSON.parse(data)
    if (type === 'chat') { chatFrames++; return }
    if (type === 'commentary') { commentaryFrames++; return }
    if (!ball || !Number.isSafeInteger(seq)) { errors++; return }
    if (seq > since + target) return
    const latency = Date.now() - Date.parse(ball.timestamp)
    if (type !== 'ball' || matchId !== 'demo' || seq !== ball.seq || !Number.isFinite(latency)) errors++
    if (client.seen.has(seq)) duplicates++
    if (seq !== client.last + 1) violations++
    client.seen.add(seq)
    client.last = seq
    latencies.push(latency)
    if (clients.every(c => c.last >= since + target)) finish()
  })
}
