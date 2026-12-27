import { useMemo, useState } from 'react'
import { Install } from './Install'
import { Highlights } from './Highlights'
import { createRoot } from 'react-dom/client'
import { Activity, LayoutDashboard, Crosshair, Trophy, MessagesSquare, Sparkles, Clock3, MapPin } from 'lucide-react'
import { useDemo } from './useDemo'
import { Predictions } from './Predictions'
import { Chat } from './Chat'
import { Ask } from './Ask'
import { scoreInnings } from '../../backend/src/services/scoreboard.service.js'
import './style.css'

const sections = [
  ['Overview', LayoutDashboard],
  ['Predictions', Crosshair, 'No predictions yet'],
  ['Leaderboard', Trophy, 'No rankings yet'],
  ['Chat', MessagesSquare],
  ['Ask the Match', Sparkles],
]

function label(ball) {
  if (ball.isWicket) return 'W'
  if (ball.extras.type === 'wide') return 'Wd'
  if (!ball.isLegalDelivery) return 'Nb'
  return String(ball.totalRuns)
}

function CommentaryLine({ row }) {
  if (row?.status === 'completed') return <p className="mt-1">{row.text}</p>
  return <small>{row?.status === 'failed' ? 'Commentary unavailable' : 'Commentary pending…'}</small>
}

function Overview({ match, balls, status, commentary, summary }) {
  const innings = balls.at(-1)?.inningsNumber ?? match?.currentInnings
  const chasing = innings % 2 === 0
  const { current, score, target } = useMemo(() => {
    const current = balls.filter(ball => ball.inningsNumber === innings)
    const target = chasing ? scoreInnings(balls.filter(b => b.inningsNumber === innings - 1)).runs + 1 : null
    return { current, score: scoreInnings(current), target }
  }, [balls, innings, chasing])
  if (!match) return <section className="panel">{status === 'RECONNECTING' ? 'Match unavailable. Retrying…' : 'Waiting for match data…'}</section>
  const remaining = 120 - score.legalBalls
  const ended = remaining === 0 || score.wickets === 10 || (chasing && score.runs >= target)
  const team = current.at(-1)?.battingTeam ?? match.teamA
  const result = chasing && score.runs >= target ? team + ' won the chase'
    : remaining === 0 || score.wickets === 10 ? 'Innings complete'
    : chasing ? team + ' need ' + (target - score.runs) + ' from ' + remaining + ' balls'
    : team + ' batting · ' + remaining + ' balls remaining'
  return <>
    <section className="hero panel">
      <div className="flex gap-3 items-center text-sm text-slate-300">
        <span className="badge">Demo · {Math.ceil(innings / 2)}</span> T20 · {chasing ? '2nd' : '1st'} innings
      </div>
      <h2 className="mt-7 text-2xl font-semibold">{match.teamA} <span className="text-slate-400 font-normal">vs</span> {match.teamB}</h2>
      <div className="flex items-baseline gap-4">
        <strong className="text-6xl sm:text-7xl tracking-tighter">{score.runs}/{score.wickets}</strong>
        <span className="text-slate-300">{score.overs} overs</span>
      </div>
      <p className="mt-4 text-lime-300 font-medium">{result}</p>
    </section>
    <div className="grid md:grid-cols-[1.6fr_1fr] gap-5 mt-5">
      <section className="panel">
        <h2><Activity /> Innings snapshot</h2>
        <div className="grid grid-cols-3 my-6">
          {['Target','Run rate','Balls left'].map((label,i) => <div key={label}>
            <p>{label}</p><strong className="text-2xl">{[target ?? '—',score.runRate.toFixed(2),remaining][i]}</strong>
          </div>)}
        </div>
        <div className="flex flex-wrap items-center gap-2 border-t border-white/10 pt-5">
          <p className="mr-2">Last 6 balls</p>
          {current.slice(-6).map(ball => <span key={ball.seq} className={ball.runsOffBat >= 4 ? 'run boundary' : 'run'}>{label(ball)}</span>)}
        </div>
      </section>
      <section className="panel">
        <h2><Clock3 /> Match details</h2>
        <p className="mt-6 flex gap-2 items-center"><MapPin size={16}/> {match.venue}</p>
        <p className="mt-3">{current.at(-1)?.bowler ?? '—'} bowling</p>
        <div className="mt-5 border-t border-white/10 pt-4 flex justify-between">Batting <strong>{team}</strong></div>
      </section>
    </div>
    <Highlights innings={ended ? innings : innings - 1} status={status} event={summary} />
    <section className="panel mt-5">
      <h2><MessagesSquare /> Ball by ball</h2>
      {!balls.length && <p>Waiting for the first delivery…</p>}
      {balls.slice(-12).reverse().map(b => <div key={b.seq} className="flex items-center gap-3 border-b border-white/10 py-3 text-sm">
        <span className="text-slate-400">#{b.seq}</span><strong className="text-lime-300">{b.overNumber}.{b.ballInOver}</strong>
        <div>
          <span>{b.bowler} to {b.striker} · {b.isWicket ? b.wicketType : b.extras.type !== 'none' ? b.extras.type : b.totalRuns + (b.totalRuns === 1 ? ' run' : ' runs')}</span>
          <CommentaryLine row={commentary.get(b.matchId + ':' + b.seq)} />
        </div>
      </div>)}
    </section>
  </>
}

function App() {
  const feed = useDemo()
  const [session, setSession] = useState(null)
  const [active, select] = useState(0)
  const [title] = sections[active]
  return <>
    <header className="border-b border-white/10">
      <div className="wrap flex justify-between items-center py-5">
        <div className="flex items-center gap-2 font-black italic text-2xl tracking-tight">
          <span className="logo"/>Krikbuzz <span className="text-lime-300">Live</span>
        </div>
        <span role="status" className={feed.status === 'LIVE' ? 'badge' : 'text-xs text-orange-300'}>{feed.status}</span>
      </div>
      <nav className="wrap flex gap-6 overflow-x-auto" aria-label="Match navigation">
        {sections.map(([name, Symbol], i) => <button key={name} aria-current={active === i ? 'page' : undefined}
          onClick={() => select(i)}><Symbol size={17}/>{name}</button>)}
      </nav>
    </header>
    <main className="wrap pb-10">
      <Install />
      <h1 className="text-3xl font-bold tracking-tight my-7">{title}</h1>
      {feed.savedAt && feed.status !== 'LIVE' && <p role="status" className="mb-4 text-orange-200">
        Offline scorecard · Last updated <time dateTime={feed.savedAt}>{new Date(feed.savedAt).toLocaleString()}</time>
      </p>}
      {active === 0 ? <Overview {...feed} /> : active === 1 || active === 2 ?
        <Predictions {...{ feed, session, setSession }} standingsOnly={active === 2} /> :
        active === 3 ? <Chat {...{ feed, session, setSession }} /> :
        <Ask {...{ session, setSession }} />}
    </main>
  </>
}

createRoot(document.getElementById('root')).render(<App />)

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => console.warn('Offline shell unavailable'))
}
