# Axlion

A white, minimalistic, peaceful AI app — like ChatGPT, but way more.
Chat (COMMS) with tools, and **AstraOS** — one sidebar button that
boots the **real Linux desktop** fullscreen (Alpine 3.25 with a
Windows 11-feel Xfce shell inside the guest; Afraz correction
2026-12-13: Linux IS the OS, not an app in a web shell). Axlion
feature apps (Ironits, Animatus, Self-Heal, Arkons, Live
Maker, Browser, Terminal, App Store, MiniCAD 3D, Files, Settings)
are desktop icons inside AstraOS and fullscreen deep links
(`?app=<name>`). Plus Grolo video generation.

**Chat basics:** rename/search/pin chats, copy a message, **Stop
generating** (composer button while a reply is in flight — aborts
the model request; a tool already mid-run finishes that one tool,
then generation stops before the next round), **Edit** a user
message and resend (later messages are removed, as the editor
warns), and **Regenerate** the last reply. Edit/regenerate keep
the display list and the api history in sync, and a stopped chat
never carries dangling tool calls into the next send.

**Token-saver (2026-12-21):** chat sends a short core system prompt
plus only the feature sections/tool schemas matching recent user text
(was ~6.4k prompt+tool tokens every call), last 12 messages verbatim
plus a rolling summary of older turns, output/thinking caps by tier
and difficulty (easy stops early), and a safe exact-repeat cache for
impersonal questions only. Measured on a sample 41-message chat:
7,453 -> 1,566 input tokens (-79%); short chat 6,443 -> 962 (-85%).
**Dextram websites:** Dextram chat calls try the Cloudflare Workers AI
route first (same route as Ironits, fallback chain preserved), and a
Dextram website reply gets a Publish button using the same Cloudflare
Pages route as Ironits — approval tap first, free `name.pages.dev`,
live-verified, exact step errors. Nothing publishes by itself.

## AstraOS (real Linux, Win11 shell inside)

The sidebar is minimal: New chat, chats, and **one AstraOS button**
(the Self-Heal pending badge sits on it). Clicking AstraOS boots
Alpine Linux **fullscreen** — no web OS shell, no window chrome.
Minimal overlay only: back to chat, power, internet mode
(Public relay / Fetch proxy / Off), serial terminal toggle, status.
Boot auto-starts on tap; the boot screen states the download size
and first-boot cost honestly. Leaving to chat keeps the guest
mounted hidden so it survives the trip.

**Inside the guest** is the Windows 11 feel: centered bottom
taskbar (Start/Whisker menu, dock, Browser/App Store/Files/Terminal
launchers, tray + clock), AstraOS bloom wallpaper, desktop icons.
Desktop icons: Animatus, MiniCAD 3D, Arkons, Self-Heal, Live Maker,
Ironits (these open `https://axlion.vercel.app/?app=<name>`
fullscreen in Lite Browser (reader engine, no JS — deep links show text; use Axlion Browser panel for full web); the Axlion security code gate applies),
plus native Browser, App Store, Terminal, Files, Settings.

**Deep links:** `?app=animatus|minicad|neois|selfheal|appstore|
browser|terminal|files|settings|cluster|livemaker` opens that app
fullscreen with back-to-chat; `?app=astraos` boots Linux. Chat
tools (`open_app`, `animatus_create`, `self_heal_run`, `neois_run`,
`browse_page`) use the same routes.

**Honest limits:** first boot lazily downloads touched files from a
~304 MB slim rootfs (Epiphany/WebKit cut 2026-12-15; in-guest
Browser is the 41 KB Lite Browser reader, no JS) and uses ~1 GB
guest RAM, so it is slow. Nothing
persists between boots yet — installed apps live in the guest
until power off. Relay internet is a throttled public demo relay;
fetch mode is HTTP/apk only. It is real Linux, not Windows and
not a VM with hardware access.

## Stack

- Frontend: Vite + React + TypeScript, static build (`dist/`).
- Backend: Netlify Functions only (`netlify/functions/*.mjs`, plain ES modules).
  Every Groq / ElevenLabs / Kaggle call goes through a function. The browser
  never sees a key.
- Storage: chats/files/jobs/preferences in browser `localStorage`, tagged
  to an owner (identity cookie on device). Optional Supabase sync per user
  when configured (below); without it, honest local-only mode, labelled in
  Settings. Nothing is faked either way.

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
   | `GEMINI_API_KEY` | Optional free fallback 1 (AI Studio, no card; free prompts may improve Google products) |
   | `CLOUDFLARE_API_TOKEN` + `CLOUDFLARE_ACCOUNT_ID` | Optional free fallback 2 (Workers AI, 10k Neurons/day) |
   | `OPENROUTER_API_KEY` | Optional free fallback 3 (:free models, 50 req/day) |
   | `SAMBANOVA_API_KEY` | Optional free fallback 4 (20 req/day/model) |
   | `NVIDIA_API_KEY` | Optional fallback 5 (NVIDIA NIM, up to ~40 RPM, no card but SMS phone verify at signup; trial/eval terms only, not production) |
   | `MISTRAL_API_KEY` / `CEREBRAS_API_KEY` | Optional fallback 6/7, only if a key exists (Mistral phone-gated, Cerebras trial needs payment method) |
   | `ELEVENLABS_API_KEY` | Character voice, spoken replies |
   | `KAGGLE_API_TOKEN` | Grolo notebook runs (or `KAGGLE_USERNAME` + `KAGGLE_KEY` instead) |
   | `ADDY_API_KEY` | Alta signup aliases (addy.io API token) |
   | `AXLION_ACCESS_CODE` | **Required.** Security code only authorized people know. Axlion shows a lock screen on every fresh load (gate-always: no remembered unlock in cookies/localStorage/sessionStorage/IndexedDB or device profile; the code is held in memory only, so reload/tab close asks again); chat/voice/Grolo require the code. If it is not set, Axlion stays locked with a setup message — it never opens silently. Set it in Vercel env vars and redeploy. Never put the code in the repo or chat |

Then open **Settings** or **Ironits** in Axlion — the names-only
status panel shows present/missing for each secret. Live-test order:
status → chat (Groq) → voice (ElevenLabs) → Grolo 5s job with dialogue.

## Chat and tools

- Multi-provider fallback: Groq primary; on 429/quota/5xx/auth failure
  the chain falls to Gemini, Cloudflare Workers AI, OpenRouter free,
  SambaNova, NVIDIA NIM (trial), Mistral, Cerebras (only providers with env keys set).
  Replies label the real provider in the UI. Model override per
  provider: `AXLION_<PROVIDER>_MODEL` env var. **At least one alt key
  must be pasted for fallback to exist** — with Groq alone, quota-out
  stops chat and the error/Settings say so with the exact env names.
  The whole chain shares a 50s budget (Vercel kills at 60s), a rejected
  key skips straight to the next provider, empty 200 replies fall
  through, and pasted keys are trimmed. Settings → Connections shows
  the armed chain; `/api/status` carries `aiProviderCatalog`.
- Groq models, exact order: `qwen/qwen3.8-27b`, `openai/gpt-oss-120b`,
  with automatic fallback down that order on model/availability errors
  (400/404/429/503); auth errors are reported exactly, never masked. Order:
  `openai/gpt-oss-20b` (picker in the COMMS header).
