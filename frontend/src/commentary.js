// A delayed history response must never replace a completed socket event.
export function mergeCommentary(previous, incoming, matchId) {
  let rows = previous
  for (const row of incoming) {
    if (row.matchId !== matchId) continue
    const key = matchId + ':' + row.seq
    const existing = rows.get(key)
    if (existing?.status === 'completed') continue
    if (existing && existing.status === row.status && existing.updatedAt === row.updatedAt && existing.text === row.text) continue
    if (row.status !== 'completed' && existing?.updatedAt > row.updatedAt) continue
    if (rows === previous) rows = new Map(previous)
    rows.set(key, row)
  }
  if (rows.size <= 100) return rows
  return new Map([...rows].sort((a, b) => b[1].seq - a[1].seq).slice(0, 100))
}
