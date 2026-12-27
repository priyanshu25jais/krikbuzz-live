import { useEffect, useMemo, useState } from 'react'
import { Crosshair, Trophy } from 'lucide-react'
import { inningsProgress } from '../../backend/src/services/scoreboard.service.js'
import { request } from './api'
import { Account } from './Account'

const demo = '/matches/demo'
const choices = ['0-5', '6-10', '11+']

function useResource(path, token, refresh) {
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    const signal = controller.signal
    request(path, { token, signal }).then(result => {
      if (!signal.aborted) {
        setData(result)
        setError(null)
      }
    }).catch(err => { if (!signal.aborted) setError(err) })
    return () => controller.abort()
  }, [path, token, refresh, attempt])
  return { data, error, reload: () => setAttempt(n => n + 1) }
}

function Picks({ session, setSession, refresh, onSaved }) {
  const { data, error, reload } = useResource(demo + '/predictions', session?.token, refresh)
  const [choice, setChoice] = useState(null)
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState(null)
  if (error) return <section className="panel">
    <span role="alert">{error.message}</span>{' '}
    <button className="text-lime-300" onClick={error.status === 401 ? () => setSession(null) : reload}>
      {error.status === 401 ? 'Sign in again' : 'Retry'}
    </button>
  </section>
  if (!data) return <section className="panel">Loading overs…</section>
  const { inningsNumber, currentOver, status, openOver, predictions } = data
  const target = inningsNumber + '/' + openOver
  const selected = choice?.target === target ? choice.bucket : null
  const existing = predictions.find(p => p.inningsNumber === inningsNumber && p.overNumber === openOver)
  const fan = session?.user.role === 'fan'

  async function submit(event) {
    event.preventDefault()
    if (!selected || busy) return
    setBusy(true)
    setFeedback(null)
    try {
      const saved = await request(demo + '/predictions', { token: session.token,
        body: { innings: inningsNumber, over: openOver, bucket: selected } })
      setFeedback({ message: 'Saved ' + saved.bucket + ' runs for over ' + (saved.overNumber + 1) + '.' })
      setChoice(null)
      onSaved()
    } catch (err) {
      setFeedback({ error: true, message: err.message })
    } finally {
      setBusy(false)
      reload()
    }
  }

  return <section className="panel space-y-5">
    <div className="flex flex-wrap gap-3 items-center justify-between">
      <h2><Crosshair /> Innings {inningsNumber}</h2>
      <span className="badge">Over {currentOver + 1} · {status}</span>
    </div>
    {openOver === null ? <p>No more overs are open this innings.</p> : existing ?
      <div>Over {openOver + 1} · You picked <strong className="text-lime-300">{existing.bucket} runs</strong></div>
      : <form onSubmit={submit} className="space-y-4">
        <fieldset disabled={!fan || busy}>
          <legend>How many runs in over {openOver + 1}?</legend>
          <div className="grid grid-cols-3 gap-2 mt-3">
            {choices.map(bucket => <button type="button" key={bucket} className="pick"
              aria-pressed={selected === bucket} onClick={() => setChoice({ target, bucket })}>{bucket}</button>)}
          </div>
        </fieldset>
        <p>All extras count. Earn 10 points for an exact pick or 3 for a neighboring range.</p>
        {fan && <button disabled={!selected || busy} className="primary w-full">{busy ? 'Saving…' : 'Submit prediction'}</button>}
      </form>}
    {session && !fan && <p>Only fan accounts can submit predictions.</p>}
    {feedback && <span className="block text-lime-300" role={feedback.error ? 'alert' : 'status'}>{feedback.message}</span>}
    {predictions.length > 0 && <div>
      <h3 className="font-semibold mb-2">Your recent picks</h3>
      {predictions.slice(0, 6).map(p => <div key={p._id} className="grid grid-cols-[1fr_auto_auto] gap-3 text-sm py-3 border-t border-white/10">
        <span>Innings {p.inningsNumber} · Over {p.overNumber + 1}</span>
        <strong>{p.bucket}</strong>
        <span className="text-lime-300 capitalize">{p.status === 'scored'
          ? p.actualRuns + ' runs · +' + p.pointsAwarded : p.status}</span>
      </div>)}
    </div>}
  </section>
}

function Leaderboard({ refresh, userId }) {
  const { data, error, reload } = useResource(demo + '/leaderboard', null, refresh)
  return <section className="panel overflow-x-auto">
    <h2><Trophy /> Match standings</h2>
    {error ? <button className="mt-4" onClick={reload}>Standings unavailable. Retry</button>
      : !data ? <p>Loading standings…</p>
      : !data.leaderboard.length ? <p className="mt-4">No predictions yet. Make the first pick.</p>
      : <table className="standings" aria-label="Match standings">
        <thead><tr><th>Rank</th><th>Fan</th><th>Scored</th><th>Exact</th><th>Partial</th><th>Points</th></tr></thead>
        <tbody>{data.leaderboard.map(row => <tr key={row.userId} className={row.userId === userId ? 'text-lime-300' : ''}>
          <td>{row.rank}</td><td>{row.name}{row.userId === userId && ' (you)'}</td>
          <td>{row.predictionsCount}</td><td>{row.correctPredictions}</td><td>{row.partialPredictions}</td>
          <td className="font-bold">{row.totalPoints}</td>
        </tr>)}</tbody>
      </table>}
  </section>
}

export function Predictions({ feed, session, setSession, standingsOnly }) {
  const [revision, update] = useState(0)
  const last = feed.balls.at(-1)
  const finished = useMemo(() => last && (inningsProgress(last.inningsNumber, feed.balls).ended ||
    (last.ballInOver === 6 && last.isLegalDelivery)), [last, feed.balls])
  // Refresh on the first event, settlement and reconnect, without polling per delivery.
  const refresh = [last?.inningsNumber, last?.overNumber, finished, feed.status, revision].join('/')
  return <div className="space-y-5">
    {!standingsOnly && <>
      {session && <div className="flex gap-4 items-center text-sm">
        <span>Signed in as {session.user.name}</span>
        <button className="text-lime-300" onClick={() => setSession(null)}>Sign out</button>
      </div>}
      <div className={session ? '' : 'grid md:grid-cols-2 gap-5 items-start'}>
        <Picks key={session?.user.id ?? 'guest'} {...{ session, setSession, refresh }} onSaved={() => update(n => n + 1)} />
        {!session && <Account setSession={setSession} />}
      </div>
    </>}
    <Leaderboard refresh={refresh} userId={session?.user.id} />
  </div>
}