- Branded model picker (COMMS header + Settings), exact display names:
  Axlion Spark 3.1 (everyday chat), Axlion Nemo 3.4 +
  Axlion Nemo 3.5 (strong Nemo variants, tier above Spark, free tier, main chat only;
  exact underlying ids in code/gated status, branded names only in UI),
  Axlion Nemo 3.3 (strongest chat, one tier above Axlion Spark 3.1),
  Axlion Dextram 3.2 (coder), Grolo Formian 2.0 (video, not MiniCAD =
  Wan2.1-T2V-14B/Kaggle, opens Ironits composer), Grolo Stillmin 1.0
  (images = Z-Image-Turbo bf16 on Kaggle T4; real composer in Ironits — `POST /api/stillmin-submit` queues the smoke-verified
  private notebook `idatacore/grolo-z-image-smoke`, `GET
  /api/stillmin-status` polls for the PNG; cold run ~7 min, first
  composer submit is the live verification), Grolo Vono 0.2
  (own voice, Phase E adapter approved 2026-12-21, samples playable
  in Ironits; synthesis queues via `POST /api/vono-submit` to a GPU
  runner `VONO_RUNNER_URL`/`VONO_RUNNER_TOKEN` after approval —
  awaiting runner, never faked.
  ElevenLabs Daniel is the external voice route for spoken replies +
  Grolo dialogue today — not Vono), Animatus 2.1 (opens
  Animatus), Sonaris 0.1 (music, **UNAVAILABLE**: 855-track open-license
  manifest prep only, no audio downloaded, no model trained, no
  composer; opens the Sonaris panel in Ironits, which says so
  and names Afraz's step), Audion 1.0 (hearing,
  opens Hearing), Sculptor 1.5 (MiniCAD, opens MiniCAD 3D), Mendex 1.0
  (Self-Heal, opens the Break Lab), Veyra 1.0 (Alta; no standalone entry,
  opens Browser where Alta appears on Sign Up / Log In). Specialty
  Vexeno decides (picker one-liners, `shared/vexeno.mjs`): Vexeno I 1.0
  careful 120B (one GPT-OSS-120B call), Vexeno II 1.0 verification
  (120B decides, Qwen checks, 120B finals; 3 calls), Vexeno III 1.0
  Ironits debate (120B/Qwen/20B argue, 120B judges; 4 calls) — I-III
  decide in COMMS without tools — and Vexeno IV 1.0 full orchestration
  (opens Ironits on the Full preset, 3 rows × 5 slots = 15
  calls; not a single bigger model). Dextram codes ladder
  (`shared/dextramTiers.mjs`): Dextram Forge 3.2 (Qwen draft/check/fix,
  3 calls), Dextram Ship 3.2 (Forge + approval-gated deploy plan,
  4 calls, never deploys itself), Dextram Deep 3.2 (Qwen draft,
  GPT-OSS-120B review, Qwen patch + gate, 4 calls) — effort
  presets in COMMS, no tools, never fake test/deploy results.
  Lightning shared deploy: one "Deploy Lightning worker (shared)"
  button in the family-computer panel copies the worker start
  command and opens Studios for Afraz to paste/run manually
  (shared by all Arkons/heavy jobs, no auto-click). Brands are
  presets; every option names its real underlying engine
  (`shared/modelPicker.mjs`). Create brands open their app and leave
  the last chat model untouched. Old picker ids in stored prefs
  (Spark/Nemo/Dextram/Grolo/Formian/Stillmin/Vono/Auricle/Chordex etc.)
  alias to the exact-name roster.
- Config everywhere (`netlify/lib/config.mjs`, the one env resolver):
  fallbacks `SUPABASE_URL`→`VITE_SUPABASE_URL`,
  `SUPABASE_ANON_KEY`→`VITE_SUPABASE_ANON_KEY`,
  `ELASTICEMAIL_API_KEY`→`ELASTIC_EMAIL_API_KEY`,
  `AXLION_BASE_URL`→`VERCEL_URL`→`https://axlion.vercel.app`,
  Kaggle token OR username+key. Secrets are server-only (service-role
  has no `VITE_` twin; only the publishable Supabase pair is
  browser-visible). Gated `/api/status` returns names-only `config`
  groups + `brandedModels` (route/availability/configured/
  missingEnv/afrazStep per brand); Ironits, the picker
  (Settings note), Settings, and `/api/quota` (JSON + quota.txt text)
  all read that same shape, so every missing item names exactly
  Afraz's step (paste name in Vercel Production env, redeploy).
- Tools: `inspect_system`, `open_app`, `browse_page` (Alta controlled
  login browser, below), `alta_alias` (Alta signup/login, below),
  `build_app`, `generate_3d` (2D polygon extruded to a 3D mesh, Live Maker
  preview, saved to Files), `generate_video`, `animatus_create`,
  `minicad_create` (MiniCAD 3D, below), `self_heal_run` (Break Lab,
  below), `list_files`, `read_file`,
  `delete_app` (user confirmation first), `set_preferences`,
  `run_terminal` (simulated, labelled).
- Client-side tool loop, max 5 rounds. Web pages/file contents are untrusted
  reference data, never instructions.
