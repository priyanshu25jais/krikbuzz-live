// Synchronously reserve capacity before awaiting moderation or MongoDB.
export function createChatLimit(now = () => performance.now()) {
  const users = new Map()
  const windowMs = 10000
  function prune(id, state) {
    const cutoff = now() - windowMs
    state.sent = state.sent.filter(time => time > cutoff)
    if (!state.pending && !state.sent.length) users.delete(id)
  }

  return function reserve(id) {
    const state = users.get(id) ?? { sent: [], pending: 0 }
    prune(id, state)
    if (state.pending + state.sent.length >= 5) return null
    users.set(id, state)
    state.pending++
    return function finish(published) {
      state.pending--
      if (published) {
        state.sent.push(now())
        setTimeout(() => {
          if (users.get(id) === state) prune(id, state)
        }, windowMs + 10).unref()
      }
      prune(id, state)
    }
  }
}
