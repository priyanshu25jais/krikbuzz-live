# Krikbuzz Live

A live cricket dashboard with a persistent T20 demo, WebSocket replay, predictions, standings, moderated fan chat, ball commentary and scorecard questions.

## Stack and architecture

React, Vite and Tailwind CSS render the India vs Australia simulator. The browser requests an initial scorecard over HTTP, then consumes ordered ball events over native WebSockets. Node.js and Express serve the API and the ws hub on one port. Mongoose stores deliveries, users, predictions, chat and AI results in MongoDB. JWT and bcryptjs protect account access. Gemini REST calls run on the backend. See the [system diagram](ARCHITECTURE.md#system-diagram) and [AI usage log](AI_USAGE.md).

## Feature status

| Area | Implementation and verification |
| --- | --- |
| Scoreboard, replay, roles, predictions and rankings | Implemented and exercised against an isolated replica set with real HTTP and WebSocket clients. The demo generates its own deliveries. |
| Chat, commentary, questions and three highlights per innings | Implemented. Automated QA uses simulated Gemini responses. Live capacity depends on the configured model and quota. |
| Offline scorecard | Production service worker, installability, offline reload and recovery checked in Chrome. The install prompt is simulated. |
| Voice questions | Local speech support and an installed language pack are required. QA simulates speech and denial of permission. |
| Hosting | Configuration supplied for Render and Vercel. No live deployment is claimed. |

## Local setup

Use Node.js 22.15+, npm and an Atlas cluster or MongoDB replica set. A standalone MongoDB instance does not support the delivery transaction. From the repository root in PowerShell, run these commands once on a fresh checkout.

```powershell
npm ci
Copy-Item backend/.env.example backend/.env
Copy-Item frontend/.env.example frontend/.env
$secret = node -e "process.stdout.write(require('node:crypto').randomBytes(48).toString('hex'))"
(Get-Content backend/.env) -replace '^JWT_SECRET=$', "JWT_SECRET=$secret" | Set-Content backend/.env -Encoding ascii
Remove-Variable secret
```

Set MONGODB_URI in backend/.env if using a different database. FRONTEND_ORIGINS accepts comma-separated origins including scheme and port, without trailing slashes. PORT defaults to 5000. Set VITE_API_URL in frontend/.env to the API base including /api. Vite exposes these values to browsers. Keep secrets out of frontend configuration and source control.

Run each command in a separate terminal from the root.

```sh
npm run dev:backend
npm run dev:frontend
```

Open http://localhost:5173. If Vite chooses a different port, update FRONTEND_ORIGINS and restart the backend. Check /api/health for `{"status":"ok"}`. On this Windows setup use PORT=5050 and VITE_API_URL=http://127.0.0.1:5050/api. The dashboard retries automatically.

Each workspace also supports `npm run dev` and `npm test` from its own directory after installation.

## Backend authentication

**Demo login.** Open Predictions and choose **New here? Create a fan account**. Enter a name, a unique test email and a new password of at least eight characters. Choose **Create account**. Use **Sign out**, then **Sign in** with the same email and password. The session is held in memory and a reload requires another login. No shared credentials are distributed.

For evaluation, run `npm run qa:browser` with Chrome installed. It creates disposable accounts in a temporary replica set and uses simulated Gemini responses. For manual testing use a separate test replica set, sign up with a unique example.org address and a freshly generated password, then sign out and log in. Never publish test passwords or tokens. See the [AI usage log](AI_USAGE.md).

Keep JWT_SECRET private and stable. Use a separate random secret for each deployment. JWT_EXPIRES_IN accepts integer seconds or a duration such as 30m, 1h or 7d. Restart the server after changing configuration.

POST /api/auth/signup accepts name, email and password and always creates a fan. POST /api/auth/login accepts email and password. Both return a token and public user. Use Authorization: Bearer <token> for GET /api/auth/me and the admin-only GET /api/auth/admin. Both return the current public profile.

To initialize an admin, provide ADMIN_EMAIL and ADMIN_PASSWORD to the seed process and run `npm run seed:admin -w backend` from the root. Use a unique random password of 8 or more characters within 72 UTF-8 bytes. Run before opening signup. Existing accounts are never promoted or overwritten. Remove seed credentials from the environment afterward.

## API reference

Use JSON for request bodies and `Authorization: Bearer <token>` for protected calls. Substitute `demo` for `:id`.

| Method and path | Access and purpose |
| --- | --- |
| GET /api/health | Public liveness check |
| POST /api/auth/signup, POST /api/auth/login | Register a fan or obtain a session |
| GET /api/auth/me, GET /api/auth/admin | Authenticated profile and admin-only check |
| GET /api/matches, GET /api/matches/:id | Public match list and scorecard |
| GET /api/matches/:id/balls?since=0 | Public ascending deliveries after the cursor |
| GET /api/matches/:id/predictions | Public window, optional JWT for personal picks |
| POST /api/matches/:id/predictions | Fan only |
| GET /api/matches/:id/leaderboard | Public rankings |
| GET /api/matches/:id/chat, POST /api/matches/:id/chat | Public history and authenticated posting |
| GET /api/matches/:id/commentary, GET /api/matches/:id/summary?innings=1 | Public commentary and innings highlights |
| POST /api/matches/:id/ask | Authenticated question |
| POST /api/matches/:id/simulate | Admin only, demo only |
| WS /ws?matchId=demo&since=0 | Public match stream with exclusive delivery replay |

## Match data

On startup the API initializes indexes and creates `demo` if missing. The enabled simulator attempts a delivery immediately and then every 2.5 seconds by default. Restarts resume from the stored match. Each cycle has two innings of up to 20 overs. The next cycle continues the sequence and innings numbers.

## Offline scorecard and voice

Build and preview the frontend on localhost or serve the build at the root of an HTTPS origin. After the first successful visit, the service worker can reopen the dashboard offline. Use **Install app** if offered or your browser's installation menu. The development server does not register the worker. The offline scorecard shows the last received public demo score, its local update time and connection status. Signing in, posting and asking questions require connectivity. Clearing site data removes the saved score.

Sign in and select **Ask by voice** in Ask the Match. Recognition requires local English (US) speech support, a language pack and microphone permission. The app sends the transcript through the authenticated Ask endpoint. It never uploads audio. Type a question when local speech is unavailable. Spoken questions trigger read-aloud where supported. Typed answers have a **Read aloud** control. **Stop speaking** cancels playback.

## Match Highlights

Overview shows the most recently finished innings, including its final score and three verified highlights. Request `GET /api/matches/demo/summary?innings=1` with a positive innings number. The JSON response contains a `summary` object with matchId, inningsNumber and status (pending, failed or completed). After discovery it includes battingTeam, runs, wickets, overs, highestScorer and bestBowler. Completed summaries include exactly three highlights. Invalid input returns 400 and unknown matches or innings return 404.

The match WebSocket emits `{ "type": "summary", "matchId": "demo", "summary": { ... } }` on successful storage. Summary events have no ball sequence. Reconnection uses the history endpoint. With no key, queued summaries wait for a configured worker. Provider failures are retried automatically. Existing completed innings can also consume Gemini quota during reconciliation.

## Scorecard examples

These public GET requests use the local Windows port. Substitute your configured PORT if different.

```powershell
$base = "http://127.0.0.1:5050/api/matches"
Invoke-RestMethod $base | ConvertTo-Json -Depth 8
Invoke-RestMethod "$base/demo" | ConvertTo-Json -Depth 8
Invoke-RestMethod "$base/demo/balls?since=0" | ConvertTo-Json -Depth 8
```

GET /api/matches returns a `matches` array of detail objects. An example list response with fields abbreviated is `{"matches":[{"matchId":"demo","status":"upcoming","scoreboard":[{"runs":0,"overs":"0.0"}]}]}`.

GET /api/matches/demo returns one object. Example with timestamps omitted

```json
{
  "matchId": "demo", "title": "India vs Australia",
  "teamA": "India", "teamB": "Australia", "venue": "Wankhede Stadium, Mumbai",
  "status": "upcoming", "currentInnings": 1,
  "innings": [{"inningsNumber": 1, "battingTeam": "India"}],
  "scoreboard": [{
    "inningsNumber": 1, "battingTeam": "India", "runs": 0, "wickets": 0,
    "legalBalls": 0, "overs": "0.0", "runRate": 0, "batters": [], "bowlers": []
  }]
}
```

GET /api/matches/demo/balls?since=0 returns `{"balls":[]}` before play. Use the last received seq for the next request. The default is 0. Only larger sequences appear, in ascending order across innings. Invalid cursors return 400 and unknown matches return 404.

Each Match contains metadata and innings descriptors. Each Ball stores participants, delivery position, runs, extras and dismissal details. Sequence numbers count every event. Overs count only legal deliveries. Run rate is six times team runs divided by legal balls, or zero before the first legal ball. See [storage and scoring](ARCHITECTURE.md#cricket-storage) for field conventions.

## Fan predictions

Open Predictions and sign in or create a fan account. The dashboard keeps the JWT in memory until sign-out or reload. It offers the earliest unstarted over, shows your recent picks and refreshes standings on live over changes. Leaderboard is public. The dashboard displays overs 1–20 while the API uses 0–19.

Each match returned by the list or detail endpoint includes a predictionWindow. Example during the first over

```json
{"inningsNumber":1,"currentOver":0,"status":"locked","openOver":1}
```

The status refers to currentOver. A null openOver means there are no more available overs this innings. GET /api/matches/demo/predictions returns these same fields plus a predictions array. Send a Bearer token to include up to 40 of your own picks, ordered by descending innings and over. Anonymous requests get an empty array. Other fans' picks are private.

POST /api/matches/demo/predictions requires a fan Bearer token. Send a JSON body like this one.

```json
{"innings":1,"over":5,"bucket":"6-10"}
```

Innings start at 1 and overs at 0, so the example targets the sixth over of innings 1. The legacy names inningsNumber and overNumber remain valid. Conflicting aliases return 400.

Success returns 201 with the created prediction. Its fields are _id, matchId, userId, inningsNumber, overNumber, bucket, status, actualRuns, pointsAwarded, createdAt and updatedAt. The result fields stay null until scored. The unique index on (matchId, userId, inningsNumber, overNumber) permits one pick per fan per over. Any scheduled, unstarted over in the active innings can be requested through the API.

Invalid input or a future innings returns 400. Missing or invalid credentials return 401, admins get 403, unknown matches return 404, and duplicate or closed picks return 409. The first persisted delivery locks the over, even a wide. The lock and ball commit together. Scoring conditionally replaces locked results once, so retries cannot double points.

| Predicted runs | Actual 0–5 | Actual 6–10 | Actual 11+ |
| --- | ---: | ---: | ---: |
| `0-5` | 10 | 3 | 0 |
| `6-10` | 3 | 10 | 3 |
| `11+` | 0 | 3 | 10 |

GET /api/matches/demo/leaderboard returns a leaderboard array. Example response shape

```json
{"leaderboard":[{"rank":1,"userId":"000000000000000000000001","name":"Example fan","totalPoints":13,"predictionsCount":2,"correctPredictions":1,"partialPredictions":1}]}
```

Only scored picks count. Participants waiting for their first result appear with zero points. Exact picks break points ties, then user ID ascending. Standings span the full match ID including repeated demo cycles. See [prediction transactions](ARCHITECTURE.md#prediction-transactions) for the concurrency and shortened-innings rules.

## Commentary and Ask the Match

Set GEMINI_API_KEY on the backend only, then restart it. The existing GEMINI_MODEL setting defaults to `gemini-3.1-flash-lite`. Commentary, questions and moderation share the same Gemini REST client and four-second timeout. Keep keys out of Vite variables. Enabling commentary can incur a provider request for every new delivery and additional requests for retries. Automated tests use mock responses.

### Ball commentary

Overview displays the recorded outcome immediately. A worker generates a short line separately using only that delivery. The server accepts only wording supported by the ball fields. With no key, new commentary records are marked failed and the UI shows commentary unavailable. Simulator and ball broadcasts continue.

GET /api/matches/demo/commentary?since=24&limit=20 returns stored records with seq greater than 24 in ascending order. The default cursor is 0. Page size defaults to 50 and accepts 1–100. Use nextSince to fetch the next page. A null cursor ends pagination. Example with timestamps omitted

```json
{
  "commentary": [
    {"matchId":"demo","inningsNumber":1,"seq":25,"status":"pending","model":"gemini-3.1-flash-lite","text":null}
  ],
  "nextSince": null
}
```

Completed records also arrive on the existing match socket. Example event

```json
{"type":"commentary","matchId":"demo","seq":25,"text":"Innings 1 · Sam to Ravi — no run.","createdAt":"2026-12-26T14:00:00.000Z"}
```

The sequence identifies the original ball. Only ball events advance the replay cursor. Refetch recent commentary on reconnect, including pending or failed rows that might have changed. Startup reconciliation adds failed placeholders for missing historical rows. With a Gemini key configured, the worker automatically revisits deferred failures including historical rows at most once per minute per instance. Budget for these additional calls. Clearing a large backlog can take days.

Provider failures are retried after 30 and 60 seconds. To requeue one failed record after configuring Gemini, run this example from the root with the backend running. Replace demo and 25 with the desired match and sequence.

```powershell
npm run retry:commentary -w backend -- demo 25
```

### Ask the Match

Sign in on the Ask the Match tab or POST /api/matches/:id/ask with an Authorization Bearer token. Questions must contain 1–300 characters after trimming. Example using an existing login token

```powershell
Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:5050/api/matches/demo/ask" `
  -Headers @{Authorization = "Bearer $token"} -ContentType "application/json" `
  -Body (@{question = "Who is the top scorer?"} | ConvertTo-Json)
```

The request body is `{"question":"Who is the top scorer?"}`. A response has only the answer field. For example, without batting records the result is `{"answer":"The available match data cannot answer that question."}`.

Use the suggested questions or ask about the score, overs, last ball, teams, target, match status or innings totals. The service recognizes supported question forms. Batter and bowler statistics refer to the current innings. The bowler answer identifies the latest recorded bowler. Questions about future outcomes or external cricket knowledge receive the same explicit refusal. A zero score is valid. A rate without any legal deliveries is unavailable.

The server calculates answers from MongoDB before requesting wording from Gemini. Questions and scorecard context may be sent to the provider. Keep private information out of questions. Missing credentials, timeouts or unverified wording fall back to the calculated answer. Expect HTTP 400 for invalid questions, 401 for invalid authentication, 404 for unknown matches and 429 after 10 attempts per account per minute. See [AI processing](ARCHITECTURE.md#ai-processing) for the grounding and retry design.

## Fan chat

Reading chat is public. Posting requires a JWT and successful Gemini moderation. Add GEMINI_API_KEY to the server environment or ignored backend/.env, then restart the backend. GEMINI_MODEL defaults to `gemini-3.1-flash-lite`. Use a model that supports [structured JSON responses](https://ai.google.dev/api/generate-content). Never put the key in frontend variables or source control.

Open Chat and sign in with the same account used for Predictions. Message text goes to Google for review before publication. Avoid sharing private information. Accepted messages are public and retained in MongoDB with the account ID, display name and time. The API does not share email addresses, credentials, raw model output or moderation instructions.

- POST /api/matches/:id/chat accepts `{"text":"What a brilliant six!"}` with a Bearer token. Text must contain 1–500 characters after trimming. Success returns 201 with the public message object shown inside the event below.
- GET /api/matches/:id/chat?limit=50 returns `{"messages":[],"nextBefore":null}` for an empty room. Pages are oldest first. Pass the returned non-null nextBefore as `?before=<id>&limit=50` for an older page. The limit is 1–100 and defaults to 50.
- Invalid inputs return 400, missing or invalid authentication on POST returns 401 and unknown matches return 404. Rejected messages receive 422. A sixth message within ten seconds returns 429. Pending reviews reserve capacity per user across all matches. Rejections release their slots.
- Missing keys, provider outages, invalid responses and four-second timeouts return 503. The server never publishes unchecked messages. History and live cricket remain available.

The existing match WebSocket delivers this additional event shape

```json
{
  "type": "chat",
  "matchId": "demo",
  "message": {
    "id": "000000000000000000000001",
    "userId": "000000000000000000000002",
    "userName": "Test Fan",
    "text": "What a brilliant six!",
    "createdAt": "2026-12-26T14:00:00.000Z"
  }
}
```

Chat has no ball sequence. Refresh recent history after reconnect and merge by message ID. The rate limiter and room broadcasts are local to one backend process. See [chat architecture](ARCHITECTURE.md#fan-chat) for deployment limitations.

## Live feed

Open `ws://127.0.0.1:5050/ws?matchId=demo&since=0` for the full feed. Use wss over HTTPS. Each socket subscribes to one match. Pass the last processed sequence on reconnect. The server buffers concurrent deliveries during ordered replay and drops duplicates. Example event from the demo

```json
{
  "type": "ball", "seq": 143, "matchId": "demo",
  "ball": {
    "matchId": "demo", "inningsNumber": 2, "seq": 143,
    "overNumber": 2, "ballInOver": 1, "battingTeam": "Australia",
    "striker": "T. Clarke", "nonStriker": "J. Harris", "bowler": "P. Kumar",
    "runsOffBat": 0, "extras": {"type":"no-ball","runs":1}, "totalRuns": 1,
    "isLegalDelivery": false, "isWicket": false, "wicketType": null,
    "dismissedPlayer": null, "timestamp": "2026-12-26T13:55:51.909Z"
  }
}
```

POST /api/matches/demo/simulate with an admin Bearer token requests one extra delivery. Success returns 201 with a ball object. A busy writer returns 409. Missing credentials return 401 and fans receive 403. This does not stop the timer. Database failures skip publication and the next tick retries from persisted state.

With the backend running, open a second terminal at the repository root.

```powershell
$env:LOAD_URL = "http://127.0.0.1:5050"
npm run load:ws -w backend
```

The script reads the latest sequence and connects 50 real sockets. It expects 30 new deliveries per client by default, with a 105-second deadline. LOAD_DELIVERIES accepts 1–1000. Counts follow connection order. Chat and commentary frame counts are separate from ball counts. The script exits unsuccessfully on gaps, duplicates, ordering errors, disconnects, errors or latency of 1000 ms or more. Latency starts at delivery construction before commit and ends at client receipt, so it includes database write time. Run locally to use one clock. See [replay and failure handling](ARCHITECTURE.md#live-delivery).

## Browser audit

Run `npm run qa:browser` from the repository root after npm install. Playwright uses installed Chrome by default. Set QA_BROWSER to msedge to use installed Edge. The runner builds a separate Vite bundle, starts the real backend on a temporary loopback port with an isolated MongoDB replica set and creates disposable accounts. It checks desktop and 360 × 800 mobile navigation, shared authentication, roles, prediction settlement, chat, scorecard answers, replay, commentary, highlights, offline reload and recovery. It also runs the 50-client mixed-event test. Gemini responses and speech APIs are simulated. The desktop check uses a temporary Chrome profile for installability and simulates the prompt without installing an OS application. No Atlas or live Gemini credentials are required. Expect several minutes of runtime.

## Validation and deployment

Run from the repository root after installing dependencies. Browser QA includes a separate 50-client load run.

```sh
npm test
npm run build
npm run qa:browser
```

### Production environment

Use one backend process for this version. No public deployment is included. Configure these values before starting a production build or service.

| Variable | Where | Configuration |
| --- | --- | --- |
| VITE_API_URL | Frontend build | HTTPS backend URL ending in /api. The browser derives wss on the same host at /ws. Rebuild after changing it. |
| NODE_ENV | Backend | production binds to 0.0.0.0 by default. |
| SIMULATOR_ENABLED | Backend | Defaults to true. False disables automatic and admin simulation on this process. |
| SIMULATOR_INTERVAL_MS | Backend | Defaults to 2500. Integer from 100 to 3000. Use 2500 for normal play. |
| PORT, HOST | Backend | Use the platform port. Default port 5000. HOST overrides binding, so omit a local loopback override in production. |
| FRONTEND_ORIGINS | Backend | Exact comma-separated HTTPS frontend origins without paths. Used for HTTP CORS and WebSocket upgrades. |
| TRUST_PROXY_HOPS | Backend | Optional verified proxy hop count for IP-based rate limiting. Leave unset for direct connections. |
| MONGODB_URI | Backend secret | Dedicated production database on a transaction-capable cluster. Configure restricted network access, database permissions and backups. |
| JWT_SECRET, JWT_EXPIRES_IN | Backend | Random secret of at least 32 bytes and optional duration, default 1h. |
| GEMINI_API_KEY, GEMINI_MODEL | Backend | Server-only key for moderation, commentary, summaries and answer wording. Model defaults to gemini-3.1-flash-lite. |
| ADMIN_EMAIL, ADMIN_PASSWORD | Seed process only | Set only for the administrator seed command. |

Terminate TLS at the host or trusted reverse proxy and forward WebSocket upgrades on /ws. Allow idle connections longer than the 30-second heartbeat. Check the frontend and backend URLs from the deployed origin before admitting users. GET /api/health returns exactly `{"status":"ok"}` and verifies process liveness only.

Plan for about 24 commentary requests per minute during continuous play, plus summaries, retries, moderation and supported questions. Verify provider quotas, billing limits and data policies before launch. A Gemini 429 pauses the affected worker for the reported retry delay or 60 seconds when absent. During provider outages chat fails closed, commentary and highlights may lag and supported questions can use calculated answers. Set retention and capacity policies for continuously growing match history.

One backend is sufficient. Multiple enabled processes sharing MongoDB contend for the same ten-second simulator lease. Only the owner can commit simulator deliveries. Manual steps return 409 on a standby or disabled instance. The lease protects generation only. Chat, rate limits and immediate room broadcasts are process-local. Use one instance for the full experience until those are shared.

- `npm test` runs both Node test suites. Use `npm test -w backend` for just the API. Prediction, chat and match AI tests launch isolated local MongoDB instances without the Atlas URI. Provider responses are mocked and require no Gemini key. The test helper may download MongoDB 7.0.24 on first run. Set MONGOMS_SYSTEM_BINARY to a compatible local mongod executable for offline use.
- `npm run build` creates frontend/dist. Supply VITE_API_URL at build time and deploy the output to a static host.
- `npm run preview -w frontend` previews the build locally. Add http://localhost:4173 to FRONTEND_ORIGINS for the default preview port.
- `npm start` runs the backend without file watching. Configure the deployed frontend origin and database through the environment.

### Hosting after approval

1. **MongoDB Atlas.** Use a dedicated replica set, database and database user with read/write and index creation rights for that database. Use the TLS connection string from Atlas with an explicit database name and URL-encoded credentials. Configure the [Atlas project IP access list](https://www.mongodb.com/docs/atlas/connect-to-database-deployment/) for the Render service's outbound addresses. Keep the local simulator on a separate database.
2. **Render backend.** Use the repository root and [render.yaml](render.yaml) as a [Render Blueprint](https://render.com/docs/blueprint-spec). The service installs with `npm ci --omit=dev --workspace=backend`, starts with `npm start` and checks `/api/health`. Render supplies PORT and generates JWT_SECRET on creation. Set MONGODB_URI, GEMINI_API_KEY and FRONTEND_ORIGINS privately. Use the intended Vercel production origin, for example `https://your-project.vercel.app`. Keep one web instance and no separate simulator process. Automatic redeployment is off. The free plan can sleep when idle, so allow for cold starts or choose an always-on plan for continuous play.
3. **Vercel frontend.** Use the repository root so Vite can import the shared scoring module. [vercel.json](vercel.json) supplies the [build settings](https://vercel.com/docs/project-configuration/vercel-json). Use Node 22.x, `npm ci --include=dev --workspace=frontend`, `npm run build` and output directory `frontend/dist`. Set only the public VITE_API_URL to the actual Render HTTPS address ending in `/api`, for example `https://your-api.onrender.com/api`. Rebuild after changes. Never add Gemini, Atlas, admin or JWT secrets to the frontend.
4. **Origins and transport.** Confirm FRONTEND_ORIGINS matches the final frontend scheme and hostname exactly. Add any approved preview origins individually, comma-separated. Restart the backend after changes. The client derives [WSS](https://render.com/docs/websocket) at `wss://your-api.onrender.com/ws?matchId=demo&since=0`. Both the HTTP and WebSocket endpoints use the same origin list. Set TRUST_PROXY_HOPS only after verifying the actual proxy chain.
5. **Smoke checks.** Confirm the health response, sign in, verify sequential balls and reconnect replay. Check that the HTTPS root serves `/manifest.webmanifest`, both PNG icons and a revalidated `/sw.js`. After one online visit, reload offline and verify the last-update timestamp. Restore connectivity and check fresh deliveries. Confirm live Gemini capacity separately before evaluation.

See [ARCHITECTURE.md](ARCHITECTURE.md) for boundaries and lifecycle.
