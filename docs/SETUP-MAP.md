# Axlion setup map — env var names only

Audited 2026-12-24 (overnight chunk C) against every env name referenced
in `netlify/lib/`, `netlify/functions/`, and `api/` (`api/[name].mjs`
delegates to the Netlify functions), cross-checked against
`.env.example` and the README setup sections.

**Names only — never write a value in this file, in code, in chat, or
in the repo.** Afraz (or Shohel, where marked parent-owned) pastes
values himself; Muse never touches a key value. After pasting in
Vercel, redeploy. Server secrets never get a `VITE_` twin: the only
browser-visible pair is the publishable Supabase URL + anon key
(RLS-protected, `supabase/schema.sql`).

**Status column:** `Unknown` = not verified in this audit (no live env
was read). The honest check is the gated, names-only status panel
(Settings / Ironits, backed by `/api/status` `config` groups from
`netlify/lib/config.mjs`) — it reports present/missing per group
without exposing values. `Known pending` = a paste/setup step was
still open in the 2026-12-24 project notes. Nothing below is marked
done on guesswork.

**Where:** "Vercel Production" = Vercel → axlion project → Settings →
Environment Variables → Production, then redeploy (Netlify UI mirrors
the same names if that host is ever used). Local dev: copy
`.env.example` to `.env` (gitignored) and fill in locally.

## Gate + core

| Env var | Purpose | Who pastes / where | Status |
| --- | --- | --- | --- |
| `AXLION_ACCESS_CODE` | **Required** security gate code; without it Axlion stays locked. Also keys OAuth token signing (rotating it revokes OAuth tokens) | Afraz, Vercel Production | Unknown (verify in status panel) |
| `AXLION_BASE_URL` | Optional base-URL override; falls back to `VERCEL_URL`, then `https://axlion.vercel.app` | Afraz, Vercel Production (optional) | Unknown; safe unset |
| `AXLION_PUBLIC_ORIGIN` | Optional OAuth issuer-origin override (`netlify/lib/oauth.mjs`) | Afraz, Vercel Production (optional) | Unknown; safe unset. **Missing from `.env.example` and README** |
| `VERCEL_URL` | Platform-provided deployment URL (fallback for base URL) | Nobody — Vercel sets it | Done by platform; never paste |
| `CHROMIUM_EXECUTABLE_PATH` | Optional system-Chromium path for the browse function; otherwise bundled Chromium | Host operator only | Unknown; safe unset |
| `AXLION_GITHUB_TOKEN` | Fine-grained PAT so Axlion can create private GitHub repos (Administration + Contents read/write) | Afraz, Vercel Production (Secret) | Unknown |

## Chat providers (Groq primary, free fallback chain)

Only providers whose key is set are tried, in chain order:
Groq → Gemini → Cloudflare → OpenRouter → SambaNova → NVIDIA NIM →
Mistral → Cerebras (`netlify/lib/providers.mjs`). At least one alt
key must exist or Groq quota-out stops chat.

| Env var | Purpose | Who pastes / where | Status |
| --- | --- | --- | --- |
| `GROQ_API_KEY` | Primary chat route | Afraz, Vercel Production | Unknown (verify) |
| `GEMINI_API_KEY` | Fallback 1 (first-choice alt, no card) | Afraz, Vercel Production | Unknown |
| `CLOUDFLARE_WORKERS_AI_TOKEN` | Fallback 2 preferred token (needs Account → Workers AI → Read) | Afraz, Vercel Production | Known pending paste (2026-12-24 notes). **Missing from `.env.example`** |
| `CLOUDFLARE_API_TOKEN` | Fallback 2 alternate (shared token) **and** Cloudflare Pages publish (Pages: Edit) | Afraz, Vercel Production | Unknown; one token may lack the other permission — see provider error text |
| `CLOUDFLARE_ACCOUNT_ID` | Required with either Cloudflare token (Workers AI URL + Pages publish) | Afraz, Vercel Production | Unknown |
| `OPENROUTER_API_KEY` | Fallback 3 chat; also a Grolo Cloud video lane | Afraz, Vercel Production | Unknown |
| `SAMBANOVA_API_KEY` | Fallback 4 | Afraz, Vercel Production | Known pending paste (2026-12-24 notes) |
| `NVIDIA_API_KEY` | Fallback 5 (NIM trial/eval, SMS verify at signup, no card) | Afraz, Vercel Production | Known pending paste (2026-12-24 notes) |
| `MISTRAL_API_KEY` | Fallback 6, only if a key already exists | Afraz, Vercel Production | Unknown |
| `CEREBRAS_API_KEY` | Fallback 7, only if a key already exists | Afraz, Vercel Production | Unknown |
| `AXLION_<PROVIDER>_MODEL` | Optional per-provider model override, e.g. `AXLION_GROQ_MODEL`, `AXLION_GEMINI_MODEL` (provider ids: groq, gemini, cloudflare, openrouter, sambanova, nvidia, mistral, cerebras) | Afraz, Vercel Production (optional) | Unknown; safe unset. In README, **missing from `.env.example`** |

