import { useEffect, useRef, useState } from 'react'
import { MessagesSquare, Send } from 'lucide-react'
import { Account } from './Account'
import { request } from './api'

const path = '/matches/demo/chat'
const time = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })

function Composer({ session, setSession, addMessages }) {
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const [notice, setNotice] = useState(null)
  async function send(event) {
    event.preventDefault()
    if (!text.trim() || sending) return
    setSending(true)
    setNotice(null)
    try {
      const message = await request(path, { token: session.token, body: { text: text.trim() } })
      addMessages([message])
      setText('')
      setNotice({ message: 'Message sent' })
    } catch (error) {
      setNotice({ error: true, message: error.status === 401 ? 'Session expired. Sign out and sign in again.'
        : error.status ? error.message : 'Could not confirm delivery. Check chat before retrying.' })
    } finally {
      setSending(false)
    }
  }

  return <form className="border-t border-white/10 pt-4 space-y-3" onSubmit={send}>
    <div className="flex justify-between gap-2 text-sm">
      <label className="break-all" htmlFor="message">Message as {session.user.name}</label>
      <button type="button" className="text-lime-300 shrink-0" onClick={() => setSession(null)}>Sign out</button>
    </div>
    <textarea id="message" rows={2} required maxLength={500} readOnly={sending}
      className="block w-full rounded-xl bg-[#0b131e] border border-slate-600 p-3 focus:outline-lime-300"
      placeholder="Share your thoughts on the match" aria-describedby="chat-policy"
      value={text} onChange={e => { setText(e.target.value); setNotice(null) }} />
    <div className="flex gap-3 items-center justify-between">
      <small>{text.length}/500</small>
      <button disabled={sending || !text.trim()} className="primary flex items-center gap-2">
        <Send size={16} /> {sending ? 'Checking…' : 'Send'}
      </button>
    </div>
    {notice && <span className="block text-sm text-lime-300" role={notice.error ? 'alert' : 'status'}>{notice.message}</span>}
    <p id="chat-policy">Messages are public. Gemini reviews the text before posting. Keep personal information private.</p>
  </form>
}

export function Chat({ feed, session, setSession }) {
  const { messages, addMessages, status } = feed
  const [history, setHistory] = useState('loading')
  const [attempt, retry] = useState(0)
  const log = useRef(null)
  const follow = useRef(true)

  useEffect(() => {
    const controller = new AbortController()
    const signal = controller.signal
    request(path, { signal }).then(data => {
      if (signal.aborted) return
      addMessages(data.messages)
      setHistory('ready')
    }).catch(() => { if (!signal.aborted) setHistory('error') })
    return () => controller.abort()
  }, [status, addMessages, attempt])

  useEffect(() => {
    if (follow.current) log.current.scrollTop = log.current.scrollHeight
  }, [messages])

  return <div className={session ? '' : 'grid gap-5 items-start md:grid-cols-[3fr_2fr]'}>
    <section className="panel min-w-0">
      <div className="flex items-center justify-between gap-3">
        <h2><MessagesSquare /> Match chat</h2>
        <span className={status === 'LIVE' ? 'badge' : 'text-xs text-orange-300'}>{status}</span>
      </div>
      {history === 'error' && <button className="text-orange-300 my-2" onClick={() => retry(n => n + 1)}>History unavailable. Retry</button>}
      <div ref={log} role="log" tabIndex={0} aria-label="Recent chat messages" aria-relevant="additions"
        className="my-4 max-h-[46vh] min-h-40 overflow-auto space-y-3 pr-2"
        onScroll={e => {
          const el = e.currentTarget
          follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60
        }}>
        {!messages.length && history !== 'error' && <p>{history === 'loading' ? 'Loading chat…' : 'No messages yet. Start the conversation.'}</p>}
        {messages.map(m => <article key={m.id} className="rounded-xl p-3 bg-white/5 [overflow-wrap:anywhere]">
          <div className="flex justify-between gap-3 items-baseline text-sm">
            <strong className={m.userId === session?.user.id ? 'text-lime-300' : 'text-sky-200'}>{m.userName}</strong>
            <time className="text-xs text-slate-400 shrink-0" dateTime={m.createdAt}
              title={new Date(m.createdAt).toLocaleString()}>{time.format(new Date(m.createdAt))}</time>
          </div>
          <div className="whitespace-pre-wrap mt-1">{m.text}</div>
        </article>)}
      </div>
      {session && <Composer {...{ session, setSession, addMessages }} />}
    </section>
    {!session && <Account title="Sign in to chat" setSession={setSession} />}
  </div>
}
