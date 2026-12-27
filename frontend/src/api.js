export const api = (import.meta.env?.VITE_API_URL || 'http://localhost:5000/api').replace(/\/+$/, '')

export async function request(path, { token, body, signal } = {}) {
  const timeout = AbortSignal.timeout(10000)
  const response = await fetch(api + path, {
    method: body ? 'POST' : 'GET',
    headers: {
      ...(body && { 'Content-Type': 'application/json' }),
      ...(token && { Authorization: 'Bearer ' + token })
    },
    body: JSON.stringify(body),
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout
  })
  const data = await response.json()
  if (!response.ok) throw Object.assign(new Error(data.error || 'Request failed'), { status: response.status })
  return data
}

export async function checkHealth(base, signal) {
  const response = await fetch(base.replace(/\/+$/, '') + '/health', { signal })
  if (!response.ok || (await response.json()).status !== 'ok') {
    throw new Error('API unavailable')
  }
}
