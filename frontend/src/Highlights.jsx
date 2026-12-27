import { useEffect, useState } from 'react'
import { Trophy } from 'lucide-react'
import { request } from './api'

export function Highlights({ innings, status, event }) {
  const [history, setHistory] = useState(null)
  const live = event?.inningsNumber === innings ? event : null
  const row = live ?? (history?.inningsNumber === innings ? history : null)
  useEffect(() => {
    if (!innings || status !== 'LIVE' || live) return
    const controller = new AbortController()
    let timer
    async function recover() {
      let result
      try {
        result = (await request('/matches/demo/summary?innings=' + innings, { signal: controller.signal })).summary
      } catch {
        result = { inningsNumber: innings, status: 'failed' }
      }
      if (controller.signal.aborted) return
      setHistory(result)
      if (result.status !== 'completed') timer = setTimeout(recover, 20000)
    }
    recover()
    return () => { controller.abort(); clearTimeout(timer) }
  }, [innings, status, live])
  return <section className="panel mt-5 space-y-3" aria-live="polite">
    <h2><Trophy /> Match Highlights</h2>
    {!innings ? <p>Highlights appear after the first innings.</p>
      : row?.status === 'completed' ? <>
        <strong>{row.battingTeam} · Innings {innings} · {row.runs}/{row.wickets} ({row.overs} overs)</strong>
        <ol className="list-decimal pl-5 space-y-2">{row.highlights.map(line => <li key={line}>{line}</li>)}</ol>
      </> : <p>{status !== 'LIVE' || row?.status === 'failed' ? 'Highlights unavailable' : 'Highlights pending…'}</p>}
  </section>
}
