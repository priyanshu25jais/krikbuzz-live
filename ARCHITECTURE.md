# Krikbuzz Live architecture

The npm workspaces share a lockfile. Both use JavaScript ES modules and run as separate processes.

## Hosting boundaries

The proposed Vercel build runs from the repository root and publishes only frontend/dist. The public API URL determines the HTTPS and WSS host. Render runs one Node web service with a shared listener for Express and ws. Each process creates one simulator instance and starts it once after database initialization and server binding. Ownership is checked again inside each simulator delivery transaction. The lease limits database writers during restarts. Room broadcasts and rate limits remain process-local. See [production configuration](README.md#production-environment).

## System diagram

```mermaid
flowchart LR
  UI[React dashboard] -->|HTTP| API[Express and JWT middleware]
  UI <-->|WebSocket| Hub[ws match rooms]
  API --> Services[Match and fan services]
  Simulator[Demo simulator] --> Services
  Services <-->|Transactions and queries| DB[(MongoDB replica set)]
  Services -->|Committed balls and chat| Hub
  Hub -->|Replay| DB
  Worker[Commentary worker] <-->|Lease and save| DB
  Worker -->|Completed lines| Hub
  Worker --> Gemini
  Summary[Innings summary worker] <-->|Facts and leases| DB
  Summary --> Gemini
  Summary -->|Completed summaries| Hub
  Services -->|Moderation and question wording| Gemini
```

## Browser

Vite builds React and processes Tailwind through its Vite plugin. The dashboard requests GET /api/matches/demo?scope=cycle for a single active-cycle snapshot containing match details, score and balls. This avoids two full-history reads on startup. Default match and ball responses retain their original contracts. The browser subscribes from the final returned sequence, keeps the latest two innings, shares the pure scoring module with the server and shows the latest twelve deliveries. Duplicates are ignored. A gap forces reconnect using the last contiguous sequence. Retry delay grows to 15 seconds.

## API

`src/app.js` creates the Express application without opening sockets or connecting to MongoDB. Tests start this application on an ephemeral loopback port.

Requests pass through CORS and JSON parsing before reaching the router mounted at /api. The health controller handles GET /api/health. Unknown routes return JSON with status 404. Central error middleware keeps stack traces out of responses.

`src/server.js` connects through `config/database.js` before listening. Startup failures set a nonzero exit code. SIGINT and SIGTERM stop incoming HTTP requests, drain connections and disconnect Mongoose. A ten-second deadline bounds shutdown. Health reports HTTP liveness only and does not query MongoDB.

## Authentication

The User model hashes passwords on save. Use document saves for password changes because query updates bypass save hooks. Startup waits for the unique email index. JWT middleware checks the signature and expiration and reloads the current profile before role checks. Deleted accounts and stale role claims require authentication again.

Signup and login have separate per-IP, per-process limits of 10 and 20 attempts per 15 minutes. TRUST_PROXY_HOPS defaults to no proxy trust. Configure it only when all inbound paths traverse the specified trusted proxies. Multiple replicas need a shared rate-limit store for global enforcement.

HTTP CORS and WebSocket upgrades use the same FRONTEND_ORIGINS list. A browser upgrade from another origin receives 403 before a database lookup. Native clients without an Origin header can subscribe to the public feed. Origin checks do not replace authentication. Protected writes still require the existing JWT and role checks.

## Cricket storage

Match stores a unique string matchId, title, teamA, teamB, venue, status (upcoming, live or completed), currentInnings, innings, createdAt and updatedAt. Each innings descriptor has a distinct positive inningsNumber and a battingTeam matching one of the teams. The active innings must exist. The internal lastSeq starts at 0 and is excluded from normal reads.

Ball stores matchId, inningsNumber, seq, zero-based overNumber, ballInOver (1–6), battingTeam, striker, nonStriker, bowler, runsOffBat, extras, totalRuns, isLegalDelivery, isWicket, wicketType, dismissedPlayer and timestamp. Positions refer to the next legal ball slot, so illegal events can repeat a position. All counts are safe integers. Validation derives totalRuns and isLegalDelivery before save.

Use recordDelivery(matchId, delivery) for future writes. The caller supplies the innings, position, players and outcome. A transaction increments lastSeq on the active match, derives the batting team and saves the delivery in the same session. Concurrent writers contend on that match document. Transaction retries can allocate a new sequence after a write conflict. A failed insert rolls back the increment. This requires a replica set or sharded deployment such as Atlas. The unique compound index (matchId, seq) enforces uniqueness and supports ordered cursor queries. Never reset seq between innings or allocate it from the delivery count.

Startup waits for indexes and inserts missing demo metadata. Only admins can trigger a simulation step. Clients cannot supply delivery fields.

## Prediction transactions

Prediction stores matchId, userId (a User ObjectId), positive inningsNumber, zero-based overNumber (0–19), bucket, status, actualRuns, pointsAwarded and timestamps. The unique index (matchId, userId, inningsNumber, overNumber) rejects competing inserts. A second index (matchId, inningsNumber, overNumber, status) supports settlement. A third (matchId, status, userId, pointsAwarded) supports the match standings scan.

POST /api/matches/:id/predictions requires verifyJWT and the fan role. The controller maps innings and over to inningsNumber and overNumber, preserving the legacy names and rejecting conflicts. Within a transaction the service increments a private predictionRevision on Match before reading persisted balls. This forces a write conflict with the delivery allocator on the same document, even when no prediction exists yet. A read-only check followed by an insert would leave a race.

- If submission commits first, the delivery transaction sees that open record and locks it before commit.
- If the ball commits first, a conflicting submission retries against fresh history and returns 409. Duplicate key errors also map to 409.
- Ball slot 1 locks all open picks for the over, including when the first delivery is illegal. Repeated slot 1 events cannot relock scored rows.

The simulator and prediction service share inningsProgress. A sixth legal ball or an innings-ending delivery settles the over in the ball transaction. The simulator reuses the append-only cycle records it read for the delivery when the conditional match update succeeds and the last sequence is the immediate predecessor. Other writers read history inside the transaction. Sum stored totalRuns for that innings and over, including all extras. A shortened final over scores its actual deliveries. Any later unplayed overs close as locked with null results, outside all scored counts. A settlement failure rolls back sequence allocation and delivery insertion, preventing publication.

Bucket order is 0-5, 6-10, 11+. Distances 0, 1 and 2 earn 10, 3 and 0 points respectively. Each conditional update matches locked rows only, sets final values and transitions to scored. Replaying settlement leaves previous results unchanged. No separate balance is incremented.

GET /api/matches/:id/leaderboard aggregates match participants, counts scored picks and sums their stored points. It joins only the user name and ID. Ranking uses descending points, descending exact hits and ascending user ID. Users who never participated are omitted. GET /api/matches/:id/predictions supplements the public predictionWindow with the authenticated caller's latest 40 picks. The dashboard refreshes on submission, live over boundaries, innings changes and connection state changes. The server rechecks all eligibility even if a displayed window is stale.

## AI processing

The backend shares a Gemini generateContent transport across moderation, commentary and questions. It reads GEMINI_API_KEY and GEMINI_MODEL, uses a four-second abort signal, rejects incomplete output and keeps provider payloads out of logs. Each caller applies its own validation and failure policy.

### Delivery lifecycle

The delivery transaction inserts one Commentary with matchId, inningsNumber, seq, text, status, model and timestamps alongside the ball. The unique (matchId, seq) index prevents duplicates. A rollback removes both writes. The simulator sends the committed ball before waking the worker. Only database work occurs inside the delivery transaction. No provider call is awaited by the simulator.

The worker accepts at most two active jobs per process and retains no in-memory waiting list. MongoDB stores attempts and availableAt. An atomic findOneAndUpdate claims a due record, increments attempts and leases it for 30 seconds. A conditional write checks the same attempt and pending status to fence late results. A crashed job can be claimed again after expiry. Provider execution can repeat after a crash, but only one completion can win. Completed records never reenter automatic processing.

Live wakeups prefer the newest unattempted delivery. The recovery sweep runs every two seconds, retains at most 100 waiting jobs after trimming and admits one recovery task at a time so retries cannot occupy both slots. Failed calls become eligible after 30 and 60 seconds. A provider 429 pauses further background claims for the reported delay or 60 seconds. This cooldown is process-local. Without credentials new records start failed. Startup checks old deliveries in batches of 100 and performs insert-only upserts for missing records.

Exhausted, trimmed and historical failures remain in MongoDB with null availableAt. Once per minute a configured worker gives priority to the oldest such row untouched for at least a minute, indexed by status, availableAt, updatedAt and _id. It uses the same atomic lease. A failure moves that row to the back. This bounds additional provider spending while allowing automatic recovery. Sustained quota exhaustion or a backlog growing faster than recovery will delay completion. Operators can also requeue one row as described in README.md.

Commentary generation receives the persisted delivery only. The server derives several permissible one-line descriptions from batter, bowler, innings, bat runs, extras and dismissal fields. The Gemini JSON schema constrains wording and a separate exact comparison rejects unsupported prose, including inferred shots or milestones. Only the successful conditional database update triggers the match-room event `{type:"commentary",matchId,seq,text,createdAt}`.

GET /api/matches/:id/commentary accepts an exclusive since and a bounded limit. It returns commentary and nextSince. Sequence order is delivery order even when generation finishes out of order. React merges the recent history window and socket results by (matchId, seq), retaining at most 100 entries. Completed lines survive stale pending responses. The dashboard refreshes on connection and checks every eight seconds while visible delivery lines remain unresolved. Unchanged rows preserve state identity. Neither chat nor commentary uses the ball replay buffer.

### Grounded match questions

POST /api/matches/:id/ask uses the existing JWT and match lookup middleware. The per-user, per-process limit is ten requests per minute. Validation caps questions at 300 characters. The response is `{"answer":"..."}`.

1. Retrieve the active T20 cycle and calculate each innings with the shared scoreboard service. Build team and status context, innings totals, current runs, wickets, overs, legal balls, run rate, batting and bowling rows, tied top scorers and the latest six deliveries. Earlier cycles do not contribute. An empty batting list cannot identify a leader. Run rate is null until a legal ball exists.
2. Match the whole question to a supported intent. Form grounded sentences directly from those facts. If no intent or supporting data exists, return a refusal without calling Gemini. Otherwise pass the question and facts to Gemini with a constrained response schema. Only exact server-approved sentences or the refusal can be returned. Unexpected output, invented names or numbers, missing configuration and provider failures use a deterministic answer from the same facts. The service never passes arbitrary model prose to the client.

This deliberately limits paraphrase coverage. Scorecard answers describe the retrieved snapshot and can become stale as play advances. The sample dashboard does not label a fallback as a verified live provider response.

## Fan chat

Chat stores matchId, userId (User ObjectId), userName at publication, trimmed text (1–500 UTF-16 code units), moderationStatus and createdAt. The schema permits only accepted messages. The index on (matchId, moderationStatus, createdAt descending, _id descending) supports room history. GET /api/matches/:id/chat resolves the optional before ID inside the same accepted room, takes older rows by timestamp and ID, and reverses each page for chronological display. The public projection contains only id, userId, userName, text and createdAt.

POST /api/matches/:id/chat verifies the JWT, reloads the user profile, checks the match and validates text locally. The backend derives identity from the verified profile. It reserves one slot synchronously before awaiting moderation. A per-user map tracks pending requests and successful writes over the last 10 seconds using a monotonic clock. Pending plus recent successes cannot exceed five. Success starts a full ten-second window at write acknowledgment. Validation, rejection, provider failure and failed inserts consume no accepted-message quota. Expired entries are pruned on access and by cleanup timers. Restarts clear this state. Multiple instances require shared atomic rate limiting and cross-process chat fanout.

The server sends only message text as untrusted user content alongside separate classification instructions to Gemini generateContent. A four-second deadline covers the request and response. A complete structured accept decision permits insertion. Explicit rejections and content safety blocks return 422. Missing configuration, provider errors, incomplete generations or invalid JSON fail closed with 503. No unreviewed fallback exists. Application code does not log prompts, keys, message text or model responses. Automated moderation can make mistakes. Review provider data-handling requirements before deployment.

After MongoDB acknowledges a write, the Express app emits a local chat event to the native ws hub. It serializes { type: "chat", matchId, message } once for the room and checks socket state and backpressure. Chat bypasses the ball cursor, replay map and sequence allocator. Delivery is best effort. The React client merges the POST result, socket events and the latest history page by ID, orders by timestamp and ID, renders plain text and retains at most 150 messages. Opening Chat or reconnecting refreshes history. Longer gaps can be retrieved with the history cursor. See README.md for JSON examples.

## Live delivery

The HTTP server accepts ws upgrades on /ws?matchId=demo&since=4. The cursor defaults to 0. Malformed subscriptions get HTTP 400, absent matches 404 and capacity failures 503. An event has type "ball", matchId, seq and a ball object containing the persisted delivery with the same matchId and seq. See README.md for a full example.

1. Register the socket in its match room before querying history. Initialize its cursor from since and mark it replaying.
2. Query ascending pages of up to 128 records strictly after the cursor. Concurrent broadcasts enter a sequence-keyed map. Only consecutive replay rows advance the cursor during this phase.
3. After the last page, synchronously switch to live mode and flush contiguous buffered events. Ignore any sequence already sent. Never send beyond a gap. The client reconnects from the last event it actually processed.
4. Live publication serializes a committed delivery once per match. Every 750 ms a shared query per active room checks for missed commits from the lowest live cursor. This also recovers a failed broadcast or commit by another process. Failed reads retry on later sweeps. A failed initial replay closes with 1011.

The hub caps pending upgrades plus connections at 500, buffered events at 512 per socket and outgoing backpressure at 512 KiB. It terminates slow clients so they can resume from storage. Ping every 30 seconds checks for a pong before the next heartbeat. Disconnects release subscriptions and empty rooms. Shutdown stops upgrades, closes sockets, stops the timer and waits for the active write.

## Simulator

One immediate tick and a configurable interval (2500 ms default) share a single-flight guard with manual steps. A busy automatic tick is skipped. Each step reads the current cycle using the matchId, inningsNumber, seq index. It reconstructs strike, bowler and over from saved deliveries. Odd completed runs and the end of an over each swap strike. The penalty on an illegal delivery does not change ends.

Enabled instances atomically acquire or renew a ten-second Match lease using a random owner ID and MongoDB time. The transaction checks owner, unexpired lease and observed sequence again before allocating a ball. Shutdown releases only the caller's lease. After a crash, another instance can claim it on the first tick after expiration. The normal cadence is best effort during failover and database stalls. Disabled instances never claim ownership.

## Offline and speech boundaries

Vite hashes production assets into a versioned shell cache. Activation removes older Krikbuzz shell caches. Only exact local static GETs participate. API responses, authenticated requests and mutations bypass the worker. The page saves an allowlist of public match and delivery fields to a versioned localStorage key after snapshots and contiguous ball events. Cold offline loads use this snapshot until HTTP succeeds again. The saved cursor never initializes live replay. Running tabs retain the last contiguous cursor for reconnects. React memoizes score and prediction calculations by delivery inputs.

Voice capture requires on-device recognition. Unsupported or denied speech leaves the authenticated text form available. Only question text reaches the API. Synthesis plays the returned answer and stops on request or component teardown.

## Completed innings

An independent ten-second sweep checks MongoDB for completed innings using inningsProgress (120 legal balls, ten wickets or a successful chase). It reconciles one missing result per match per sweep, including restart gaps. A unique matchId and inningsNumber pair identifies each summary. Top runs break ties by fewer balls faced. Bowling ranks wickets then fewer runs conceded. Remaining ties use first appearance.

One due job per sweep receives a 30-second lease. Conditional saves check attempt and status. Gemini selects a validated phrasing for each of score, batting and bowling. Failed requests back off from 30 seconds to 15 minutes and respect longer quota delays. Only saved completed rows reach the room. Overview recovers on mount and reconnect and retries unresolved history every 20 seconds.

Innings end at 120 legal balls, ten wickets or a successful chase. Odd innings start a cycle and even innings chase. The first delivery of the next innings atomically appends its descriptor, changes currentInnings and increments lastSeq. The transaction compares the observed sequence and innings to reject stale state. No history is erased. Failed writes publish nothing. Publication occurs only after commit. Timer cadence is best effort during database stalls.

## Scoring

The pure scoreboard service groups deliveries by inningsNumber. It identifies players by name within an innings. Each player's name must therefore be distinct within their team.

| extras.type | extras.runs | Legal | Charged to bowler beyond bat runs |
| --- | --- | --- | --- |
| none | 0 | yes | 0 |
| wide | All wide runs including penalty | no | All wide runs |
| no-ball | 1 | no | 1 |
| bye or leg-bye | All bye runs | yes | 0 |
| no-ball+bye or no-ball+leg-bye | 1 plus bye runs | no | 1 |

Team runs sum runsOffBat + extras.runs. Batter runs include only runsOffBat. Balls faced exclude wides and include no-balls. Each isWicket adds one team wicket. Bowled, caught, lbw, stumped and hit-wicket credit the bowler. A run-out does not.

For N legal balls, display floor(N / 6) followed by a dot and N modulo 6. Seven legal balls display as "1.1". Overs are never used as decimal quantities. Run rate is round(6 × runs / N, 2), or 0 when N is zero.

GET /api/matches returns { "matches": [...] }. GET /api/matches/demo includes one scoreboard row per declared innings, even before play. GET /api/matches/demo/balls?since=7 returns { "balls": [] } if no sequence exceeds 7. Both scoreboard endpoints recompute from stored deliveries on each read. See README.md for complete request examples.
