const key = 'krikbuzz:demo:score:v1'

// Persist only public inputs used by the local score calculator and delivery list.
export function saveCard(match, balls, storage = localStorage) {
  const { teamA, teamB, venue, currentInnings } = match
  const rows = balls.map(b => {
    const { seq, inningsNumber, battingTeam, overNumber, ballInOver, striker, nonStriker,
      bowler, runsOffBat, totalRuns, isWicket, wicketType, isLegalDelivery } = b
    return { matchId: 'demo', seq, inningsNumber, battingTeam, overNumber, ballInOver, striker,
      nonStriker, bowler, runsOffBat, totalRuns, isWicket, wicketType, isLegalDelivery,
      extras: { type: b.extras.type, runs: b.extras.runs } }
  })
  const savedAt = new Date().toISOString()
  storage.setItem(key, JSON.stringify({ match: { teamA, teamB, venue, currentInnings }, balls: rows, savedAt }))
}

export function readCard(storage) {
  try {
    const data = JSON.parse((storage ?? localStorage).getItem(key))
    if (data?.match && Array.isArray(data.balls) && Date.parse(data.savedAt) &&
        data.balls.every(b => b?.matchId === 'demo' && typeof b.extras?.type === 'string')) return data
  } catch {
    // Storage can be unavailable in private browsing.
  }
  return null
}
