# Campaign Dialing System

A simplified outbound calling campaign system. A campaign takes a list of
contacts and "calls" each one (calls are **mocked** — random duration, random
outcome), while enforcing a strict concurrency limit, retrying failed contacts,
and auto-completing when everyone reaches a final state. A live web UI lets you
create campaigns, control their lifecycle, and watch contacts move through their
states in real time.

- **Backend:** Node + Express + TypeScript. In-memory concurrency engine.
- **Frontend:** React + Vite + TypeScript. Live updates over Server-Sent Events.
- **Tests:** Vitest, focused on the concurrency engine.

See [`APPROACH.md`](./APPROACH.md) for the design, trade-offs, and reflections.

## Prerequisites

- Node.js 18+ (uses the built-in `crypto.randomUUID` and native fetch/EventSource-friendly APIs)
- npm

## Run it locally

You need **two terminals** — one for the backend, one for the frontend.

### 1. Backend (port 3001)

```bash
cd server
npm install
npm run dev
```

The API is now at `http://localhost:3001`.

### 2. Frontend (port 5173)

```bash
cd web
npm install
npm run dev
```

Open `http://localhost:5173`. The Vite dev server proxies `/api/*` (including the
SSE stream) to the backend on port 3001, so everything is same-origin in the
browser.

Then in the UI: create a campaign (a sample contact list is pre-filled), click
**start**, and watch the stats and contact table update live. Try **pause**,
**resume**, and **stop** while it runs.

## Run the tests

```bash
cd server
npm test
```

The suite covers the graded core: the concurrency invariant, retries with delay,
auto-completion, and the lifecycle controls. It also includes a **property-based
(fuzz) test** (via `fast-check`) that runs 300 random campaigns and checks the
invariants hold on every one. See `APPROACH.md` for details.

## API reference

| Method | Path                          | Description                                  |
| ------ | ----------------------------- | -------------------------------------------- |
| POST   | `/api/campaigns`              | Create a campaign (`name`, `contacts`, `config`) |
| GET    | `/api/campaigns`              | List campaigns (with stats)                  |
| GET    | `/api/campaigns/:id`          | Get one campaign snapshot (with stats)       |
| POST   | `/api/campaigns/:id/start`    | Start                                        |
| POST   | `/api/campaigns/:id/pause`    | Pause (in-flight calls finish)               |
| POST   | `/api/campaigns/:id/resume`   | Resume                                       |
| POST   | `/api/campaigns/:id/stop`     | Stop (terminal)                              |
| GET    | `/api/campaigns/:id/events`   | SSE stream of live snapshots                 |

### Create payload

```json
{
  "name": "Diwali Outreach 2026",
  "contacts": [
    { "name": "Aarav Sharma", "phone": "+91 98765 43210" },
    { "name": "Priya Iyer", "phone": "+91 91234 56789" }
  ],
  "config": {
    "maxConcurrency": 3,
    "maxAttempts": 3,
    "retryDelayMs": 3000,
    "minCallMs": 500,
    "maxCallMs": 3000
  }
}
```

`config` is optional; sensible defaults are applied and validated server-side.

## Project layout

```
server/
  src/
    domain/      # pure types + transition rules (applyOutcome, computeStats)
    core/        # CampaignRunner engine, scheduler abstraction, mock dialer
    services/    # CampaignRepository interface + in-memory impl + service/event bus
    api/         # Express routes + SSE endpoint
    testing/     # FakeScheduler (virtual clock) for deterministic tests
    index.ts     # entry point
web/
  src/           # React app (create form, controls, live dashboard)
```
