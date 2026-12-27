# AI usage log

| Activity | AI contribution | Verification and limits |
| --- | --- | --- |
| GitHub submission preparation | OpenAI Codex reviewed the workspace, checked secret handling, prepared Render and Vercel configuration and updated setup instructions. | Local tests, production build, Chrome QA, mixed WebSocket traffic and configuration schema checks. No repository creation, push or deployment. |
| Bonus implementation | OpenAI Codex added offline support, voice controls, summaries, simulator ownership and tests. | Browser QA uses disposable MongoDB data and simulated speech and Gemini responses. |
| Innings highlights | Gemini selects one score, batting and bowling sentence each from alternatives computed from persisted deliveries. | Reject missing, extra or altered fields. Retry failed jobs under a lease. Historical innings and retries may consume quota. |
| Voice questions | Local recognition produces text for the existing Ask flow. Browser synthesis reads the validated answer. | No microphone recordings are submitted. Text questions may be sent to Gemini. |
| Competition audit | OpenAI Codex inspected source, corrected prediction request handling, added deferred commentary recovery, wrote regression checks and updated documentation. | Run npm test, npm run build and npm run qa:browser. The browser suite substitutes Gemini responses. |
| Chat | Gemini reviews submitted text for abuse before publication. | Local validation and account limits run first. Rejection returns 422 and provider failure returns 503. |
| Commentary | Gemini chooses a permitted line derived from one stored ball. | The server checks exact wording, stores the line and then broadcasts. Failure leaves a retryable record. Historical retries may consume quota. |
| Ask the Match | Gemini receives a supported question, stored match facts and allowed answers. | Server calculations supply statistics. Unsupported questions receive a refusal. An invalid response or outage falls back to a calculated answer. |

The runtime integration uses the server-side Gemini REST client in backend/src/services/gemini.js. Model selection follows GEMINI_MODEL. No credentials, chat transcripts or private questions belong in this log. Earlier development prompts and provider billing totals have not been independently reconstructed.