## Voice, Grolo, GPU lanes

| Env var | Purpose | Who pastes / where | Status |
| --- | --- | --- | --- |
| `ELEVENLABS_API_KEY` | External character voice (never labelled Vono) | Afraz, Vercel Production | Unknown |
| `VONO_RUNNER_URL` | Vono 0.2 GPU runner endpoint (approval before any burn) | Afraz, Vercel Production, after runner approved | Known pending — awaiting runner |
| `VONO_RUNNER_TOKEN` | Shared token for that runner | Afraz, Vercel Production | Known pending — awaiting runner |
| `KAGGLE_API_TOKEN` | Kaggle GPU lane (Grolo/Stillmin notebook runs) | Afraz, Vercel Production | Unknown |
| `KAGGLE_USERNAME` + `KAGGLE_KEY` | Alternate Kaggle auth pair instead of the token | Afraz, Vercel Production | Unknown; only needed if no token |
| `AGNES_API_KEY` | Grolo Cloud $0 trial video lane (Flash model only). Provider requires account holder 18+ | **Shohel (parent-owned account)**, Vercel Production | Unknown |
| `AGNES_DAILY_CLIP_CAP` | Optional daily clip cap for the Agnes lane | Afraz/Shohel, Vercel Production (optional) | Unknown; safe unset |
| `SEEDANCE_API_KEY` | Grolo Cloud daily-free video lane | Afraz, Vercel Production | Unknown |
| `REVIRAL_API_KEY` | Grolo Cloud video lane (incl. Lite engine) | Afraz, Vercel Production | Unknown |
| `TOAPIS_API_KEY` | Grolo Cloud video lane | Afraz, Vercel Production | Unknown |
| `LIGHTNING_WORKER_URL` | Lightning heavy-lane worker endpoint (manual Studio restart only, never auto-click) | Afraz — see note below | Unknown |
| `LIGHTNING_WORKER_TOKEN` | Shared token for that worker | Afraz — see note below | Unknown |
| `LIGHTNING_API_KEY` | Lightning quota/status signal (`netlify/lib/quota.mjs`) | Afraz, Vercel Production | Unknown. **Missing from `.env.example` and README** |
| `RENDER_API_KEY` | Render runner quota/status signal | Afraz, Vercel Production | Unknown. **Missing from `.env.example` and README** |

> Lightning note (inconsistency found): `.env.example` and the config
> status step say to set `LIGHTNING_WORKER_URL`/`LIGHTNING_WORKER_TOKEN`
> "on Render", but `netlify/lib/config.mjs` + `quota.mjs` read them
> server-side on Vercel. Until that is reconciled, set the pair in
> **both** Vercel Production and Render so status/quota and the worker
> agree.

## Supabase + Arkon family computer

| Env var | Purpose | Who pastes / where | Status |
| --- | --- | --- | --- |
| `VITE_SUPABASE_URL` | Browser-visible Supabase project URL (publishable) | Afraz, Vercel (all envs the build uses) | Known pending — Supabase sign-in still open (2026-12-24 notes) |
| `VITE_SUPABASE_ANON_KEY` | Browser-visible anon key, safe only with RLS policies | Afraz, Vercel | Known pending (same as above) |
| `SUPABASE_URL` | Server copy; falls back to `VITE_SUPABASE_URL` | Afraz, Vercel Production (optional if VITE_ set) | Unknown |
| `SUPABASE_ANON_KEY` | Server copy; falls back to `VITE_SUPABASE_ANON_KEY` | Afraz, Vercel Production (optional if VITE_ set) | Unknown |
| `SUPABASE_SERVICE_ROLE_KEY` | Runner claim/complete only. **Server-only: never `VITE_`, never frontend/repo/runner** | Afraz, Vercel Production | Unknown |
| `NEOI_OWNER_USER_ID` | The one family-computer owner's Supabase auth user id (exists after Afraz signs in to Supabase in Settings) | Afraz, Vercel Production | Known pending — needs sign-in first |
| `NEOI_RUNNER_TOKEN` | Long random token shared by Vercel + Render runner only | Afraz, Vercel Production + Render | Unknown |
| `NEOI_RUNNER_URL` | Render runner URL (wake ping on approve) | Afraz, Vercel Production | Unknown |

