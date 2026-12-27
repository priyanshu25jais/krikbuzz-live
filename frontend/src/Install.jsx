import { useEffect, useState } from 'react'

export function Install() {
  const [prompt, setPrompt] = useState(null)
  useEffect(() => {
    function offer(event) { event.preventDefault(); setPrompt(event) }
    function clear() { setPrompt(null) }
    window.addEventListener('beforeinstallprompt', offer)
    window.addEventListener('appinstalled', clear)
    return () => {
      window.removeEventListener('beforeinstallprompt', offer)
      window.removeEventListener('appinstalled', clear)
    }
  }, [])
  return prompt && <button className="float-right text-lime-300 py-2" onClick={async () => {
    setPrompt(null)
    try { await prompt.prompt() } catch { /* The browser can withdraw the offer. */ }
  }}>Install app</button>
}
