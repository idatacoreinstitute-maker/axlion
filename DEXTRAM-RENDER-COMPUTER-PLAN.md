# Dextram Render Computer — Design (plan only, 2026-12-16)

Dextram 3.2 (Qwen coder) gets a small always-available "computer" on the
existing free Render service. No new service, no card, no shell.

## Reality check (free limits)
- Existing `neoi-runner` (render.yaml): free web service, **0.1 CPU / 512MB**,
  750 instance-hours/month, sleeps after 15 min idle, ~1 min wake.
- Ephemeral disk: anything written vanishes on sleep/redeploy. State must
  live in Supabase (already true for Neoi jobs/files/audit).
- One service only: adding a second free service shares the same 750h pool
  and both would sleep — extend `neoi-runner`, don't fork it.
- 0.1 CPU = code *checking*, not code *running* heavy builds. No npm install,
  no compilation of big projects, no browser/Chromium (512MB won't hold it).

## Design: Dextram lane on the existing runner
Reuse the proven pattern: propose → Afraz Approve/Reject → runner claims →
allowlisted executor → text output + audit hash. Dextram (Qwen via Groq)
proposes jobs from chat/cluster; it never executes directly.

### Allowlist (new tools, all text-in/text-out, capped)
| Tool | What | Caps |
|---|---|---|
| `code.check` | Syntax/lint check of a snippet (node --check style parse, JSON/TS-lite) | ≤50KB source, 10s |
| `code.run` | Sandboxed JS eval, no fs/net/process (same banned-pattern sandbox as custom Neois) | 5s, 6KB output |
| `code.test` | Run a small test file against a snippet, report pass/fail lines | ≤100KB total, 20s |
| `code.format` | Deterministic format/indent fix, returns diff summary | ≤50KB |
| `repo.read` | Fetch a public GitHub raw file for review (SSRF-guarded like web.fetch) | ≤200KB, text only |

Explicitly NOT allowed: shell/exec, package installs, filesystem writes
outside job scratch, network except repo.read allowlist, secrets/env access,
git push (pushes stay Afraz-approved via existing flow), long jobs >60s
(those belong to Lightning heavy lane).

### Approval
- Every Dextram job = pending approval card (tool, code preview, caps).
- Auto-approve option ONLY for `code.check`/`code.format` (read-only,
  deterministic), default off, Afraz toggles in Settings.
- Reject = job dies, audit entry kept. No silent retries.

### Wiring (build estimate: small)
1. `shared/neoiCloud.mjs`: add 5 tools to allowlist executor + caps + tests.
2. `runner/neoi-runner/server.mjs`: claim Dextram lane alongside web/text
   lane; same `NEOI_RUNNER_TOKEN` auth; healthz lists new tools.
3. Chat/cluster: Dextram tool-call proposes job, result returns as text.
4. UI: job cards reuse NeoiCloud queue; label "Dextram computer (Render)".
5. Quota/status: runner health + monthly-hours estimate in /api/quota
   (honest unknown if Render exposes no usage API — it doesn't).

### Deploy
- No new Render service: push to axlion repo → Render auto-deploys
  `neoi-runner` from blueprint. Env unchanged (AXLION_BASE_URL,
  NEOI_RUNNER_TOKEN already set).
- Verify: /healthz shows tools, one approved code.check end-to-end,
  one rejected job, sleep/wake timing measured honestly.

## Honest limits to state in UI
- "Dextram computer: 0.1 CPU / 512MB free Render, sleeps when idle
  (~1 min wake), no disk, snippets only — big builds go to Lightning."
- First job after idle will feel slow; that's the free tier, not a bug.

## Decision needed from Afraz
Approve building the 5-tool allowlist above (local first, tests, ask
before push), or trim/extend the tool list first.
