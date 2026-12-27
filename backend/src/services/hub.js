import { WebSocket, WebSocketServer } from 'ws'
import { frontendOrigins } from '../config/http.js'
import { Match } from '../models/Match.js'
import { Ball } from '../models/Ball.js'

const pageSize = 128
const readPage = (matchId, since) => Ball.find({ matchId, seq: { $gt: since } }, '-_id -__v')
  .sort({ seq: 1 }).limit(pageSize).lean()

function frame(ball) {
  const { seq, matchId } = ball
  return { seq, data: JSON.stringify({ type: 'ball', seq, matchId, ball }) }
}

function flush(client, through = Infinity) {
  const { ws, pending } = client
  while (client.cursor < through && pending.has(client.cursor + 1) && ws.readyState === WebSocket.OPEN) {
    if (ws.bufferedAmount > 512 * 1024) return ws.terminate()
    const seq = client.cursor + 1
    ws.send(pending.get(seq), error => { if (error) ws.terminate() })
    pending.delete(seq)
    client.cursor = seq
  }
}

function enqueue(client, event) {
  if (event.seq <= client.cursor) return
  client.pending.set(event.seq, event.data)
  if (client.pending.size > 512) return client.ws.terminate()
  if (!client.replaying) flush(client)
}

export function attachHub(server, {
  exists = matchId => Match.exists({ matchId }),
  read = readPage, heartbeatMs = 30000, recoveryMs = 750, origins = frontendOrigins()
} = {}) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 })
  const rooms = new Map()
  let upgrading = 0
  let stopped = false

  function broadcast(ball) {
    const room = rooms.get(ball.matchId)
    if (!room) return
    const event = frame(ball)
    for (const client of room) {
      try { enqueue(client, event) } catch { client.ws.terminate() }
    }
  }

  function sendToRoom(matchId, event) {
    const room = rooms.get(matchId)
    if (!room) return
    const data = JSON.stringify(event)
    for (const { ws } of room) {
      if (ws.readyState !== WebSocket.OPEN) continue
      try {
        if (ws.bufferedAmount > 512 * 1024) ws.terminate()
        else ws.send(data, error => { if (error) ws.terminate() })
      } catch {
        ws.terminate()
      }
    }
  }

  async function subscribe(ws, matchId, since) {
    const room = rooms.get(matchId) ?? new Set()
    rooms.set(matchId, room)
    const client = { ws, cursor: since, pending: new Map(), replaying: true, alive: true }
    room.add(client)
    ws.on('pong', () => { client.alive = true })
    ws.on('error', () => ws.terminate())
    ws.once('close', () => {
      room.delete(client)
      if (!room.size) rooms.delete(matchId)
    })
    try {
      // Join first. During pagination only persisted pages advance the cursor.
      while (ws.readyState === WebSocket.OPEN) {
        const rows = await read(matchId, client.cursor)
        if (ws.readyState !== WebSocket.OPEN) return
        for (const ball of rows) {
          if (ball.seq <= client.cursor) continue
          if (ball.seq !== client.cursor + 1) throw new Error('Delivery gap')
          enqueue(client, frame(ball))
          flush(client, ball.seq)
        }
        if (rows.length < pageSize) break
      }
      client.replaying = false
      flush(client)
    } catch {
      ws.close(1011, 'Replay unavailable')
    }
  }

  async function upgrade(req, socket, head) {
    socket.on('error', () => socket.destroy())
    const reject = status => socket.end('HTTP/1.1 ' + status + '\r\nConnection: close\r\n\r\n')
    if (req.headers.origin !== undefined && !origins.includes(req.headers.origin)) return reject('403 Forbidden')
    if (stopped || upgrading + wss.clients.size >= 500) return reject('503 Service Unavailable')
    upgrading++
    try {
      const url = new URL(req.url, 'http://localhost')
      const params = url.searchParams
      const id = params.get('matchId')
      const since = params.get('since') ?? '0'
      if (url.pathname !== '/ws' || params.getAll('matchId').length !== 1 ||
          !/^[\w-]{1,80}$/.test(id) || params.getAll('since').length > 1 ||
          !/^\d+$/.test(since) || !Number.isSafeInteger(Number(since))) return reject('400 Bad Request')
      if (!await exists(id)) return reject('404 Not Found')
      if (stopped || socket.destroyed) return socket.destroy()
      wss.handleUpgrade(req, socket, head, ws => subscribe(ws, id, Number(since)))
    } catch {
      reject('503 Service Unavailable')
    } finally {
      upgrading--
    }
  }
  server.on('upgrade', upgrade)

  const heartbeat = setInterval(() => {
    for (const room of rooms.values()) for (const client of room) {
      if (!client.alive) client.ws.terminate()
      else {
        client.alive = false
        client.ws.ping()
      }
    }
  }, heartbeatMs)

  // One catch-up query per active match, including commits missed by the publisher.
  const recovering = new Set()
  async function recover(id, room) {
    if (recovering.has(id)) return
    const cursors = [...room].filter(c => !c.replaying).map(c => c.cursor)
    if (!cursors.length) return
    recovering.add(id)
    try {
      for (const ball of await read(id, Math.min(...cursors))) broadcast(ball)
    } catch {
      console.warn('Delivery recovery will retry')
    } finally {
      recovering.delete(id)
    }
  }
  const recovery = setInterval(() => {
    for (const [id, room] of rooms) void recover(id, room)
  }, recoveryMs)

  return {
    broadcast,
    broadcastSummary(summary) {
      if (summary.status === 'completed') sendToRoom(summary.matchId, { type: 'summary', matchId: summary.matchId, summary })
    },
    broadcastChat(matchId, message) {
      sendToRoom(matchId, { type: 'chat', matchId, message })
    },
    broadcastCommentary({ matchId, seq, text, createdAt, status }) {
      if (status === 'completed') sendToRoom(matchId, { type: 'commentary', matchId, seq, text, createdAt })
    },
    size: id => rooms.get(id)?.size ?? 0,
    close() {
      stopped = true
      clearInterval(heartbeat)
      clearInterval(recovery)
      server.off('upgrade', upgrade)
      for (const ws of wss.clients) ws.terminate()
      wss.close()
    }
  }
}
