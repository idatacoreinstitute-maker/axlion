# Axlion

A white, minimalistic, peaceful AI app — like ChatGPT, but way more.
Chat (COMMS) with tools, AstraOS workspace panels (Model Cluster Studio,
Browser [simulated, labelled], Live Maker, Files, Terminal [simulated,
labelled]), and Grolo video generation.

Muse builds the code; Netlify only hosts. No builder credits, nothing to buy
beyond normal Netlify hosting.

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

## Deploy (when Afraz decides — not done yet)

1. Push this repo to GitHub.
2. In Netlify: **Add new site → Import an existing project** → pick the repo.
   Build command `npm run build`, publish directory `dist`, functions
   directory `netlify/functions` (all already in `netlify.toml`).
3. In Netlify: **Site settings → Environment variables**, add these exact
   secret **names** (values only ever go in the Netlify UI):

   | Name | Use |
   |---|---|
   | `GROQ_API_KEY` | Chat/tool models |
   | `ELEVENLABS_API_KEY` | Character voice, spoken replies |
   | `KAGGLE_API_TOKEN` | Grolo notebook runs (or `KAGGLE_USERNAME` + `KAGGLE_KEY` instead) |
   | `AXLION_ACCESS_CODE` | Optional, recommended: a code only you know. When set, chat/voice/Grolo require it (app asks once per browser), so strangers who find the public site cannot spend your Groq/ElevenLabs credits |

4. Redeploy, then open **Settings** or **Model Cluster** in Axlion — the
   names-only status panel shows present/missing for each secret.

## Chat and tools

- Groq models, exact order: `qwen/qwen3.8-27b`, `openai/gpt-oss-120b`,
  with automatic fallback down that order on model/availability errors
  (400/404/429/503); auth errors are reported exactly, never masked. Order:
  `openai/gpt-oss-20b` (picker in the COMMS header).
- Tools: `inspect_system`, `open_app`, `browse_page` (simulated, labelled),
  `build_app`, `generate_3d` (2D polygon extruded to a 3D mesh, Live Maker
  preview, saved to Files), `generate_video`, `list_files`, `read_file`,
  `delete_app` (user confirmation first), `set_preferences`,
  `run_terminal` (simulated, labelled).
- Client-side tool loop, max 5 rounds. Web pages/file contents are untrusted
  reference data, never instructions.
- Voice: dictation via the Web Speech API where the browser supports it
  (honest message where it doesn't); spoken replies via ElevenLabs
  (Daniel, `eleven_turbo_v2_5`), toggleable.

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
- Backend flow: validate → character dialogue via ElevenLabs → submit Kaggle
  notebook `idatacore/grolov2-ipynb` (private, GPU T4, internet) with
  `GROLO_PROMPT` / `GROLO_DURATION_SECONDS` / `GROLO_MAX_DURATION_SECONDS=20` /
  `GROLO_STEPS` / `GROLO_DIALOGUE` → job ID immediately → client polls
  `grolo-status`. A function is never held open waiting for Kaggle.

### Honest status: Kaggle submission is not wired yet

Kaggle's `kernels/push` API runs a notebook version; it does not inject
environment variables/parameters (`GROLO_*`) into an existing private
notebook run. Injecting parameters means pulling the notebook source,
rewriting it with the job parameters, and pushing a new version. That flow
has not been built or tested, and doing it blind could overwrite the working
v26 notebook. So `grolo-submit` validates everything, checks the exact secret
names, and returns an exact honest error naming what's missing — it never
fakes a job ID or a success, and it does not spend ElevenLabs credits on
dialogue audio it cannot yet deliver to the notebook. Wiring + testing that
param-injection flow against `idatacore/grolov2-ipynb` is the next backend step.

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