## Arkon email send (one provider is enough)

Provider order when `NEOI_EMAIL_PROVIDER` is unset: Brevo → Mailjet →
Elastic → AgentMail → Resend (`netlify/lib/emailSend.mjs`).

| Env var | Purpose | Who pastes / where | Status |
| --- | --- | --- | --- |
| `NEOI_EMAIL_PROVIDER` | Optional force: `brevo`/`mailjet`/`elastic`/`agentmail`/`resend` | Afraz, Vercel Production (optional) | Unknown; safe unset |
| `NEOI_EMAIL_FROM` | Verified sender address (Brevo/Mailjet/Elastic; optional for Resend) | Afraz, Vercel Production | Unknown. **Missing from `.env.example`** (in README) |
| `NEOI_EMAIL_FROM_NAME` | Optional sender display name | Afraz, Vercel Production (optional) | Unknown; safe unset. **Missing from `.env.example`** |
| `BREVO_API_KEY` | Brevo send (primary free route) | Afraz, Vercel Production | Unknown. **Missing from `.env.example`** (in README) |
| `MAILJET_API_KEY` + `MAILJET_SECRET_KEY` | Mailjet send key pair | Afraz, Vercel Production | Unknown. **Missing from `.env.example`** (in README) |
| `ELASTICEMAIL_API_KEY` | Elastic Email send (preferred name) | Afraz, Vercel Production | Unknown. **Missing from `.env.example`** (in README) |
| `ELASTIC_EMAIL_API_KEY` | Elastic Email send (fallback name) | Afraz, Vercel Production | Unknown; only if the preferred name is not used |
| `AGENTMAIL_API_KEY` | AgentMail send (allowlisted) | Afraz, Vercel Production | Unknown |
| `AGENTMAIL_INBOX_ID` | AgentMail inbox id/address | Afraz, Vercel Production | Unknown |
| `RESEND_API_KEY` | Resend send (alternate) | Afraz, Vercel Production | Unknown. **Missing from `.env.example`** (in README) |

## Alta aliases

| Env var | Purpose | Who pastes / where | Status |
| --- | --- | --- | --- |
| `ADDY_API_KEY` | addy.io API token for Alta signup aliases | Afraz, Vercel Production | Unknown |

## Not host env vars (do not paste anywhere)

`GROLO_JOB_ID`, `GROLO_PROMPT`, `GROLO_DIALOGUE`,
`GROLO_DIALOGUE_AUDIO_PATH` and friends in `netlify/lib/grolo.mjs`
are per-job parameters injected into the Kaggle notebook, not server
env vars. `YOUR_AXLION_SECURITY_CODE` in the README is placeholder
prose, not a var name.

## Gaps vs `.env.example` / README (found 2026-12-24)

Referenced in server code but missing from `.env.example`:
`AXLION_PUBLIC_ORIGIN`, `AXLION_<PROVIDER>_MODEL`,
`BREVO_API_KEY`, `CLOUDFLARE_WORKERS_AI_TOKEN`,
`ELASTICEMAIL_API_KEY`, `ELASTIC_EMAIL_API_KEY`,
`LIGHTNING_API_KEY`, `MAILJET_API_KEY`, `MAILJET_SECRET_KEY`,
`NEOI_EMAIL_FROM`, `NEOI_EMAIL_FROM_NAME`, `RENDER_API_KEY`,
`RESEND_API_KEY`. Of those, also missing from the README:
`AXLION_PUBLIC_ORIGIN`, `CLOUDFLARE_WORKERS_AI_TOKEN` (named in
provider error text only), `LIGHTNING_API_KEY`, `RENDER_API_KEY`.
This map is the fix for the documentation gap; `.env.example` itself
was left untouched in this chunk (outside its edit scope) and should
gain the names above in a follow-up.
