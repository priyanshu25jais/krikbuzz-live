export function mergeMessages(previous, incoming) {
  const byId = new Map(previous.map(row => [row.id, row]))
  for (const row of incoming) byId.set(row.id, row)
  return [...byId.values()].sort((a, b) =>
    a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)
  ).slice(-150)
}
