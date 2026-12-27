import { useState } from 'react'
import { Sparkles, Send, Mic } from 'lucide-react'
import { useVoice } from './useVoice'
import { Account } from './Account'
import { request } from './api'

const suggestions = [
  'Who is the top scorer?',
  'How many runs has the batting team scored?',
  'How many wickets have fallen?',
  'What is the current run rate?',
  'Who is the current bowler?'
]

export function Ask({ session, setSession }) {
  const [question, setQuestion] = useState('')
  const [result, setResult] = useState(null)
  const [busy, setBusy] = useState(false)
  const voice = useVoice()
  async function submit(question, spoken = false) {
    if (!session || busy || !question.trim()) return
    voice.stop()
    setBusy(true)
    setResult(null)
    try {
      const { answer } = await request('/matches/demo/ask', {
        token: session.token, body: { question: question.trim() }
      })
      setResult({ question, answer, refused: answer.startsWith('The available match data cannot answer') })
      if (spoken) voice.speak(answer)
    } catch (error) {
      setResult({ error: error.status === 401 ? 'Session expired. Sign out and sign in again.' : error.message })
    } finally {
      setBusy(false)
    }
  }
  return <div className={session ? 'max-w-3xl mx-auto' : 'grid gap-5 items-start md:grid-cols-[3fr_2fr]'}>
    <section className="panel space-y-5">
      <h2><Sparkles /> Live scorecard questions</h2>
      <p>Answers use the latest recorded deliveries. Individual scores refer to the current innings.</p>
      <div className="flex gap-2 flex-wrap">
        {suggestions.map(item => <button type="button" key={item} disabled={busy}
          className="rounded-xl border border-slate-600 px-3 py-2 text-left text-sm hover:border-lime-300 focus-visible:outline-lime-300"
          onClick={() => { setQuestion(item); setResult(null) }}>{item}</button>)}
      </div>
      <form onSubmit={e => { e.preventDefault(); submit(question) }} className="space-y-3">
        <label className="block" htmlFor="match-question">Your question</label>
        <textarea id="match-question" rows={2} required maxLength={300} readOnly={busy}
          value={question} placeholder="What happened on the last ball?"
          className="w-full rounded-xl bg-[#0b131e] border border-slate-600 p-3 focus:outline-lime-300"
          onChange={e => setQuestion(e.target.value)} />
        <p>Questions may be sent to Gemini. Leave out personal information.</p>
        <div className="flex flex-wrap gap-3 items-center text-lime-300">
          <button type="button" className="flex gap-2 items-center py-2" disabled={!session || busy}
            onClick={() => voice.listening ? voice.stop() : voice.listen(text => {
              setQuestion(text)
              submit(text, true)
            })}><Mic size={18}/>{voice.listening ? 'Stop listening' : 'Ask by voice'}</button>
          {voice.speaking ? <button type="button" onClick={voice.stop}>Stop speaking</button>
            : result?.answer && <button type="button" onClick={() => voice.speak(result.answer)}>Read aloud</button>}
        </div>
        <p role="status">{busy ? 'Processing question…' : voice.state}</p>
        <div className="flex justify-between gap-3 items-center">
          {session ? <button type="button" className="text-sm text-lime-300" disabled={busy}
            onClick={() => { voice.stop(); setSession(null); setResult(null); setQuestion('') }}>Sign out</button> : <small>Sign in to ask.</small>}
          <button disabled={!session || !question.trim() || busy} className="primary flex items-center gap-2">
            <Send size={16} /> {busy ? 'Checking scorecard…' : 'Ask'}
          </button>
        </div>
      </form>
      {result?.error && <span role="alert">{result.error}</span>}
      {result?.answer && <div role="status" className="rounded-xl p-4 bg-white/5 space-y-2">
        <p>{result.question}</p>
        <div className={result.refused ? 'text-orange-200' : 'text-lime-300'}>{result.answer}</div>
      </div>}
    </section>
    {!session && <Account title="Sign in to ask" setSession={setSession} />}
  </div>
}
