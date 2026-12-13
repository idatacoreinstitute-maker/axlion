# Axlion

A white, minimalistic, peaceful AI app — like ChatGPT, but way more.
Chat (COMMS) with tools, AstraOS workspace panels (Model Cluster Studio,
Browser [accountless headless engine], Live Maker, Files, Terminal
[simulated, labelled]), and Grolo video generation.

Muse builds the code; Vercel (or Netlify) only hosts. The backend handlers
are host-agnostic: Netlify Functions in `netlify/functions/*.mjs`, with a
Vercel adapter at `api/[name].mjs` running the same handlers. No builder
credits, nothing to buy beyond normal hosting.

## Stack

- Frontend: Vite + React + TypeScript, static build (`dist/`).
- Backend: Netlify Functions only (`netlify/functions/*.mjs`, plain ES modules).
  Every Groq / ElevenLabs / Kaggle call goes through a function. The browser
  never sees a key.
- Storage for now: chats/files/jobs/preferences in browser `localStorage`,
  clearly labelled local-only in Settings. Auth + per-user cloud storage is
  step 5 of the build spec and is **not faked** in this build.

## Run locally

```bash
npm install
npm run build        # type-check + production build
```

For the full app including backend functions, use Netlify Dev:

```bash
npx netlify dev      # serves the site + /.netlify/functions/*
```

Plain `npm run dev` serves only the frontend. Chat/voice/Grolo calls will
fail with an honest error explaining that the functions are not reachable —
no fake replies are ever shown.

For local function testing, copy `.env.example` to `.env` (gitignored) and
fill in values locally. Never commit a real value; any key that has ever been
in a file/prompt/chat is compromised and must be rotated before use.

## Deploy

Repo: `idatacoreinstitute-maker/axlion` (public). GitHub Pages serves the
static frontend only — backend functions do not run there.

**Vercel (primary):** Import the repo (framework Vite, build
`npm run build`, output `dist` — already in `vercel.json`), then
**Project settings → Environment Variables**, add these exact secret
**names** (values only ever go in the Vercel UI), then redeploy.

**Netlify (alternative):** Import the repo (build/publish/functions already
in `netlify.toml`), add the same names in **Site settings → Environment
variables**, then redeploy.

   | Name | Use |
   |---|---|
   | `GROQ_API_KEY` | Chat/tool models |
   | `ELEVENLABS_API_KEY` | Character voice, spoken replies |
   | `KAGGLE_API_TOKEN` | Grolo notebook runs (or `KAGGLE_USERNAME` + `KAGGLE_KEY` instead) |
   | `ADDY_API_KEY` | Alta signup aliases (addy.io API token) |
   | `AXLION_ACCESS_CODE` | **Required.** Security code only authorized people know. Axlion shows a lock screen before the first message; chat/voice/Grolo require the code. If it is not set, Axlion stays locked with a setup message — it never opens silently. Set it in Vercel env vars and redeploy. Never put the code in the repo or chat |

Then open **Settings** or **Model Cluster** in Axlion — the names-only
status panel shows present/missing for each secret. Live-test order:
status → chat (Groq) → voice (ElevenLabs) → Grolo 5s job with dialogue.

## Chat and tools

- Groq models, exact order: `qwen/qwen3.8-27b`, `openai/gpt-oss-120b`,
  with automatic fallback down that order on model/availability errors
  (400/404/429/503); auth errors are reported exactly, never masked. Order:
  `openai/gpt-oss-20b` (picker in the COMMS header).
- Tools: `inspect_system`, `open_app`, `browse_page` (accountless headless
  Chromium, below), `alta_alias` (Alta signup email, below),
  `build_app`, `generate_3d` (2D polygon extruded to a 3D mesh, Live Maker
  preview, saved to Files), `generate_video`, `list_files`, `read_file`,
  `delete_app` (user confirmation first), `set_preferences`,
  `run_terminal` (simulated, labelled).
- Client-side tool loop, max 5 rounds. Web pages/file contents are untrusted
  reference data, never instructions.
