import { useCallback, useEffect, useRef, useState } from 'react'
import { readCard, saveCard } from './offline'
import { api } from './api'
import { mergeMessages } from './messages'
import { mergeCommentary } from './commentary'

async function fetchJson(path, signal) {
  const response = await fetch(api + '/matches/demo' + path, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(10000)])
  })
  if (!response.ok) throw new Error('Demo unavailable')
  return response.json()
}

function recent(balls) {
  const last = balls.at(-1)?.inningsNumber ?? 1
  return balls.filter(ball => ball.inningsNumber >= last - 1)
}

export function useDemo() {
  const [match, setMatch] = useState(null)
  const [balls, setBalls] = useState([])
  const [status, setStatus] = useState('OFFLINE')
  const [messages, setMessages] = useState([])
  const [commentary, setCommentary] = useState(() => new Map())
  const [summary, setSummary] = useState(null)
  const [savedAt, setSavedAt] = useState(null)
  const unresolved = useRef(false)
  useEffect(() => {
    unresolved.current = balls.slice(-12).some(b => commentary.get('demo:' + b.seq)?.status !== 'completed')
  }, [balls, commentary])
  const addMessages = useCallback(rows => {
    setMessages(previous => mergeMessages(previous, rows))
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    let socket, timer, initialized = false, cursor = 0, attempts = 0
    let refreshing = false, connecting = false
    let history = []
    let details
    function updateCard() {
      setBalls(history)
      setSavedAt(new Date().toISOString())
      try { saveCard(details, history) } catch { /* Live scoring works without storage. */ }
    }
    async function recoverCommentary() {
      if (!initialized || refreshing) return
      refreshing = true
      try {
        const since = Math.max(0, cursor - 24)
        const page = await fetchJson('/commentary?since=' + since + '&limit=50', controller.signal)
        if (!controller.signal.aborted) setCommentary(old => mergeCommentary(old, page.commentary, 'demo'))
      } catch {
        // The next refresh can restore commentary independently of ball replay.
      } finally {
        refreshing = false
      }
    }
    function retry() {
      if (controller.signal.aborted) return
      setStatus(attempts >= 3 || !navigator.onLine ? 'OFFLINE' : 'RECONNECTING')
      timer = setTimeout(connect, Math.min(1000 * 2 ** attempts++, 15000))
    }
    async function connect() {
      if (connecting || controller.signal.aborted || socket?.readyState === WebSocket.OPEN) return
      connecting = true
      clearTimeout(timer)
      try {
        if (!initialized) {
          const snapshot = await fetchJson('?scope=cycle', controller.signal)
          if (controller.signal.aborted) return
          history = recent(snapshot.balls)
          details = snapshot
          setMatch(details)
          updateCard()
          cursor = history.at(-1)?.seq ?? 0
          initialized = true
        }
        const url = new URL('/ws?matchId=demo&since=' + cursor, new URL(api, location.href))
        url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
        socket = new WebSocket(url)
        socket.onopen = () => {
          connecting = false
          void recoverCommentary()
          attempts = 0
          setStatus('LIVE')
        }
        socket.onclose = () => { connecting = false; retry() }
        socket.onmessage = event => {
          const frame = JSON.parse(event.data)
          const { type, seq, ball, message, matchId } = frame
          if (type === 'summary' && matchId === 'demo') {
            setSummary(old => old?.inningsNumber > frame.summary.inningsNumber ? old : frame.summary)
            return
          }
          if (type === 'commentary') {
            setCommentary(old => mergeCommentary(old, [{ ...frame, status: 'completed' }], 'demo'))
            return
          }
          if (type === 'chat' && matchId === 'demo') return addMessages([message])
          if (type !== 'ball' || seq <= cursor) return
          if (seq !== cursor + 1 || ball.seq !== seq) return socket.close()
          cursor = seq
          history = recent([...history, ball])
          updateCard()
        }
      } catch {
        connecting = false
        if (!initialized && !controller.signal.aborted) {
          const card = readCard()
          if (card) {
            setMatch(card.match)
            setBalls(card.balls)
            setSavedAt(card.savedAt)
          }
        }
        retry()
      }
    }
    connect()
    const offline = () => { setStatus('OFFLINE'); socket?.close() }
    window.addEventListener('online', connect)
    window.addEventListener('offline', offline)
    const recovery = setInterval(() => {
      if (unresolved.current && socket?.readyState === WebSocket.OPEN) void recoverCommentary()
    }, 8000)
    return () => {
      clearInterval(recovery)
      window.removeEventListener('online', connect)
      window.removeEventListener('offline', offline)
      controller.abort()
      clearTimeout(timer)
      socket?.close()
    }
  }, [addMessages])
  return { status, match, balls, messages, addMessages, commentary, summary, savedAt }
}
