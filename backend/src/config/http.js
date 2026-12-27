export function frontendOrigins(value = process.env.FRONTEND_ORIGINS ?? 'http://localhost:5173') {
  return value.split(',').map(origin => origin.trim().replace(/\/+$/, '')).filter(Boolean)
}

export function listenAddress(env = process.env) {
  const port = Number(env.PORT || 5000)
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Invalid PORT')
  const host = env.HOST?.trim() || (env.NODE_ENV === 'production' ? '0.0.0.0' : '127.0.0.1')
  return { port, host }
}
