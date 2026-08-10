# APPROACH

## The problem, distilled

Everything else is scaffolding around one hard requirement: **never exceed the
per-campaign concurrency limit, even under load**, while still retrying failed
contacts and auto-completing. So the design centres on a small, single-writer
engine that is easy to reason about and easy to test.

## Architecture

Four layers, dependencies pointing downward only:

```
Presentation (React)  ->  Transport (Express + SSE)  ->  Application (CampaignService, Repository)  ->  Domain/Engine (CampaignRunner, pure transitions)
```

- **`domain/`** — pure data types and pure functions (`applyOutcome`,
  `computeStats`, `isReadyToDial`). No time, no I/O, no randomness, so the
  retry/attempt rules are trivially unit-testable.
- **`core/CampaignRunner`** — the engine. Owns the concurrency invariant, retry
  scheduling, lifecycle, and auto-completion for a single campaign.
- **`services/`** — `CampaignService` orchestrates runners and broadcasts
  changes; `CampaignRepository` is the persistence seam.
- **`api/`** — thin Express layer: REST for actions, SSE for live snapshots.

## How the concurrency guarantee holds

Node runs on a single-threaded event loop, so a **synchronous** stretch of code
cannot be interrupted. The engine exploits this: `tick()` checks and increments
the `inFlight` counter and marks a contact `dialing` **synchronously**, then
launches the async mock call *without awaiting it* inside the loop:

```
while (inFlight < maxConcurrency && a ready contact exists) {
  contact.status = "dialing";
  inFlight++;            // reserved before any await -> no interleaving
  void execute(contact); // async, not awaited
}
```

Because nothing `await`s between the check and the increment, two calls can never
claim the same slot, so `inFlight` can never exceed `maxConcurrency`. Every event
that frees or creates work (a call finishing, a retry delay elapsing, resume)
simply calls `tick()` again to top the campaign back up. This is **event-driven**
— no polling loop — so it is efficient and has no scheduling latency.

Auto-completion is a natural consequence: after each call finishes, if nothing is
in flight and no contact is still active (`pending`/`dialing`/`retryScheduled`),
the campaign marks itself `completed`.

## Testability: injected time and dialer

The engine depends on an injected `Scheduler` (clock + timers) and an injected
`mockCall`. Tests supply a `FakeScheduler` with a **virtual clock** that only
advances when told, flushing microtasks between each timer so awaited call
continuations run deterministically. This lets the tests:

- Drive 25 contacts through a limit of 3 and assert the observed peak
  concurrency is **exactly** the limit and never above it.
- Force `busy` outcomes and assert a contact is retried up to `maxAttempts` with
  the exact `retryDelayMs` boundary, then fails.
- Assert auto-completion fires precisely when all contacts are terminal.
- Assert pause stops new calls but lets in-flight ones finish; resume continues;
  stop is terminal and never auto-completes.

No real timers, no sleeps, no flakiness.

### Property-based ("fuzz") testing

On top of the hand-written scenarios, `invariant.property.test.ts` uses
`fast-check` to generate **300 random campaigns per run** (random contact
counts, concurrency limits, attempt caps, delays, call durations) and asserts
the core invariants on every one: concurrency never exceeds the limit, the
campaign always terminates, every contact ends terminal, attempts never exceed
the cap, and each contact's recorded history matches its attempts/outcomes.
Outcomes and durations are derived deterministically from a generated seed, so
any counterexample is reproducible and fast-check can shrink it to the minimal
failing case. This is the strongest evidence for the "correctness under
concurrency" criterion.

### Per-contact call history

Each contact keeps a full `history` of attempts (attempt number, outcome, start/
end time, duration), not just its latest outcome. The UI exposes this as an
expandable timeline per contact. History is an additive field, kept out of the
pure `applyOutcome` transition and appended in the runner, so it does not
complicate the core state logic.

## Key trade-offs

- **In-memory storage behind a `CampaignRepository` interface.** I deliberately
  chose an in-memory repository to keep the concurrency engine as simple as
  possible and focus on the primary evaluation criterion. The repository is
  abstracted behind an interface so SQLite or another persistence layer can be
  introduced later without changing any scheduling logic. Keeping persistence out
  of the engine also matters for correctness: an async `await db.write()` in the
  hot path would add interleaving points and make the invariant harder to reason
  about. `onChange` is fire-and-forget (returns void), so persistence/broadcast
  stays off the concurrency-critical path.
- **SSE over WebSockets.** Updates flow server → client only, which is exactly
  what SSE is for; it is less code than WebSockets and reconnects automatically.
- **Full snapshots over deltas.** Every change broadcasts the whole campaign +
  stats. Simpler and impossible to get out of sync; fine at take-home scale.
- **One runner per campaign.** Full isolation; no shared global scheduler.

## Assumptions (made explicit)

- **`answered` is the only success.** `busy`, `no-answer`, and `failed` are all
  retryable.
- **Stop is terminal.** Like pause, it lets in-flight calls run to completion and
  places no new calls, but unlike pause it cannot be resumed and does **not**
  auto-complete — a stopped campaign stays `stopped`. (The spec only defined
  pause's in-flight behaviour, so I mirrored it for stop.)
- **`maxAttempts` counts total attempts**, not retries-after-the-first. With
  `maxAttempts = 3`, a contact is dialed at most 3 times.
- Contacts are just `name` + `phone`; no dedup or phone-format validation beyond
  "non-empty".

## What I'd do with more time

- **Add `SqliteCampaignRepository`** to make persistence real, plus restart
  reconciliation (any contact left `dialing` after a crash resets to `pending`).
- **Retry backoff strategies** (exponential + jitter) instead of a fixed delay.
- **API/integration tests** hitting Express and asserting on the SSE stream, to
  complement the engine-level unit tests.
- **Retry backoff** (exponential + jitter) behind a pluggable strategy, and
  real-world constraints like calling windows and a per-minute rate limit.
- **Horizontal scale**: today one process owns all runners. A durable queue and a
  distributed concurrency limiter would be needed to run across instances.
- Small UX niceties: reconnect/backfill on SSE drop, optimistic control buttons.

## What I cut (timeboxing)

- Persistence (see above — seam is in place, implementation deferred).
- Frontend tests (the graded core is the engine; I invested test effort there).
- Auth, rate limiting, and multi-tenant concerns — out of scope for the exercise.