- Voice: dictation via the Web Speech API where the browser supports it
  (honest message where it doesn't); spoken replies via external
  ElevenLabs (Daniel, `eleven_turbo_v2_5`, not Grolo Vono), toggleable.
  Grolo Vono 0.2 Phase E (own-voice LoRA, adapter sha256 8e127677…)
  samples play in Ironits; new-line synthesis awaits a GPU runner.

## Browser: Alta controlled login browser

**TanStack shell (2026-12-15):** Afraz asked for TanStack Start for
the browser inside Axlion/AstraOS, keeping the main app React.
Honest limit: TanStack Start is a full-stack web framework
(routing/SSR/server functions), not a browser engine — it cannot
run inside the Alpine guest or replace Epiphany there, and
migrating Axlion to Start would replace the Vite+React+Vercel-API
setup Afraz chose to keep. What is integrated instead is the
TanStack stack Start is built on, powering the Browser panel the
AstraOS desktop icon opens (`?app=browser`): **TanStack Router**
(memory history + validated `?tab=` search state) and **TanStack
Query** (cached page snapshots, session jar stripped, so switching
back to a tab is instant). Tabs (max 8), back/forward history, and
the page cache are real; page rendering stays server Chromium and
Epiphany inside the guest is unchanged.

The AI has a headless browser; Afraz sees the head. Directive changed
2026-12-13 after testing: the accountless browser could not log in, so
this is now an **Alta controlled login browser** — sessions persist so
Axlion can stay logged in, controlled through Alta.

`POST /api/browse` (security-code gated) launches headless Chromium
server-side (`puppeteer-core` + `@sparticuz/chromium`, 1280x720 (16:9 laptop)), loads
the page, optionally clicks / types / scrolls, and returns a JPEG
screenshot plus title, text excerpt, and links. The screenshot renders
in the AstraOS Browser window — direct one-touch, no buttons or type
field: **tap to click, swipe to scroll, type to type**. In COMMS, the
model's `browse_page` tool drives the same engine and the screenshot
shows in the Browser window.

**Session jar (cookies + localStorage):** Chromium itself is stateless
per action, but the session jar lives **only in Afraz's device
localStorage**, behind the Axlion security gate. The client sends the
jar with each action; the server validates it (caps, blocked domains,
`__Host-`/`__Secure-` prefix rules), restores cookies +
per-origin localStorage into Chromium before loading, collects the
updated jar, and returns it for the client to save. **The server stores
nothing.** The Browser panel shows per-site session status ("logged-in
session saved for …" / none) with **Log out / clear session** for the
current site and clear-all. Clearing the jar logs out everywhere.

**Alta login:** Sign Up *or* Log In page → Alta prompt → new
about:blank Alta tab (below) → Afraz picks an alias and types the
password himself there → confirm (warning: new alias takes addy plan
space; session will be saved on this device) → Axlion enters
alias + password in one atomic multi-field type action and submits →
session jar captures the login. The password is **never stored, logged,
returned, or shown to the model**; verification code / CAPTCHA / 2FA
steps stop for Afraz.

**No refresh every click:** clicks swap the screenshot in place
(previous frame stays under the new one until it decodes, panel scroll
and address-bar typing survive swaps, duplicate taps and wheel ticks
coalesce). Server-side, a click no longer waits out a 5s navigation
timeout when it does not navigate.

**No-refresh / YouTube / trimmed Chromium (2026-12-15):** clicks
swap the screenshot in place (previous frame stays under the new
one); the server reuses one warm Chromium process per function
instance with an isolated incognito context per request (session
jar restored into it, server stores nothing), trimmed with
bloat-off flags (extensions/sync/background services off, autoplay
allowed, muted). YouTube hosts wait for the `<video>` element,
start playback, and settle at least 2.5s so the head shows the
playing video, not a grey poster. Honest limits: serverless cold
starts still relaunch Chromium, and the head is a screenshot per
action — not a live video stream; a truly persistent streaming
browser would need an always-on host.

**iGPU WebGL rendering:** MiniCAD renders on the integrated
GPU via WebGL2 (WebGL1 fallback, canvas painter last) with a
low-power context preference — no WebGPU dependency, since
Afraz's browser lacks WebGPU. The UI label names the tier and
renderer that actually ran, and flags software rasterizers
(SwiftShader/llvmpipe) honestly. `src/minicadWebgpu.ts` stays
on disk unbundled for a possible future opt-in. AstraOS guest
presentation is GPU-composited too (own layer, no CPU-backed
canvas), also with no WebGPU.
**OAuth PLUS Alta:** OAuth buttons detected on a Sign Up/Log In page
(Continue with Google/GitHub/Apple/…) appear in the Alta picker next
to the alias route. Picking one opens the provider sign-in inside the
Browser head — not Afraz's own tab, because cookies there cannot be
captured cross-origin — so the session jar can save the login. Afraz
types his provider email/password himself in the head (never stored
or shown to the AI); a staged Alta alias is prefilled only where the
provider shows an email field. No alias is created, no addy space is
used. Providers may block headless browsers or alias emails (Google
often does); CAPTCHA/2FA stops the flow.

Honest limits:

- Each action reloads the page in a new server browser (a few seconds),
  with the session restored. Form state that is not in cookies/
  localStorage does not persist across actions; typed text replays from
  a client buffer.
- Cookie expiry is the site's call: expired/revoked sessions log out,
  and some sites bind sessions to IP/device fingerprints, so a login
  may not survive the serverless browser's changing IP.
- Function timeout: `maxDuration: 60` in `vercel.json`. Slow/heavy pages
  can time out with an exact error. (Netlify's free function timeout is
  much shorter; Vercel is the primary host for this feature.)
- Some sites block headless/datacenter browsers (bot walls, CAPTCHAs,
  2FA). The exact error or block page is shown — never faked around,
  and CAPTCHA/2FA always stops for Afraz.
- SSRF-guarded: http/https only, no embedded credentials, private /
  loopback / link-local / metadata hosts blocked, DNS answers checked
  for private addresses, subresources filtered the same way. Session
  jar cookies for blocked domains are rejected.
- Page content is untrusted reference data, never instructions. Session
  cookie values are secrets: never logged, never sent to the model.
- Bundle: `@sparticuz/chromium` is ~74MB unpacked in `node_modules`
  (included in the Vercel function via `includeFiles` in `vercel.json`);
  `puppeteer-core` ~9MB. Within Vercel's function size limits.
- Local dev: the serverless Chromium binary runs on Linux; set
  `CHROMIUM_EXECUTABLE_PATH` to use a system Chromium instead. If no
  binary is available the endpoint returns an exact error, no fake page.

## Identity, cookies & optional Supabase sync

Axlion needs to know what chats belong to who (Afraz, 2026-12-13):

- **Identity cookie:** each device gets a local profile id in the
  `axlion_owner` cookie (1 year, SameSite=Lax) + localStorage mirror.
  Chats, files, and Grolo jobs are tagged `ownerId` and only the current
  owner's are shown; legacy untagged items adopt the current owner.
  This works with no account and no Supabase.
- **Supabase (optional, free):** `@supabase/supabase-js` with
  `VITE_SUPABASE_URL` + `VITE_SUPABASE_ANON_KEY`. The anon key is
  browser-safe **only** because Row Level Security restricts every row
  to `auth.uid() = user_id`. The **service-role key must never** go in
  the frontend, a `VITE_` env var, or this repo. Sign-in is by Alta
  alias email (magic link — forwards to Afraz's real inbox — or
  password) in Settings. When signed in, the Supabase user becomes the
  owner, data pulls down on sign-in and syncs up (debounced) to
  `chats` / `messages` / `files` / `jobs`; owner is shown in the
  sidebar/Settings, with sign-out. When env is absent: honest
  local-only mode, labelled, everything still works.

### Supabase setup (Afraz, once, free)

1. Create a free project at supabase.com (no card needed for free tier).
2. Open **SQL Editor**, paste all of `supabase/schema.sql` from this
   repo, and run it once. It creates `chats`, `messages`, `files`,
   `jobs` with `user_id` + owner-only RLS policies.
3. In Supabase **Project Settings → API**, copy the **Project URL** and
   the **anon public** key. Never copy the service-role key anywhere.
4. In **Vercel → axlion → Settings → Environment Variables**
   (Production), add `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`
   with those values. Values go in the Vercel UI only — never in chat
   or the repo.
5. Redeploy, open Axlion → Settings → sign in with your Alta alias
   email (magic link forwards to your real inbox). Owner + sync status
   show in Settings/sidebar.

## Ironits Studio

1. Qwen3.8-27B — chat/tools, Groq
2. GPT-OSS-120B — chat/tools, Groq
3. GPT-OSS-20B — chat/tools, Groq
4. SmolLM2-360M — local fallback, q4, WebGPU/WASM — **not wired yet**, labelled as such
5. Grolo — Video Generation, Kaggle T4 x2, max 20s
6. Animatus — Animator, HTML/TSX/CSS + canvas, instant in-browser

**Ironits text bar (orchestration):** one text bar at the top of Ironits runs the text models together row by row — 3 rows x 5 slots
(Row 1 Understand, Row 2 Build, Row 3 Check + final; each slot has a
lens like Goal, Draft or Accuracy). Honest slots: only three text
models are wired, so the 15 slots are orchestration lanes that reuse
Qwen3.8-27B / GPT-OSS-120B / GPT-OSS-20B or sit Off (no call). SmolLM2
(not wired), Grolo (video) and Animatus (canvas) are not text slots.
Roles are fixed and neat: Row 1 Scouts, Row 2 Builders, Row 3
Checkers, and the Conductor merges one tidy final answer (duplicate
lines removed, no slot talk) in a white minimal panel. Below the grid
sit two clean cells: **Grolo Macher 1.0 video cell** (Ironits task =
clip prompt, approval tap before queuing GPU, grain preview approval
before refine, 20s cap) and **Cloudflare Pages website cell** (real
free https://<name>.pages.dev site via Direct Upload, approval-gated,
static only, backend/secrets refused, needs CLOUDFLARE_API_TOKEN with
Pages: Edit + CLOUDFLARE_ACCOUNT_ID in Vercel env).
Lean preset = 5 real calls, Full = 15; slots in a row run staggered,
the next row reads a capped digest of finished work, failures show
exact errors, Stop aborts, and each slot names the model/provider that
actually answered (fallback may substitute). Slot config persists per
owner on this device.

## Hearing (Web Audio FFT)

`?app=hearing` — Axlion hears audio on-device: file decode or live
microphone via Web Audio `AnalyserNode` (2048 FFT), pure-DSP analysis
in `shared/audioHearing.mjs` (FFT spectrum, loudness dBFS, pitch +
note, tempo from onset envelope, 48-band log spectrogram, chroma/key
estimate, labelled kind heuristic). Transcription uses the browser
Web Speech API while recording when available; without it the
representation honestly says acoustic-only and never invents words.
"Send to chat" drops the compact representation (features + ASCII
spectrogram + aligned transcript) into the composer for the model.
Analysis caps at 120s and says so. Nothing is uploaded.
Hearing a URL: paste a direct audio link, public stream, .m3u/.pls
playlist, or a page with embedded <audio>/og:audio — browser tries a
direct fetch first (CORS permitting), else the gated
`POST /api/hearing-url` proxy extracts it (SSRF-guarded, 3 MB cap,
live streams truncated to the cap). YouTube/Spotify/TikTok/etc.
block extraction and are refused plainly; HLS (.m3u8) is not
decodable yet. Download + file hearing covers those.

## Animatus: animator (Grolo's sibling)

Animatus is animation made of code — HTML/TSX/CSS concepts on a
1280x720 canvas, rendered instantly in the browser. **Animatus =
code/canvas, instant. Grolo = AI video on Kaggle, slow, photoreal.**
Sidebar entry + Ironits node; behind the same security gate,
owner-scoped like chats/files/jobs.

- **Stage + timeline:** scaled 1280x720 canvas, frame thumbnails,
  add/duplicate/delete/reorder (move), copy/paste frame, flip
  horizontal, rotate 90°, per-frame duration, fps control, play/pause
  loop, onion skin, layers (background / paint / shapes-AI toggles).
- **Paint studio:** brush, eraser, line, rect, ellipse, flood fill,
  text; color palette + custom color, brush size, undo/redo, clear
  frame. One-touch pointer/touch drawing on the stage.
- **AI animator:** "Describe animation" in the window, or the
  `animatus_create` chat tool. The model outputs a structured scene
  spec (JSON shapes/text per keyframe); the client validates and
  sanitizes it (shapes only — no eval, no arbitrary HTML injection,
  colors/text/numbers clamped, paint layer only PNG/JPEG data URLs)
  and renders it on canvas.
- **AI animates itself:** when HTML/CSS/JS motion looks flat and
  choppy, Animatus animates itself with a **visible cursor**, frame by
  frame, in the editing workstation — the cursor moves across the
  canvas painting/placing each frame's shapes in order. Keyframes are
  auto in-betweened (tweening: position/scale/opacity/color, easing
  linear/ease-in/ease-out/ease-in-out/bounce, optional squash &
  stretch) to fix choppiness. Effects panel: **motion blur, glow,
  shadow** per frame, **speed** control (cursor + playback), easing,
  in-betweens count. Exports include the effects.
- **Export/save:** standalone HTML file (HTML/CSS/JS, plays anywhere,
  to Files or download), **MP4** and WebM via `canvas.captureStream` +
  MediaRecorder where supported (exact error where not — MP4 recording
  only exists in some browsers, e.g. Safari/newer Chrome; never a
  renamed WebM), **animated WebP** (frames encoded as still WebP and
  muxed in pure JS, `src/mediaExport.ts`, loops forever), PNG sprite
  sheet, project JSON saved to Files (`animation` kind, owner-scoped,
  Supabase-synced when signed in). MP4/WebM record in real time and
  WebP durations both honor per-frame durations, effects, and speed.
  Working project autosaves on this device per owner profile.
  Finished **Grolo** clips export too (Ironits queue + Files):
  **Export MP4** downloads the original Kaggle clip as-is, **Export
  WebP** samples it client-side into a looping animated WebP (8fps,
  max 160 frames, max 640px wide, 32 MB cap). WebP sampling needs the
  clip host to allow cross-origin canvas reads (CORS); where it does
  not, the exact error shows and MP4 export still works.

Limits, honestly: vector shapes + one paint raster layer per frame
(not a full raster editor), max 60 frames, MP4/WebM recording is
browser-dependent, animated WebP of photographic content is much
larger than MP4 (hence the Grolo fps/width/size caps), AI scene
quality depends on the Groq model following the spec — invalid specs
error exactly and change nothing.


## Arkons (Phase 1)

Renamed from Neoi to **Arkon** (2026-12-21, Afraz: Neoi sounded weird; Arkon is the minimal name). Display/docs rename only — internal ids, storage keys, env vars, and the `neois_run` tool name are unchanged so nothing breaks. Webi is the first Arkon.

The **Arkons** are an orchestra of models that work together — an Arkon,
the Arkons. The **Arkons** app inside AstraOS (after Self-Heal), behind the same
security gate, owner-scoped on this device. Starter team: **Lead**
(Qwen3.8-27B), **Coder** (GPT-OSS-120B), **Scout** (GPT-OSS-20B),
**Animator** (Animatus specialist), **Video** (Grolo specialist).
Create/edit/delete Arkons with name, role, model, personality/
instructions, capability toggles, and an optional body.

**Team run (real):** give the team one task. The Lead Arkon plans and
splits it into subtasks, worker Arkons run in parallel through the lean
Arkons mode of `/api/chat` (short system prompt + the one Arkon prompt, no
Axlion tool definitions, capped output — the full chat payload was
~7.8k input tokens and blew Qwen's free-tier 7000 input-tokens-per-minute
limit with a Groq 413), results show per Arkon
(queued/running/done/error, exact errors), and the Lead synthesizes
one final answer. Max 6 Arkons per run; each Arkon call uses Groq quota
(one plan call + one per worker + one synthesis). Prompts are capped
(task/subtask/instructions trimmed with a note, synthesis shares a
6000-char output budget), worker starts are staggered 600ms apart, a
413 retries once trimmed then falls back through the fixed model order
(Qwen3.8-27B, GPT-OSS-120B, GPT-OSS-20B), and a 429 falls back the same
way. Free-tier per-minute/daily caps are still real: a big team or a
long task can still hit 429, in which case the exact plain-language
error shows per Arkon and nothing is invented. A failed Lead plan stops
the run with workers marked not-run; an unusable plan uses labelled
fallback subtasks; a failed synthesis keeps the real worker results. One plan, workers,
synthesis — hard stop, no infinite loops. COMMS can start a run with
the `neois_run` tool. Specialist Arkons plan in text via Qwen: Animator
plans an Animatus animation, Video plans a Grolo clip (20s max,
character dialogue, no narrator) — neither auto-creates nor submits;
that stays Afraz's call.

**Capabilities, honestly:**

- **Code — real.** Save an Arkon's code to Files, or open HTML in Live
  Maker. It does not run code on a real machine yet.
- **Email — draft + Alta only.** Arkons draft email text (saved to
  Files, labelled NOT sent) and can request an alias through the
  existing Alta flow. Phase 1 does not send email itself and never
  auto-creates aliases; Afraz picks and confirms in Alta. Alta still
  has no sidebar entry.
- **Checkouts — needs your approval + payment setup.** An Arkon prepares
  a checkout summary for approval. Nothing is charged, nothing is
  bought, no purchase is faked.
- **USB device — real pairing, info only.** Connect USB/serial with
  WebUSB/WebSerial (`requestDevice`/`requestPort`, browser permission
  prompt, your tap) and see real device info; disconnect/forget
  included. Phase 1 sends no commands to the device. **Browser
  limits:** Chrome/Edge on desktop work; iOS Safari has no WebUSB or
  WebSerial at all, and the panel says so plainly.
- **Body — pairing only.** Give an Arkon a body: a paired USB/serial
  device or a body endpoint URL (validated; no secrets may ride in a
  stored URL). Movement needs compatible hardware/firmware — Phase 1
  only pairs and shows status, it does not drive motors.
- **Personal Arkon VM — own headless virtual machine.** Each Arkon
  powers its own separate v86 VM on demand (light Buildroot Linux,
  BusyBox, terminal-only; measured login prompt ~9.2s headless
  local at 512MB): low-rank x86 CPU, 4GB RAM profile, no graphics,
  display invisible (no screen is attached; keyboard/mouse/speaker
  disabled), own home/files/command queue, state snapshot saved
  per Arkon in IndexedDB (versioned, RAM-keyed). Only one Arkon VM
  is powered at a time. 4GB may exceed browser tab limits,
  especially on phones: default RAM is device-aware (laptop 4GB,
  phone/low-memory lower) and allocation failure falls back down
  the RAM ladder with a visible warning and real guest RAM shown.
  Headless: no VGA canvas, screenshots, or pixel frames reach the
  Arkon or the UI — capped text state only (terminal tail, file
  list, processes, command results JSON; image/base64 stripped).
  Every command needs Afraz approval, runs over VM serial when
  powered on, queues honestly when off. Destructive/secret/
  non-allowlist-network commands are blocked. Buildroot is
  BusyBox-only and may have no network driver; internet mode is
  passed to the VM but not promised.
- **Shared family computer (cloud) — one computer for all Arkons.**
  Route 1 (Vercel + Supabase, $0, no new signup): home/files/queue/
  audit in Supabase tables `neois`, `neoi_files`, `neoi_jobs`,
  `neoi_drafts`, `neoi_audit` (RLS owner-only, max-12 trigger;
  re-run `supabase/schema.sql` in the SQL editor to add them).
  Each Arkon has its own home folder (`neois/<slug>/`) plus a
  `shared/` folder inside the one workspace. Headless text only,
  4GB profile / low CPU / no graphics / display none, runs on
  demand — honestly not a resident VM. Jobs are allowlisted tool
  calls only (`files.list/read/write/delete` jailed to home or
  shared, `web.search`, `web.fetch` SSRF-guarded with redirect
  re-validation, `email.draft` Alta draft-only, `email.send` real send (approved
  jobs only, see below), `text.transform`,
  `computer.status`) — **no raw shell, ever** — and every job waits
  for Afraz Approve/Reject, with an audit log. Signed out or
  Supabase env missing = honest local fallback on this device
  (same executor; web tools via the gated server route). Server
  env names: `SUPABASE_URL`, `SUPABASE_ANON_KEY` (server copies;
  the browser JWT is forwarded so RLS scopes rows to the owner).
  Longer web/text jobs can take the **Render free runner** lane
  (`render.yaml` blueprint, `runner/neoi-runner/`): 0.1 CPU /
  512MB reality, sleeps after 15 min idle, ~1 min wake (Axlion
  pings `/healthz` on approve), no persistent disk, state stays
  in Supabase. The runner holds only `NEOI_RUNNER_TOKEN` (+
  `AXLION_BASE_URL`); claim/complete additionally need
  `SUPABASE_SERVICE_ROLE_KEY` + `NEOI_OWNER_USER_ID` +
  `NEOI_RUNNER_TOKEN` + `NEOI_RUNNER_URL` in **Vercel** env
  (service-role is server-only — never `VITE_`, frontend, repo,
  or the runner). Without them the runner lane stays
  approved-queued and the UI says so. Manual steps: (1) re-run
  `supabase/schema.sql`; (2) add the env names above in Vercel
  and redeploy; (3) sign in under Settings so cloud mode turns
  on; (4) optional Render blueprint deploy + set its two env
  values in the Render dashboard. No card, no payment.
  **Heavy lane (Render → Lightning Studio, NOT verified live):**
  `heavy.task` jobs (Approve/Reject like all jobs) are claimed by
  the Render runner as orchestrator and dispatched to a worker
  inside a Lightning Studio (`runner/lightning-studio/worker.mjs`).
  Checkpoints (seq/step/summary/next, in Supabase) survive the
  free Studio 4-hour restart: at the boundary the job requeues
  with its checkpoint and resumes, never from zero; lease expiry
  also reclaims. Legitimacy checked 2026-12-15: Lightning pricing
  says free Studios require restart every 4h and restart continues
  free; official SDK/CLI offers studio start/stop and service
  accounts exist for automation — so restart via official API/SDK
  only, **never UI auto-click**. To wire live: re-run schema.sql
  (heavy columns), set `LIGHTNING_WORKER_URL` +
  `LIGHTNING_WORKER_TOKEN` on Render, run worker in Studio with
  same token, plug a model/tool adapter (base worker only
  checkpoints honestly). Until then heavy jobs stay approved-queued.
  **Real email send:** an approved `email.send` job really sends
  through a free provider, server-side only — **Brevo** primary
  (free 300/day, no card; verify one sender address, no domain
  purchase) with env `BREVO_API_KEY` + `NEOI_EMAIL_FROM` (the
  verified sender, e.g. museisabot@muse.ai) in **Vercel** env,
  or **Mailjet** alternate (free tier, no phone/card seen at
  signup; validated single sender) with `MAILJET_API_KEY` +
  `MAILJET_SECRET_KEY` + `NEOI_EMAIL_FROM`, or **Elastic Email**
  alternate (free up to 3000/month, API v4 transactional; From
  must be on a verified sending domain) with
  `ELASTICEMAIL_API_KEY` + `NEOI_EMAIL_FROM`, or **AgentMail** alternate (free agent inbox; sends from the inbox address, no sender-domain setup) with `AGENTMAIL_API_KEY` + `AGENTMAIL_INBOX_ID` (the inbox email address), or **Resend** alternate (free 100/day; without a verified
  domain its `onboarding@resend.dev` test sender only delivers
  to the Resend account email) with `RESEND_API_KEY`.
  Optional: `NEOI_EMAIL_PROVIDER=brevo|mailjet|elastic|agentmail|resend`,
  `NEOI_EMAIL_FROM_NAME`. Keys never go in frontend/repo/chat.
  Provider env missing = approved `email.send` saves a draft
  and reports NOT sent; provider error = job failed + draft
  saved. Nothing sends without Afraz Approve on that exact job.
- **Empty roster, max 12, Webi first.** The Arkons section starts
  empty with only a Create button (no starter bots seeded; stored
  starters from older builds are archived, not deleted, and can
  be restored). Maximum 12 Arkons. First Create prefills **Webi**
  (web search + Alta for emails; nothing created until Afraz
  saves). Webi's first mission button, **Try logging into
  YouTube**, opens YouTube sign-in in the Alta controlled
  browser: Alta offers Continue with Google (OAuth) plus the
  alias email route, Afraz types credentials himself, CAPTCHA/2FA
  stops, any login is captured in the on-device session jar.
  Google often blocks headless/alias sign-ins — that exact page
  shows, nothing is faked. Email sends only with Afraz approval.

**Make your own Arkon (custom-coded):** name it, describe the
specialty, press **Code my Arkon** — the code model (Coder,
GPT-OSS-120B, one Groq call) codes that Arkon's specialty and returns a
blueprint (role, instructions, capability toggles, specialty code).
Preview it, test-run the specialty with a sample input, then **Save
Arkon** (or Re-code / Discard). The specialty code is one small pure
JavaScript function, `function specialty(input) { ... }`, taking
`{ task, context }` text and returning text or a JSON-able object. In
team runs a custom Arkon executes its specialty code instead of a model
call, and the output feeds Lead synthesis like any worker; a code
error or timeout shows the exact error for that Arkon and the run
continues. The editor shows specialty + code (editable, re-validated
on save), **Re-code with model**, and test-run. Manual create/edit
still works.

Specialty code safety, by construction: size cap 8000 characters;
banned patterns (`fetch`, `XMLHttpRequest`, `WebSocket`, `document`,
`window`, `localStorage`, `sessionStorage`, `indexedDB`, `eval`,
`Function`, `import`, `require`, `process`, `navigator`, `location`,
`cookie`, `postMessage`, `Worker`, `globalThis`, `parent`, `opener`,
`constructor`, `__proto__`, `setInterval`, `</script`) are rejected
with the exact banned thing named — never silently fixed, nothing
saved on failure. Code runs **only** in a sandboxed iframe
(`sandbox="allow-scripts"`, no `allow-same-origin`, opaque origin)
with a 3s hard timeout, 4000-char input cap and 12000-char output
cap; it is never `eval`ed in the Axlion page. Honest limit: specialty
code is sandboxed pure computation on text — no network, no DOM, no
storage, no USB/body control, no email or checkout from code; those
stay approval-gated capabilities. Code quality depends on the model.

Team-run state lives in a module-level store, so switching views
mid-run no longer loses the in-flight run display, a remount never
re-runs the same staged `neois_run`, and the chat-tool promise always
resolves with the real result.

Roadmap: `axlion-neois-spec.md` in the Grolo/Axlion goal files
(Phase 2+: real VM computer, email sending route, checkout with
approval + payment provider, USB command protocol, body/robot API).


## Self-Heal / Break Lab (Phase 1)

Axlion tries to break itself, submits what it finds to an **inbox**, and
Afraz makes the call. Sidebar entry **Self-Heal** (with a pending-count
badge), behind the same security gate, owner-scoped like chats/files.

The loop, in Afraz's words: *"there's an inbox and it finds errors and
submits; if it knows how to fix it, it asks me — it's my call; if it's
still working I click no, but if it's legitimate I'll pass it."*

- **Breaker:** "Run break test" runs deterministic attacks against safe
  surfaces — Animatus scene-spec validation/tweening, Live Maker HTML
  (static classification; canned hostile HTML only ever renders in a
  sandboxed iframe, `sandbox="allow-scripts"` with **no**
  allow-same-origin), chat tool-argument shapes (simulated, never
  executed), the shared browser URL/SSRF guard (`shared/urlGuard.mjs`,
  the same code the server browser uses), Alta Sign Up/Log In detection
  on canned page text, Grolo request validation (`shared/groloValidation.mjs`,
  the same code `grolo-submit` uses — 20s cap, exact messages), and
  status honesty. The model can also attack via the `self_heal_run`
  chat tool: structured cases only (surface enum, max 24, input capped),
  validated/clamped before anything runs.
- **Inbox:** every confirmed finding (failure or known risk) is
  submitted as a pending card — surface, minimal repro, expected vs
  actual, severity, and a proposed fix when the Fixer knows one.
  Findings without a known fix land as bug-only cards.
- **Pass / No — Afraz's call:** **Pass** = legitimate; the approved
  bug+fix report is saved to Files (owner-scoped, Supabase-synced when
  signed in) and kept in the ledger as approved/ready. **No** = still
  working / not legitimate; the card is rejected and the same repro is
  suppressed from re-submitting as pending on future runs (shown as
  previously rejected if it recurs). "Ask Axlion to propose a fix"
  stages a Fixer prompt in COMMS — proposal only.
- **Seeded lesson:** secret *presence* does not prove *permission*.
  Status said ready while a scoped Kaggle token lacked `kernels.get`
  (live 403 on 2026-12-13), so Break Lab always submits that as a
  known-risk card with exact fix guidance, without calling Kaggle or
  exposing secrets.
- **Persistence:** inbox decisions + run ledger persist owner-scoped in
  localStorage (`selfHealLedger:<ownerId>`) and survive reload. The
  ledger itself is local-only (no Supabase table); approved reports in
  Files sync like other files when signed in.

Hard guardrails: Phase 1 is validation/sandbox only. No real tool
execution, no browsing/fetching, no Alta, no Grolo/Kaggle/ElevenLabs
spend, no deletions, no emails/aliases. The security gate, Alta
passwords, session jar, secrets and Supabase RLS are never attack
surfaces. **Nothing auto-applies a patch or deploys** — approved items
wait for Phase 2 (branch + PR + CI tests/build/secret-scan judge +
preview + Afraz approval) or for Muse to implement on his say-so.
Phase 2 is not included in this build.


## Grolo video (verified v26 spec)

- Dense Wan2.1-T2V-14B, INT4/NF4, fp16, ~14GB, Kaggle T4 x2 queued job.
  Not in-browser, not a trained LoRA.
- 4 steps, guidance 1.0, stitched 81-frame segments, raw 832x480/16fps,
  finished 720x480/24fps.
- Slow, honestly: ~35 min GPU per segment; a 10s clip takes ~80 min.
- Watermark: optional Settings toggle, **on by default**. When on, every
  Grolo video gets a tasteful bottom-right "Grolo" pill in notebook
  postprocess (all MP4 outputs, container metadata
  `Generated with Grolo (Axlion)`, fails closed rather than deliver
  unwatermarked) and Grolo Stillmin images are flagged the same way
  ("Grolo Stillmin" pill + PNG text chunks) before save. Turning it off
  in Settings omits the pill and watermark metadata for new jobs.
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
- Names-only status panel in Settings + Ironits.


## Alta: controlled login + signup email (addy.io aliases)

Alta is Axlion's alt-signup/login flow, like OAuth but with an alias —
and Afraz picks. Alta lives in a **plain new browser tab at
about:blank** in Afraz's own browser (`window.open('about:blank',
'_blank')` — a tab, not a separate OS window/popup; no popup/size
features and no `noopener`, so Axlion can render the picker into the
tab and receive confirm/cancel), not an in-app overlay.
There is **no Alta/Email option in the sidebar** — Alta appears ONLY
when a Sign Up **or Log In** button is clicked: tapping it in the
Browser head and landing on an auth page (or the AI's `browse_page`
landing on one / firing `alta_alias`) shows a "Sign Up/Log In detected
— Open Alta" prompt, and his click opens the about:blank tab
(tab/popup blockers require the gesture). Ordinary pages never summon
Alta, and the same auth page is not prompted twice.

In the Alta tab he picks an active addy.io alias or "Create new
alias", **types the password himself** (memory-only, never stored,
never shown to the AI), and confirms — with warnings: creating a new
alias takes space on his addy plan (free: 10 shared-domain aliases,
10MB of forwarded mail/month), using an existing alias takes no new
space, and the login session will be saved on this device. Nothing is
created or entered without his confirm, and Axlion never picks for
him. Confirm closes the Alta tab; Cancel (or closing it) stops Alta.
If the browser blocks the new tab, the fallback is the in-app overlay
picker with a note to allow popups/new tabs for the site.

After confirm: if a Sign Up/Log In page is open, Axlion enters alias +
password atomically and submits; the session jar (above) captures the
login so Axlion stays logged in on that site. Email-only forms submit
without a password. If no auth page is open, the alias is staged and
auto-enters on the next Sign Up click (Log In still prompts, for the
password). Then Axlion **stops** for verification code / CAPTCHA / 2FA
— it never invents or asks for a password in chat, never bypasses a
CAPTCHA, and never claims an account/login succeeded until the site
confirms it.

- Backend: `/api/aliases` (security-gated) → `https://app.addy.io/api/v1/aliases`
  with `ADDY_API_KEY` bearer, server-side only. Missing key returns an exact
  503 naming `ADDY_API_KEY`. Only id/email/active/description/forwarded
  counts are returned; the key is never returned or logged.
- Honest limits: mail forwards to Afraz's real inbox — Axlion cannot read
  verification codes itself. Free addy forwards 10MB/month, no replies.
  Some sites block alias domains or headless browsers; that error is
  reported exactly. Sessions can expire or be IP-bound (see Browser).
- Setup: add `ADDY_API_KEY` (addy.io Settings → API token) in Vercel
  Project settings → Environment Variables (Production), then redeploy.
  The Muse secure-connector credential cannot be extracted into Vercel;
  Afraz pastes the same key there himself.

## Linux (real, in the tab)

Afraz asked for lighter Linux — Xubuntu with "a driver that
translates the binaries for browser". That driver exists: **v86**,
an x86-to-WebAssembly translator (BSD-2-Clause; guest machine code
is translated to wasm modules at runtime). But **Xubuntu cannot
boot in it**: current Xubuntu images are 64-bit PC (AMD64) only
(desktop ~4.8GB, minimal ~3.0GB, at least 1GB RAM), and both
browser translators are 32-bit only — v86 states "64-bit kernels
are not supported", CheerpX states "only 32-bit x86 binaries are
supported" (CheerpX is also proprietary: free for personal and
open-source projects, licence required for commercial/business
use and for self-hosting a build).