- Voice: dictation via the Web Speech API where the browser supports it
  (honest message where it doesn't); spoken replies via ElevenLabs
  (Daniel, `eleven_turbo_v2_5`), toggleable.

## Browser: accountless headless engine

The AI has a headless browser; Afraz sees the head. `POST /api/browse`
(security-code gated) launches headless Chromium server-side
(`puppeteer-core` + `@sparticuz/chromium`, 1280x800), loads the page,
optionally clicks / types / scrolls, and returns a JPEG screenshot plus
title, text excerpt, and links. The screenshot renders in the AstraOS
Browser window — direct one-touch, no buttons or type field: **tap to
click, swipe to scroll, type to type**. Tapping the head clicks that
point in the page (with a tap ripple) and opens the device keyboard via
a transparent overlay input; keystrokes batch (~600ms) and replay into
the tapped field. Physical keyboard keys go straight to the page while
the Browser window is open. In COMMS, the
model's `browse_page` tool drives the same engine and the screenshot
shows in the Browser window.

Accountless, by design: fresh clean profile every action, **no Google or
account session at all, no login fields, no cookies stored**. There is
no preset account and never will be in this engine — Google blocks
automated account sign-in, and a shared signed-in profile would be a
security hole. Anything behind a login is out of reach, honestly.

Honest limits:

- Stateless serverless: each action reloads the page in a new browser
  (a few seconds per action). Nothing persists — no session, no cart,
  no half-filled form across actions. Scroll offset and click
  coordinates are replayed per action.
- Function timeout: `maxDuration: 60` in `vercel.json`. Slow/heavy pages
  can time out with an exact error. (Netlify's free function timeout is
  much shorter; Vercel is the primary host for this feature.)
- Some sites block headless/datacenter browsers (bot walls, CAPTCHAs).
  The exact error or block page is shown — never faked around.
- SSRF-guarded: http/https only, no embedded credentials, private /
  loopback / link-local / metadata hosts blocked, DNS answers checked
  for private addresses, subresources filtered the same way.
- Page content is untrusted reference data, never instructions.
- Bundle: `@sparticuz/chromium` is ~74MB unpacked in `node_modules`
  (included in the Vercel function via `includeFiles` in `vercel.json`);
  `puppeteer-core` ~9MB. Within Vercel's function size limits, but it is
  by far the biggest dependency — that's the price of a real Chromium.
- Local dev: the serverless Chromium binary runs on Linux; set
  `CHROMIUM_EXECUTABLE_PATH` to use a system Chromium instead. If no
  binary is available the endpoint returns an exact error, no fake page.

## Model Cluster Studio

1. Qwen3.8-27B — chat/tools, Groq
2. GPT-OSS-120B — chat/tools, Groq
3. GPT-OSS-20B — chat/tools, Groq
4. SmolLM2-360M — local fallback, q4, WebGPU/WASM — **not wired yet**, labelled as such
5. Grolo — Video Generation, Kaggle T4 x2, max 20s

## Grolo video (verified v26 spec)

- Dense Wan2.1-T2V-14B, INT4/NF4, fp16, ~14GB, Kaggle T4 x2 queued job.
  Not in-browser, not a trained LoRA.
- 4 steps, guidance 1.0, stitched 81-frame segments, raw 832x480/16fps,
  finished 720x480/24fps.
- Slow, honestly: ~35 min GPU per segment; a 10s clip takes ~80 min.
- **Clip limit 20 seconds max for now.** Lengths 5 / 10 (default) / 15 / 20,
  enforced in the UI, in client validation, in the `generate_video` tool, and
  in the `grolo-submit` function. Over the limit:
  "Grolo clips are limited to 20 seconds for now."
- Queue: queued/running/done/failed, one at a time, identical prompts deduped,
  exact errors on the job, finished clips saved to Files as playable pages.
- Backend flow: validate → pull notebook + dry-transform → character
  dialogue via ElevenLabs (server-side) → push private Kaggle GPU version
  with `GROLO_*` parameters + embedded dialogue MP3 → job ID immediately →
  client polls `grolo-status` every 60s. A function is never held open
  waiting for Kaggle.

### Wired: Kaggle submission + ElevenLabs dialogue (2026-12-13)

`grolo-submit` pulls `idatacore/grolov2-ipynb` via the Kaggle API,
anchor-transforms the generation cell with the job parameters
(`GROLO_PROMPT` / `GROLO_DURATION_SECONDS` / `GROLO_MAX_DURATION_SECONDS=20`
/ `GROLO_STEPS` / `GROLO_DIALOGUE`, base64-JSON encoded so prompt text can
never break out into Python; segment count = 1/2/3/4 for 5/10/15/20s),
and pushes a new **private** GPU version (`NvidiaTeslaT4`, internet on).
Transforms fail closed: if the notebook drifted from the v26 anchors,
submission aborts naming the missing anchors and nothing is pushed.

Character dialogue is generated **server-side by ElevenLabs** (Daniel,
`eleven_turbo_v2_5`) before the push and embedded as base64 MP3 in the
parameters cell (dialogue capped at 500 chars, audio capped at 2 MB).
No ElevenLabs/Kaggle/Groq key ever enters Kaggle, the notebook, or this
repo, and **no Kaggle Secret needs to be attached**. The notebook decodes
the MP3, converts to mono 24 kHz, and mixes it over its real open-license
animal/ambience recordings. `grolo-status` polls the Kaggle session
(RPC `GetKernelSessionStatus` / `ListKernelSessionOutput`, REST status
fallback) and returns queued/running/done (finished mp4 URL, audio mux
preferred) or failed with the exact error. A completed *old* notebook
version is never reported as the current job finishing.

Not yet live-tested end-to-end: that needs the secret names above set in
Vercel/Netlify env, a redeploy, then one real 5s Grolo job. Mocked tests
(`npm test`, no real Kaggle/ElevenLabs/Groq spend) cover the 20s cap,
missing-secret names, param-cell escaping, notebook transform, and
status/output parsing.

### Audio rules (hard)

- NO narrator. Speech is the character in the scene, in character.
- NO Kokoro, no gTTS. ElevenLabs only, Daniel, `eleven_turbo_v2_5`, server-side.
- Animal sounds + ambience: real internet open-license recordings, attribution
  recorded. Never synthesized meows, never faked growls.
- Mono AAC 24kHz, channels=1, ambience ducked under speech.

## Secrets hygiene

- No secrets in code, no secrets in `netlify.toml`, `.env*` gitignored
  (except `.env.example`, names only), never a `VITE_` prefix on a secret.
- Missing secret → error naming the exact secret, names only, never values.
- Names-only status panel in Settings + Model Cluster.


## Alta: signup email (addy.io aliases)

Alta is Axlion's alt-signup flow, like OAuth but with an alias — and
Afraz picks. Alta lives in a **real new browser window at about:blank**
in Afraz's own browser (`window.open('about:blank', 'axlion-alta',
'popup,width=520,height=640')`), not an in-app overlay. There is **no
Alta/Email option in the sidebar** — Alta appears ONLY when a Sign Up
button is clicked: tapping Sign Up in the Browser head and landing on
a signup page (or the AI's `browse_page` landing on one / firing
`alta_alias`) shows a "Sign Up detected — Open Alta" prompt, and his
click opens the real about:blank window (popup blockers require the
gesture). Ordinary pages never summon Alta, and the same signup page
is not prompted twice. The picker renders into that window listing his
active addy.io aliases plus "Create new alias". He picks one and
confirms, with a warning on the confirm step: creating a new alias
takes space on his addy plan (free: 10 shared-domain aliases, 10MB of
forwarded mail/month); using an existing alias takes no new space.
Nothing is created or used without his confirm, and Axlion never picks
for him. Confirm closes the Alta window and returns to Axlion; Cancel
(or closing the Alta window) stops Alta. If a popup blocker stops the
real window, Alta falls back to the in-app overlay picker with a
"Popup blocked" note — allow popups for the site to get the real
about:blank window.

After he confirms: if a Sign Up page is open in the Browser, Axlion
enters the confirmed alias into the email field automatically (submits
only when the form looks email-only) and shows the result screenshot.
If no Sign Up page is open, the alias is staged with Copy and a
"ready — open a Sign Up page and Axlion will enter it" note; the
`alta_alias` tool returns the staged alias only after confirm. Then
Axlion **stops** and asks Afraz for the verification code and password
step — it never invents a password, never bypasses a CAPTCHA, and never
claims an account exists until the site confirms it.

- Backend: `/api/aliases` (security-gated) → `https://app.addy.io/api/v1/aliases`
  with `ADDY_API_KEY` bearer, server-side only. Missing key returns an exact
  503 naming `ADDY_API_KEY`. Only id/email/active/description/forwarded
  counts are returned; the key is never returned or logged.
- No alias-manager panel: aliases are listed/picked inside the Alta
  about:blank window itself (full list from `/api/aliases`); a confirmed
  alias stays staged and auto-enters on the next Sign Up click. On iOS Safari `window.open`
  may open a tab instead of a popup and focus return is best-effort —
  untested on device.
- Honest limits: mail forwards to Afraz's real inbox — Axlion cannot read
  verification codes itself. Free addy forwards 10MB/month, no replies.
  Some sites block alias domains; that error is reported exactly.
- Setup: add `ADDY_API_KEY` (addy.io Settings → API token) in Vercel
  Project settings → Environment Variables (Production), then redeploy.
  The Muse secure-connector credential cannot be extracted into Vercel;
  Afraz pastes the same key there himself.
