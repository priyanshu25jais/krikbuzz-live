// Never fall back to a browser's network-backed recognition mode.
export async function localRecognition(browser) {
  const Recognition = browser.SpeechRecognition ?? browser.webkitSpeechRecognition
  if (!Recognition) return null
  const recognition = new Recognition()
  if (!('processLocally' in recognition)) return null
  recognition.processLocally = true
  recognition.lang = 'en-US'
  if (recognition.processLocally !== true) return null
  if (Recognition.available && await Recognition.available({
    langs: [recognition.lang], processLocally: true
  }) !== 'available') return null
  return recognition
}

export function voiceError(code) {
  return ['not-allowed', 'service-not-allowed', 'NotAllowedError'].includes(code)
    ? 'Microphone permission denied. Allow microphone access or type your question.'
    : 'On-device recognition unavailable. Type your question instead.'
}
