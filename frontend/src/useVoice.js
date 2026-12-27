import { useEffect, useRef, useState } from 'react'
import { localRecognition, voiceError } from './voice'

export function useVoice() {
  const [state, setState] = useState('')
  const active = useRef(null)
  const mounted = useRef(false)
  const speaking = useRef(null)
  function stop() {
    const recognition = active.current
    active.current = null
    recognition?.abort?.()
    if (speaking.current) {
      speaking.current = null
      window.speechSynthesis.cancel()
    }
    if (mounted.current) setState('')
  }
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false; stop() }
  }, [])

  async function listen(onQuestion) {
    stop()
    const pending = {}
    active.current = pending
    setState('Checking on-device speech…')
    try {
      const mic = await localRecognition(window)
      if (active.current !== pending) return
      if (!mic) throw new Error()
      active.current = mic
      mic.onerror = e => {
        if (active.current !== mic) return
        active.current = null
        setState(voiceError(e.error))
      }
      mic.onend = () => {
        if (active.current === mic) {
          active.current = null
          setState('No speech detected. Try again or type a question.')
        }
      }
      mic.onresult = e => {
        if (active.current !== mic) return
        active.current = null
        const text = e.results[0][0].transcript.trim()
        setState('')
        if (text) onQuestion(text)
      }
      mic.start()
      if (active.current === mic) setState('Listening…')
    } catch (error) {
      if (!mounted.current) return
      active.current = null
      setState(voiceError(error.name))
    }
  }

  function speak(answer) {
    if (!mounted.current) return
    stop()
    const unavailable = 'Read-aloud unavailable. Your answer is below.'
    try {
      const line = new SpeechSynthesisUtterance(answer)
      speaking.current = line
      line.onend = () => { if (speaking.current === line) { speaking.current = null; setState('') } }
      line.onerror = () => { if (speaking.current === line) { speaking.current = null; setState(unavailable) } }
      setState('Speaking…')
      window.speechSynthesis.speak(line)
    } catch {
      speaking.current = null
      setState(unavailable)
    }
  }
  return { state, listen, speak, stop, listening: Boolean(active.current), speaking: Boolean(speaking.current) }
}