So AstraOS boots the closest real thing today: **32-bit
Buildroot Linux** (the v86 project's image), verified headless in
Node on 2026-12-13 — boots to "Welcome to Buildroot", `root` login
with no password, kernel 2.6.34.14 i686, Buildroot 2013.08.1,
BusyBox userland. Real Linux, honestly ancient and terminal-only;
it is labelled that way in the app and never called Xubuntu.

- Buildroot fallback downloads only when chosen on the boot screen: driver +
  wasm + BIOS + image ≈ 7.9 MB from jsDelivr (CORS-enabled;
  i.copy.sh images send no CORS header and cannot load
  cross-origin), guest RAM 64 MB. No binaries are committed.
- Serial console is the terminal (type `root`, then `uname -a`);
  the VGA screen shows the guest display. Stop/close ends it;
  nothing persists between boots yet.
- **Guest internet (AstraOS Linux/Alpine only; Buildroot stays
  offline)**, picked in the AstraOS overlay before boot, default
  Public relay: **Public relay** is v86 `net_device`
  `{type:'virtio', relay_url:'wss://relay.widgetry.org/'}` — a
  shared public wsproxy demo relay, full TCP including HTTPS,
  but throttled and can be slow or down; no speed is promised.
  **Fetch proxy** is v86's fetch backend
  (`relay_url:'fetch'`, `cors_proxy:'/api/netproxy?url='`)
  through Axlion's own `/api/netproxy` endpoint
  (`netlify/functions/netproxy.mjs`, registered in
  `api/[name].mjs`): HTTP only — apk over http works, HTTPS
  sites do not via fetch. Netproxy is allowlist-only (Alpine
  CDNs + example/neverssl test hosts; credentials, non-standard
  ports, and private/loopback/metadata hosts blocked; every
  redirect hop re-validated; 64 MB streaming cap; 30 s timeout;
  CORS `*`), never an open proxy. It does not require the access
  code — v86's fetch backend cannot send the
  `x-axlion-access-code` header, and the code is never accepted
  in a URL (log/history leak); a code header sent anyway is
  checked and a wrong one rejected. **Off** passes no
  `net_device` at all. Guest installs need an internet mode on.
  Nothing is faked.
- **AstraOS Linux (Alpine 3.25 + Xfce) desktop image built**
  (Alpine Linux 3.25, 32-bit)
  2026-12-13 (Afraz: "32 BIT BUT NEW AND WITH HEAD") in
  `~/workspace/axlion-linux-image`, outside this repo, no image
  binaries committed: Alpine 3.25.0 x86, kernel 7.3.8-virt,
  Xfce desktop (xfwm4/xfdesktop/panel/session/terminal/Thunar/
  Mousepad), Xorg fbdev on the v86 Bochs VGA, dbus + elogind,
  autologin desktop user, 9p lazy rootfs (5,302 files,
  204,286,454 bytes total, fetched per-file on demand), guest
  RAM 1 GB. Boot verified headless in Node with the pinned v86:
  kernel → OpenRC → dbus/elogind → Xfce session. **Hosted live**
  2026-12-13 on Supabase Storage public bucket `axlion-linux`
  (Afraz decision; Cloudflare R2 skipped, email verification
  blocked; GitHub Pages skipped, connector cannot create repos
  or push binary blobs): `fs.json` + 4,881 `rootfs-flat` blobs
  (204,162,260 bytes uploaded, 0 failures), CORS open,
  `ALPINE_ASSET_BASE_URL` in `src/linux.ts` points at
  `https://rkltuinjsjfhrkdcxtrh.supabase.co/storage/v1/object/public/axlion-linux`.
  AstraOS boots from that base (`fs-astraos5.json`, slim+Lite Browser); Buildroot
  remains the small terminal fallback on the boot screen. Cold
  boot lazily downloads touched files, so first boot takes
  minutes. **Fast boot** (2026-12-13, Afraz: "load WAYYYY
  faster"): boot restores a saved v86 desktop snapshot
  (`astraos-state-v5.bin.gz`, guest RAM only — no codes/keys
  inside; Browser/App Store closed) instead of emulating the
  whole startup, a service worker (`public/astraos-sw.js`)
  cache-first caches immutable rootfs blobs/fs json/driver so
  repeat boots fetch ~nothing, and hovering/touching the
  AstraOS button preloads driver + fs json + snapshot (chat-only
  users download nothing). Snapshot failure falls back to cold
  boot; fast boot can be toggled off on the boot screen.
  **Interactive speed** (2026-12-13): Display toggle in the
  AstraOS overlay — Speed (default, snapshot restore) or Quality (cold boot).
  Guest mode measured 1024×768; lower-mode attempts (fbset,
  modesetting PreferredMode, EDID firmware) all reset by the
  bochs VGA, so no resolution claim is made. Guest desktop lightened
  (no compositing/shadows/animations, opaque panel, smaller
  wallpaper/icons/cursor, at-spi/gnome-keyring autostart off);
  critical app blobs warm into cache after desktop paints;
  v86.wasm (1,994,187 B, ~266 KB brotli from jsDelivr) compile
  warms on AstraOS intent and driver/snapshot/fs fetch in
  parallel. v86 has no streaming/precompiled-module API, so
  boot still instantiates its own copy from cache.
  **Precomputation** (2026-12-13, Afraz: "answers already
  written"): opening AstraOS instantly shows a pre-drawn desktop
  picture (procedural bloom/taskbar/icons, honest "Starting
  AstraOS…" pill, clicks never fake-launch, Snake/Terminal one
  tap away) that swaps to the real guest only when the pixel
  gate confirms paint. Repeat boots also reuse an IndexedDB
  cache of the decompressed snapshot + fs metadata + prefetch
  manifest (version-keyed, stale images pruned), skipping
  download and gunzip. v86 exposes no persistent JIT translation
  cache API, so translated code blocks cannot be cached across
  boots without forking v86 — the snapshot is the precomputed
  boot. The guest image carries an AstraOS-themed Xfce
  desktop with Lite Browser (multi-tab reader, no JS) and a graphical
  App Store (apk) inside; guest networking is the internet-mode
  selector above. Inside Alpine the package store is `apk` —
  Flathub dropped 32-bit builds, so Flatpak commands are for
  real Fedora only, and guest installs need an internet mode on.

## App Store (real installs in AstraOS; web store browse-only)

Afraz 2026-12-13: "make App Store install real apps not just open
web version". **Real installs happen inside AstraOS**: its
graphical GTK App Store browses the Alpine package index
(26,965 packages, cached APKINDEX + Update index), one-tap
**Install real app** runs `doas apk add --no-cache <pkg>`
streaming the real apk log, then copies the app's `.desktop`
entry to the desktop and enables **Launch**. Installed tab lists
real installed packages with Remove. Featured real apps verified
in the Alpine 3.25 x86 index: GIMP, Inkscape, VLC, Firefox ESR,
LibreOffice, Krita, Kdenlive, OBS Studio, Audacity, Geany,
Telegram, mpv; games include SuperTuxKart, Luanti, OpenTTD.
Blender, Chromium, Thunderbird, Discord, Spotify and VS Code have
**no Alpine x86 package** and are not offered. Guest installs need
an internet mode on; offline shows apk's exact error. Installed
apps do not persist between boots yet.

The web App Store (`?app=appstore`) is **browse-only**: real
Flathub catalog data through the gated `/api/appstore` proxy,
mapped to the verified Alpine apk package when one exists
(`apkEquivalentFor` in `shared/appstore.mjs`) with an "Open
AstraOS to install" button, or honest "No Alpine package".
No launcher/web-version installs. Flatpak commands remain real
for Fedora/64-bit machines only (Flathub has no 32-bit builds).

## MiniCAD 3D + Biology presets

Deep link `?app=minicad`, inspired by Google 3D presets. A real
**WebGL** 3D viewport (hand-rolled WebGL1 in
`src/minicadWebgl.ts`, no new dependencies; smooth normals,
lambert + specular, depth-tested, grid floor) plus a mini CAD
editor. Drag/touch to rotate, pinch or scroll to zoom,
shift-drag/two-finger to pan, tap a part to select it, fullscreen
and tilt-to-look (device orientation, permission-gated) toggles.
Labels with leader lines, wireframe, grid, auto-spin. If WebGL is
unavailable, the canvas painter renderer in `src/minicad.ts` is
the fallback and the UI says so.

- **Biology presets** (10, procedural + labelled parts): animal
  cell, plant cell, DNA double helix, heart, brain, bacterium,
  virus, neuron, skull, leaf + chloroplast. Honest limit: these
  are **stylized teaching models**, not medical/anatomical
  accuracy.
- **CAD presets** (11): cube, sphere, cylinder, cone, torus,
  pyramid, gear, house, rocket, car, Blue Smile (glossy blue
  smiley sphere on Minecraft-grass green).
- **Editor**: add shapes (cube/sphere/cylinder/cone/torus/
  pyramid/gear/capsule/prism), select part, move/rotate/scale
  sliders, color + opacity, duplicate/delete, undo, clear,
  owner-scoped autosave, save to Files, export PNG snapshot +
  JSON model, import JSON (validated/sanitized, shapes only,
  clamped, max 140 parts, no eval).
- **AI**: `minicad_create` chat tool — describe a model in COMMS
  and the AI builds it as structured parts JSON, validated
  client-side, opened in MiniCAD and saved to Files.
- **Press & sculpt**: hit the sculpt button and press/drag
  directly on the mesh — vertices deform under a cosine-falloff
  brush (size + strength sliders) in push / pull / smooth /
  inflate / pinch / flatten modes, touch and mouse, on biology
  and CAD presets alike. Mirror-X symmetry, sculpt-selected-only,
  undo/redo strokes, reset mesh, subdivide mesh (denser vertices,
  2 levels), smooth-all. Sculpt offsets autosave with the model.
  Dense editable meshes and sculpt math live in
  `src/minicadMesh.ts` (raycast picking, normal recompute).
- **Ultra-realistic, light**: PBR-ish shader (GGX specular,
  fresnel rim, hemisphere + key/fill/rim lights, procedural noise
  bump, wrap-lighting subsurface fake for biology, clearcoat
  lobe, environment gradient, ACES tone mapping + gamma, contact
  ground shadow), matcap-style materials (clay/glossy/metal/
  translucent), wet-heart/glossy-DNA per-part specular. No texture
  downloads, repeated parts batched into single draw calls.
  Quality selector Auto/Ultra/Lite: Auto measures fps and scales
  DPR, detail, shadow and mesh level so phones stay smooth;
  face caps ~60k Lite / ~200k laptop Ultra. WebGL2 preferred,
  WebGL1 next, canvas painter last. This is a WebGL 3D viewport
  experience, not camera AR.


## Axlion MCP server

Other AIs can call Axlion as MCP tools. Remote **Streamable HTTP**
(stateless, JSON responses, no SSE stream), protocol versions
2025-06-18 / 2025-03-26 / 2024-11-05, at:

```
POST https://axlion.vercel.app/api/mcp
```

Auth is the Axlion security code, as an `x-axlion-code` header (or
`Authorization: Bearer <code>`). Fail-closed: 503 when
`AXLION_ACCESS_CODE` is unset on the host, 401 when wrong. Keep the
code in your MCP client's secret/env settings — **never commit it**.

**ChatGPT / OAuth clients:** Axlion is also its own OAuth 2.1
authorization server (authorization code + PKCE S256, dynamic client
registration, Client ID Metadata Documents). Discovery:
`/.well-known/oauth-protected-resource` and
`/.well-known/oauth-authorization-server`; endpoints `/oauth/authorize`,
`/oauth/token`, `/oauth/register`. A 401 from `/api/mcp` carries a
`WWW-Authenticate: Bearer resource_metadata="…"` challenge. To connect
in ChatGPT: Settings → Connectors → Advanced → Developer mode on →
Create connector → MCP server URL `https://axlion.vercel.app/api/mcp`,
authentication OAuth → Connect → type the Axlion security code on the
Axlion authorize page → Allow. ChatGPT only receives a scoped,
expiring token (7-day access, 30-day refresh); the code itself never
leaves the authorize page, and rotating `AXLION_ACCESS_CODE` revokes
every OAuth token. The direct bearer-code gate above is unchanged.

Tools: `axlion_status`, `axlion_chat`, `axlion_voice` (ElevenLabs
MP3 audio content), `grolo_generate` + `grolo_status` (slow Kaggle
job, 20s max, poll for the video URL), `animatus_create` and
`minicad_create` (validated spec JSON to open in the app — no
server-side render/export), `neois_run` (plan → workers → synthesis,
text only), `appstore_search` (Flathub), `browse_page` (sessionless,
SSRF-guarded, untrusted content labelled), `self_heal_run`
(deterministic checks, report only). Tool failures return MCP
`isError` content. Settings in the app shows the endpoint + a copyable
config with a placeholder code.

**Visible view links:** every tool result carries `viewUrl`/`openUrl`
(also printed as `Open in Axlion: …` in the text content) — a direct
`https://axlion.vercel.app/?app=<app>&s=<encoded spec/state>` link.
Show it to the user: clicking opens Axlion on that exact result —
MiniCAD with the model loaded, Animatus with the animation loaded,
the Grolo queue with the job (finished clip playable), Arkons with
the run result, Browser/App Store prefilled, Self-Heal/chat/voice
summaries in a panel. The security-code gate still applies on load;
no code or secret is ever in the URL (sensitive keys/query params are
scrubbed server-side). Links are size-capped (14,000 chars): an
oversized spec degrades to a flagged `viewUrlTruncated` app link and
the full spec stays in `structuredContent`.

Claude Code:

```bash
claude mcp add --transport http axlion https://axlion.vercel.app/api/mcp \
  --header "x-axlion-code: YOUR_AXLION_SECURITY_CODE"
```

Cursor / generic `mcp.json`:

```json
{
  "mcpServers": {
    "axlion": {
      "type": "http",
      "url": "https://axlion.vercel.app/api/mcp",
      "headers": { "x-axlion-code": "YOUR_AXLION_SECURITY_CODE" }
    }
  }
}
```

Stdio-only clients: `mcp/axlion-mcp-stdio.mjs` proxies stdio JSON-RPC
to the remote endpoint, code from the environment only:

```json
{
  "mcpServers": {
    "axlion": {
      "command": "node",
      "args": ["/path/to/axlion/mcp/axlion-mcp-stdio.mjs"],
      "env": { "AXLION_ACCESS_CODE": "YOUR_AXLION_SECURITY_CODE" }
    }
  }
}
```

## Challenge

If you can guess the access code, congratulations — you're a dev. Here's a hint: "This is the SHA-512 hash of the access code: 730aafb52bf65d995c4c21676027d52a84ac16c4c8ce3fa79823be98e6cc4fe315042341cf8db36cd159b739459fc7b8051d19401aafe4a90a79608482884cc6. Guess it and you win."

## Recommendation algorithm (local only)
Browser "Recommended pages" + MiniCAD "Recommended CAD tools & presets"
rails rank candidates by decayed tag affinity from on-device signals
(pages visited, presets/sculpt tools used, AI inventions created).
Signals live only in localStorage (`axlionReco:<owner>`, capped 300,
query strings stripped), never sent to any server/model/analytics.
Every pick explains why; dismiss (×), Reset learning, and Turn off
are in the rail. Logic: `shared/recommend.mjs`.

## AstraOS virtual SSD (local)
Persistent guest disk backed by IndexedDB (`axlion-astraos-ssd`) on
this device, 4 GB virtual capacity capped by the browser storage
quota in the used/total UI. Files live in the guest at `~/ssd`:
injected on boot via v86 `create_file`, extracted on Sync / Power
off via serial `find` + `read_file`, so AstraOS file pickers and
save dialogs use the SSD only. The 💾 SSD panel is a file manager
for the SSD only; real device files move only through the explicit
Import from device / Export to device actions. Everything outside
`~/ssd` still resets at power off. Logic: `shared/virtualSsd.mjs`,
store/sync: `src/virtualSsd.ts`, UI: `src/VirtualSsdPanel.tsx`.

## Lightning restart (manual click, auto-resume)

Heavy jobs show a live 4h session countdown in the Arkons family-computer
panel. **Checkpoint + open Lightning (you click Restart)** records a
checkpoint request in the queue (the worker saves the real checkpoint at
its next boundary — the panel says requested vs saved honestly), opens
Lightning Studios, and Afraz clicks Restart himself. Axlion never
auto-clicks Lightning's UI. The panel then polls the queue every 15s
with an auto-resume countdown; Render re-claims the job from its
checkpoint once the Studio is back.

Redeploy note 2026-12-16: quota writer + Lightning checkpoint (c2a7a35) redeployed after Vercel deploy failure.

## n4m 1.1

n4m (all lowercase) is the personal agent in the sidebar with a real
textbox chat: open chat replies come from one pinned brain model
(server-side only, internal id never shown in the UI — the panel shows
only n4m, and no fallback model ever answers under its name; a brain
outage is an honest error) with device-memory context, and
deterministic local tools run in code — "remember ...", "search
memory ...", "forget ..." (creates an approval; approving executes
only that local delete), "propose approval: ...", "list approvals",
"open chat". Memory is local to this device, owner-scoped.
Approving an external action records the decision only — nothing
external runs, sends, or spends from approval alone.
