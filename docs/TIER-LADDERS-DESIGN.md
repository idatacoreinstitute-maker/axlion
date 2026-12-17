# Tier ladders — design only, no build yet (2026-12-16)

Rule: a tier is an effort/route preset on real engines, never a fake bigger
model. Every picker entry states engine + call count + cost. Unavailable
tiers say so. Names Afraz chose stay exact; new tier names need his OK.

## Dextram (coder) — Qwen + great-coding GitHub free routes
GitHub free routes that are real today: GitHub Pages (static hosting),
Actions (CI minutes, public repos free), Codespaces (~60h/mo — too small
for daily), Muse free tier (limited, in-editor only, no API to
Axlion — cannot be a Dextram engine), GitHub Models (retired 2026-07-30).
So "GitHub" in Dextram = build/verify/deploy pipeline, not a model.

- Dextram 3.2 (now): Qwen3.8-27B via Groq, 1 call, chat+tools. Live.
- Dextram Forge (proposed): Qwen writes code -> Axlion runs its test
  harness locally/in-browser -> Qwen fixes failures, max 3 loops.
  Same engine, more passes. Cost 2-4 calls. Buildable now.
- Dextram Ship (proposed): Forge + deploy planner (dextramDeploy.mjs
  exists): secret scan, target pick (Vercel/Pages/Cloudflare/Netlify),
  Afraz approves, push via GitHub connector snapshot, verify live URL.
  Repo creation + Pages enable + Vercel import are Afraz clicks
  (connector limits, documented). Buildable now, approval-gated.
- Dextram Deep (proposed): cluster coding — Qwen drafts, GPT-OSS-120B
  reviews architecture, Qwen patches, tests gate. 3-5 calls, like
  Vexeno II but for code. Buildable now.
- Not offered: "Dextram Ultra = bigger Qwen" — no free route serves a
  bigger coder reliably (OpenRouter free 50/day, SambaNova 20/day are
  fallback lanes in providers.mjs, already wired as fallback, not tiers).

## Spark / Nemo (talk / research)
- Spark 3.1: GPT-OSS-20B, 1 call. Live.
- Nemo: GPT-OSS-120B, 1 call. Live. Nemo+research = Nemo + web search
  tool rounds (already possible via tools; label call count).
- No Spark II: same-engine relabels are fake tiers. Effort goes to Vexeno.

## Vexeno (decides) — live 7c1e536
I careful 120B (1) · II verify (3) · III debate (4) · IV cluster 3x5 (15).

## Grolo Formian (video)
- Formian 2.0: Wan2.1-14B NF4, 4-step Turbo, 832x480/81f segments,
  720x480 out, ~80min/10s. Live route, watermark optional toggle.
- Formian Clean (post-reset job): more steps / no Turbo LoRA trade,
  upscale+denoise post, seam blend. Cost: 2-4x GPU time, quota-gated.
- Formian LoRA: only if 1.3B-path training proves out; 14B full-geometry
  LoRA does not fit free quota (smoke math). Honest unavailable until then.

## Grolo Stillmin (images)
- Stillmin: Z-Image-Turbo bf16 Kaggle, ~7min cold. Composer live,
  first submit = live verification.
- Stillmin Fast: warm-notebook reuse / smaller size preset — same model,
  less waiting. Only claim after measured.

## Grolo Vono (voice)
- Now: ElevenLabs external speech (labelled, not Vono).
- Vono: own voice LoRA on open-license samples — training, unavailable
  until trained + A/B vs ElevenLabs. CosyVoice zero-shot is the bridge
  candidate, needs Afraz go-ahead for GPU A/B.

## Sonaris (music)
- Unavailable: dataset done (956 tracks/1,002 clips), no model trained.
- Sonaris I (future): Stable Audio Open fine-tune/LoRA on Kaggle —
  decision gate + GPU approval first. MusicGen weights CC-BY-NC: blocked
  for shippable use.

## Animatus 2.1 / Sculptor / Audion / Mendex / Veyra
Single-tier tools; effort presets only where real:
- Animatus: Draft (fast spec) vs Studio (paint workstation) — UI modes,
  already exist; don't rename as model tiers.
- Sculptor: Lite/Ultra quality = existing adaptive renderer settings.
- Audion: file/mic/URL routes live; no tiers.
- Mendex: Phase 1 report-only live; Phase 2 guarded branch/PR = future
  tier, needs explicit authorization.
- Veyra: Alta alias/OAuth live in Browser; no tiers.

## Picker presentation
Group by family, tier ladder inside family, each row: name · engine ·
calls/cost · availability. Default stays Dextram 3.2 chat. Tier picks
persist like brandedModel today; old ids alias forward.
