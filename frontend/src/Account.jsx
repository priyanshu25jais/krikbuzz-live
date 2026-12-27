import { useState } from 'react'
import { request } from './api'

export function Account({ setSession, title = 'Sign in to predict' }) {
  const [signup, setSignup] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function submit(event) {
    event.preventDefault()
    setBusy(true)
    setError('')
    const body = Object.fromEntries(new FormData(event.currentTarget))
    try {
      setSession(await request(signup ? '/auth/signup' : '/auth/login', { body }))
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }
  return <form className="panel grid gap-4" onSubmit={submit}>
    <h2>{signup ? 'Create a fan account' : title}</h2>
    {signup && <label>Name<input required maxLength={100} name="name" autoComplete="name" /></label>}
    <label>Email<input required type="email" name="email" autoComplete="email" /></label>
    <label>Password<input required minLength={8} type="password" name="password"
      autoComplete={signup ? 'new-password' : 'current-password'} /></label>
    {error && <span role="alert">{error}</span>}
    <button className="primary" disabled={busy}>{busy ? 'Please wait…' : signup ? 'Create account' : 'Sign in'}</button>
    <button type="button" disabled={busy} className="text-sm text-lime-300"
      onClick={() => { setSignup(!signup); setError('') }}>
      {signup ? 'Already registered? Sign in' : 'New here? Create a fan account'}
    </button>
  </form>
}
