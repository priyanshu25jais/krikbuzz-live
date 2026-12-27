export const geminiModel = () => process.env.GEMINI_MODEL || 'gemini-3.1-flash-lite'

export async function generateJSON(instruction, text, schema, {
  key = process.env.GEMINI_API_KEY,
  model = geminiModel(),
  fetchImpl = fetch,
  timeoutMs = 4000,
  onRateLimit
} = {}) {
  if (!key?.trim() || !/^[a-zA-Z0-9.-]+$/.test(model)) return null
  try {
    const response = await fetchImpl(
      'https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        signal: AbortSignal.timeout(timeoutMs),
        redirect: 'error',
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: instruction }] },
          contents: [{ role: 'user', parts: [{ text }] }],
          generationConfig: { responseMimeType: 'application/json', responseJsonSchema: schema }
        })
      })
    if (response.status === 429 && onRateLimit) {
      // Gemini may return google.rpc.RetryInfo instead of an HTTP Retry-After header.
      const body = await response.json().catch(() => null)
      const delay = body?.error?.details?.find?.(item => item.retryDelay)?.retryDelay
      const seconds = Math.max(Number(response.headers.get('retry-after')) || 0,
        Number.parseFloat(delay) || 0)
      onRateLimit(Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds * 1000) : 60000)
    }
    if (!response.ok) return null
    const data = await response.json()
    const candidate = data.candidates?.[0]
    const block = data.promptFeedback?.blockReason
    if (['SAFETY', 'BLOCKLIST', 'PROHIBITED_CONTENT'].includes(block) ||
        ['SAFETY', 'BLOCKLIST', 'PROHIBITED_CONTENT'].includes(candidate?.finishReason)) {
      return { blocked: true }
    }
    if (block || data.candidates?.length !== 1 || candidate?.finishReason !== 'STOP') return null
    const parts = candidate.content.parts.filter(part => !part.thought)
    if (parts.length !== 1 || typeof parts[0].text !== 'string') return null
    return { value: JSON.parse(parts[0].text) }
  } catch {
    // Never log credentials, questions or provider output.
    return null
  }
}

// Accept only complete phrasings derived from the stored facts.
export async function groundedLine(instruction, input, choices, options) {
  const schema = {
    type: 'object', required: ['text'], additionalProperties: false,
    properties: { text: { type: 'string', enum: choices } }
  }
  const result = await generateJSON(instruction, JSON.stringify(input), schema, options)
  const output = result?.value
  return output && Object.keys(output).length === 1 && choices.includes(output.text) ? output.text : null
}
