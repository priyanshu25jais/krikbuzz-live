const bowlerWickets = new Set(['bowled', 'caught', 'lbw', 'stumped', 'hit-wicket'])

export function deliveryFacts({ runsOffBat, extras = { type: 'none', runs: 0 } }) {
  const wide = extras.type === 'wide'
  const noBall = extras.type.startsWith('no-ball')
  return {
    totalRuns: runsOffBat + extras.runs,
    isLegalDelivery: !wide && !noBall,
    faced: !wide,
    conceded: runsOffBat + (wide ? extras.runs : noBall ? 1 : 0)
  }
}

export function formatOvers(balls) {
  return Math.floor(balls / 6) + '.' + (balls % 6)
}

export function scoreInnings(balls) {
  let runs = 0
  let wickets = 0
  let legalBalls = 0
  const batters = new Map()
  const bowlers = new Map()
  for (const ball of balls) {
    const facts = deliveryFacts(ball)
    runs += facts.totalRuns
    if (ball.isWicket) wickets++

    for (const name of [ball.striker, ball.nonStriker]) {
      if (!batters.has(name)) batters.set(name, { name, runs: 0, ballsFaced: 0 })
    }
    const striker = batters.get(ball.striker)
    striker.runs += ball.runsOffBat
    if (facts.faced) striker.ballsFaced++

    const name = ball.bowler
    if (!bowlers.has(name)) {
      bowlers.set(name, { name, legalBalls: 0, runsConceded: 0, wickets: 0 })
    }
    const bowler = bowlers.get(name)
    bowler.runsConceded += facts.conceded
    if (facts.isLegalDelivery) {
      legalBalls++
      bowler.legalBalls++
    }
    if (ball.isWicket && bowlerWickets.has(ball.wicketType)) bowler.wickets++
  }

  return {
    runs, wickets, legalBalls, overs: formatOvers(legalBalls),
    runRate: legalBalls ? Number((runs * 6 / legalBalls).toFixed(2)) : 0,
    batters: [...batters.values()],
    bowlers: [...bowlers.values()].map(row => ({ ...row, overs: formatOvers(row.legalBalls) }))
  }
}

export function inningsProgress(inningsNumber, history) {
  const balls = history.filter(b => b.inningsNumber === inningsNumber)
  const score = scoreInnings(balls)
  const chased = inningsNumber % 2 === 0 &&
    score.runs > scoreInnings(history.filter(b => b.inningsNumber === inningsNumber - 1)).runs
  return { balls, score, ended: score.legalBalls >= 120 || score.wickets >= 10 || chased }
}

export function scoreboard(innings, balls) {
  const grouped = new Map(innings.map(row => [row.inningsNumber, []]))
  for (const ball of balls) grouped.get(ball.inningsNumber)?.push(ball)
  return innings.map(({ inningsNumber, battingTeam }) => ({
    inningsNumber, battingTeam,
    ...scoreInnings(grouped.get(inningsNumber))
  }))
}
