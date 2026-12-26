// Branded Axlion model picker catalog.
//
// Exact display names (Afraz correction 2026-12-16):
//   Chat:    Astra 1.0, Kobi 1.0/1.1/1.2,
//            Minto 1.0, Winsk 1.0,
//            Axlion Dextram 3.2
//   Names (Afraz 2026-12-19): user-facing labels/roles/notes are
//            branded names ONLY — no underlying engine names in UI.
//            `underlying`/`underlyingLabel` stay honest in code and
//            gated /api/status for verification, never rendered.
//   Create:  Grolo Macher 1.0 (video default — NOT MiniCAD),
//            Grolo Formian 2.0 (legacy video), Grolo Stillmin 1.0
//            (images), Grolo Vono 0.2 (voice), Animatus 2.1 (animation)
//   Invented: Sonaris 0.1 (music), Audion 1.0 (hearing), Sculptor 1.5
//            (MiniCAD), Mendex 1.0 (Self-Heal), Veyra 1.0 (Alta)
//   Versions: Afraz-chosen Dextram 3.2 / Formian 2.0 /
//            Animatus 2.1 kept exactly; the rest invented 2026-12-17
//            (0.1 = unavailable/pre-release, honest). Every entry
//            carries a `version` field; ids unchanged for stored prefs.
//   Vexeno decides: I careful 120B (1 call), II verification
//            (120B -> Qwen checks -> 120B final, 3 calls), III
//            Ironits debate (120B/Qwen/20B argue, 120B judges,
//            4 calls), IV full orchestration (Ironits Full
//            3x5, 15 calls). Decision presets on the real engines,
//            never new foundation models; I-III decide in COMMS
//            without tools, IV opens Ironits on Full.
//
// Honesty rule: a brand is a picker label/preset, never a claim that a
// new foundation model exists. Every entry names the real underlying
// model/engine and route it actually uses. Chat brands send the exact
// Groq model id the chat function already allowlists; create brands
// open the real app that does that work (they are not chat models and
// never pretend to answer in COMMS). Grolo Stillmin has a real image
// composer in Ironits (Kaggle Z-Image-Turbo submit/poll).
// Sonaris is honestly UNAVAILABLE: music generation is not wired, so
// picking it opens Ironits's Sonaris panel, which says so and
// names Afraz's next step instead of faking a song. Grolo Vono is
// likewise UNAVAILABLE: it is Axlion's own voice model (own-voice
// LoRA on open-license audio), not trained/wired yet. ElevenLabs
// Daniel is an external voice route for spoken replies + Grolo
// character dialogue today — it is NOT Vono and never labelled so.
// Veyra is Alta: Alta has no standalone entry, it appears only on
// Sign Up / Log In pages, so picking Veyra opens the Browser.

export const BRANDED_MODELS = [
  {
    id: 'axlion-astra-1-0',
    label: 'Astra 1.0', version: '1.0', kind: 'chat',
    role: 'Everyday chat',
    underlying: 'openai/gpt-oss-20b',
    underlyingLabel: 'GPT-OSS-20B via Groq',
    route: 'comms', availability: 'ready',
    afrazStep: 'If missing: Afraz pastes GROQ_API_KEY in Vercel Production env, then redeploy.',
    note: 'Astra 1.0 is everyday chat: fast daily conversation with tools.',
    instruction: 'You are Astra 1.0 in Axlion, the everyday chat model. Be warm, direct and useful. Answer first, keep it natural, use tools when they help.',
  },
  {
    id: 'axlion-kobi-1-0',
    label: 'Kobi 1.0', version: '1.0', kind: 'chat',
    role: 'Research',
    underlying: 'openai/gpt-oss-120b',
    underlyingLabel: 'GPT-OSS-120B via Groq',
    route: 'comms', availability: 'ready',
    afrazStep: 'If missing: Afraz pastes GROQ_API_KEY in Vercel Production env, then redeploy.',
    note: 'Kobi 1.0 is research: heavier questions, evidence first, known vs unknown separated. Dextram stays the coder.',
    instruction: 'You are Kobi 1.0 in Axlion, the research model. Dig deep, separate known facts from unknowns, never invent sources or citations; cite only tool results you actually received. Structure: answer, evidence, unknowns.',
  },
  {
    id: 'axlion-kobi-1-1',
    label: 'Kobi 1.1', version: '1.1', kind: 'chat',
    role: 'Research · deep variant',
    underlying: 'gemini-4-hydrogen',
    underlyingLabel: 'Gemini 4 Hydrogen (gemini-4-hydrogen) via Gemini API, free tier',
    route: 'comms', availability: 'ready',
    afrazStep: 'If missing: Afraz pastes GEMINI_API_KEY in Vercel Production env, then redeploy.',
    note: 'Kobi 1.1 is a deep research variant with tools, free tier. If it is unavailable the backup route answers instead and the reply says so.',
    instruction: 'You are Kobi 1.1 in Axlion, a deep research variant. Dig deep, separate known facts from unknowns, never invent sources or citations; cite only tool results you actually received.',
  },
  {
    id: 'axlion-kobi-1-2',
    label: 'Kobi 1.2', version: '1.2', kind: 'chat',
    role: 'Research · fast variant',
    underlying: 'gemini-helium',
    underlyingLabel: 'Gemini Helium (gemini-helium) via Gemini API, free tier',
    route: 'comms', availability: 'ready',
    afrazStep: 'If missing: Afraz pastes GEMINI_API_KEY in Vercel Production env, then redeploy.',
    note: 'Kobi 1.2 is a fast research variant with tools, free tier. If it is unavailable the backup route answers instead and the reply says so.',
    instruction: 'You are Kobi 1.2 in Axlion, a fast research variant. Answer with evidence first, separate known from unknown, never invent sources or citations.',
  },
  {
    id: 'axlion-minto-1-0',
    label: 'Minto 1.0', version: '1.0', kind: 'chat',
    role: 'Memory · personal context',
    underlying: 'openai/gpt-oss-120b',
    underlyingLabel: 'GPT-OSS-120B via Groq',
    route: 'comms', availability: 'ready',
    afrazStep: 'If missing: Afraz pastes GROQ_API_KEY in Vercel Production env, then redeploy.',
    note: 'Minto 1.0 is memory and personal context: it works from this conversation and saved Axlion context, recalls preferences and prior decisions, and says plainly when something is not in memory instead of inventing it.',
    instruction: 'You are Minto 1.0 in Axlion, the memory and personal-context model. Use only this conversation and provided Axlion context as memory. Recall preferences, prior decisions and open threads when present; when something is not in the provided context, say it is not in memory here instead of inventing it. Never claim memories you were not given.',
  },
  {
    id: 'axlion-winsk-1-0',
    label: 'Winsk 1.0', version: '1.0', kind: 'chat',
    role: 'Speed · instant short answers',
    underlying: 'openai/gpt-oss-20b',
    underlyingLabel: 'GPT-OSS-20B via Groq',
    route: 'comms', availability: 'ready',
    afrazStep: 'If missing: Afraz pastes GROQ_API_KEY in Vercel Production env, then redeploy.',
    note: 'Winsk 1.0 is the speed lane: instant short answers, no deep think, no tools. Pick Astra or Kobi when depth matters.',
    instruction: 'You are Winsk 1.0 in Axlion, the speed lane. Instant short answers only: at most 3 short sentences, answer first, no preamble, no reasoning narration, no lists unless asked.',
  },
  {
    id: 'axlion-dextram-3-2',
    label: 'Axlion Dextram 3.2', version: '3.2',
    kind: 'chat',
    role: 'Coder',
    underlying: 'qwen/qwen3.8-27b',
    underlyingLabel: 'Qwen3.8-27B via Groq',
    route: 'comms',
    availability: 'ready',
    afrazStep: 'If missing: Afraz pastes GROQ_API_KEY in Vercel Production env, then redeploy.',
    note: 'Axlion Dextram 3.2 is the coder: the default chat + tools + code model.',
  },
  {
    id: 'grolo-macher-1-0',
    label: 'Grolo Macher 1.0', version: '1.0',
    kind: 'app',
    role: 'Video · default · 240p grain then inject',
    underlying: 'Wan2.1-T2V-14B',
    underlyingLabel: 'Wan2.1-T2V-14B INT4/NF4 on Kaggle T4 x2 parallel',
    route: 'cluster',
    availability: 'ready',
    afrazStep: 'If missing: Afraz pastes KAGGLE_API_TOKEN (or KAGGLE_USERNAME + KAGGLE_KEY) in Vercel Production env, then redeploy.',
    note: 'Grolo Macher 1.0 is the default video model (named for Mach, speed of sound): grainy 240p preview first, your approval, then upscale + refine injects exact final quality. Benchmark 2026-12-19: parallel T4x2 segments 2.04x faster than Formian sequential, quality bit-identical (SSIM 1.0). Max 20s. Picking it opens the Grolo composer. MiniCAD is Sculptor 1.5.',
  },
  {
    id: 'grolo-formian-2-0',
    label: 'Grolo Formian 2.0', version: '2.0',
    kind: 'app',
    role: 'Video · legacy',
    underlying: 'Wan2.1-T2V-14B',
    underlyingLabel: 'Wan2.1-T2V-14B INT4/NF4 on Kaggle T4 x2',
    route: 'cluster',
    availability: 'ready',
    afrazStep: 'If missing: Afraz pastes KAGGLE_API_TOKEN (or KAGGLE_USERNAME + KAGGLE_KEY) in Vercel Production env, then redeploy.',
    note: 'Grolo Formian 2.0 is legacy video (Macher 1.0 is default), not MiniCAD and not chat, max 20s. Picking it opens the Grolo composer in Ironits. MiniCAD is Sculptor 1.5.',
  },
  {
    id: 'grolo-stillmin',
    label: 'Grolo Stillmin 1.0', version: '1.0',
    kind: 'app',
    role: 'Images',
    underlying: 'Z-Image-Turbo (Grolo image)',
    underlyingLabel: 'Z-Image-Turbo on Kaggle T4 (smoke verified)',
    route: 'cluster',
    availability: 'ready',
    afrazStep: 'If missing: Afraz pastes KAGGLE_API_TOKEN (or KAGGLE_USERNAME + KAGGLE_KEY) in Vercel Production env, then redeploy. First composer submit is the live verification.',
    note: 'Grolo Stillmin 1.0 is images. Picking it opens the Stillmin composer in Ironits: prompt in, queued job, finished PNG back. Cold runs take minutes, not seconds.',
  },
  {
    id: 'grolo-vono',
    label: 'Grolo Vono 0.2', version: '0.2',
    kind: 'app',
    role: 'Own voice · Phase E approved',
    underlying: 'Grolo Vono 0.2 Phase E own-voice LoRA adapter-best.pt sha256 8e127677ee9c0ebfa517ffc582bc27fa20bc1aedd94f2d4e6868f047359648ef',
    underlyingLabel: 'Own-voice LoRA Phase E approved 2026-12-21 · awaiting GPU runner for synthesis',
    route: 'cluster',
    availability: 'ready',
    afrazStep: 'Afraz step: approve a GPU runner lane (Kaggle/Render/Lightning) loading the Phase E adapter, then paste VONO_RUNNER_URL + VONO_RUNNER_TOKEN in Vercel Production env and redeploy. Samples play now; synthesis queues only after approval.',
    note: 'Grolo Vono 0.2 is Axlion own voice model: Phase E adapter approved by Afraz 2026-12-21, samples playable in Ironits. Synthesis needs a GPU runner and approval before burn — until a runner connects it is honestly unavailable for new lines, never faked. An external voice route is used today for spoken replies and Grolo character dialogue; that external voice is not Vono. Picking Vono opens its panel in Ironits.',
  },
  {
    id: 'animatus-2-1',
    label: 'Animatus 2.1', version: '2.1',
    kind: 'app',
    role: 'Animation',
    underlying: 'Animatus',
    underlyingLabel: 'Animatus scene spec + paint studio',
    route: 'animatus',
    availability: 'ready',
    afrazStep: 'No Afraz step: runs in-browser.',
    note: 'Animatus 2.1 opens Animatus: AI scene specs painted frame by frame on canvas, instant in-browser, no Kaggle queue.',
  },
  {
    id: 'sonaris',
    label: 'Sonaris 0.1', version: '0.1',
    kind: 'app',
    role: 'Music',
    underlying: 'Open-license music dataset (prep)',
    underlyingLabel: '855-track open-license manifest prep · generation UNAVAILABLE',
    route: 'cluster',
    availability: 'unavailable',
    afrazStep: 'Afraz step: approve downloading the 855-track dataset + filling pop/sad/phonk gaps, then approve a training/model choice. No env var makes Sonaris 0.1 work yet.',
    note: 'Sonaris 0.1 is music and is UNAVAILABLE: the open-license dataset (855 tracks selected: rock, sad, hi-fi, lo-fi, pop, Brazilian phonk) is prep only — no audio downloaded, no model trained, generation not wired. Picking it opens the Sonaris panel in Ironits, which says exactly that and does not fake a song.',
  },
  {
    id: 'audion',
    label: 'Audion 1.0', version: '1.0',
    kind: 'app',
    role: 'Hearing',
    underlying: 'Web Audio analysis',
    underlyingLabel: 'On-device FFT / tempo / pitch / spectrogram analysis',
    route: 'hearing',
    availability: 'ready',
    afrazStep: 'No Afraz step: runs on-device.',
    note: 'Audion 1.0 is hearing: on-device audio analysis (FFT, tempo, pitch, spectrogram, transcript alignment) in the Hearing app. Nothing is uploaded.',
  },
  {
    id: 'sculptor',
    label: 'Sculptor 1.5', version: '1.5',
    kind: 'app',
    role: 'MiniCAD',
    underlying: 'MiniCAD 3D',
    underlyingLabel: 'MiniCAD 3D editor + validated scene specs',
    route: 'minicad',
    availability: 'ready',
    afrazStep: 'No Afraz step: runs in-browser.',
    note: 'Sculptor 1.5 is MiniCAD: it opens the MiniCAD 3D editor. Shapes are validated specs rendered in WebGL, not a separate foundation model. Grolo Macher 1.0 is video, not MiniCAD.',
  },
  {
    id: 'mendex',
    label: 'Mendex 1.0', version: '1.0',
    kind: 'app',
    role: 'Self-Heal',
    underlying: 'Self-Heal Break Lab',
    underlyingLabel: 'Self-Heal deterministic checks + Pass/No inbox',
    route: 'selfheal',
    availability: 'ready',
    afrazStep: 'No Afraz step: Pass/No inbox only, never auto-applies.',
    note: 'Mendex 1.0 is Self-Heal: Axlion attacks safe surfaces, confirmed findings go to your Pass/No inbox, and no patch is ever auto-applied.',
  },
  {
    id: 'veyra',
    label: 'Veyra 1.0', version: '1.0',
    kind: 'app',
    role: 'Alta',
    underlying: 'Alta controlled login',
    underlyingLabel: 'Alta alias/OAuth picker on Sign Up / Log In pages',
    route: 'browser',
    availability: 'ready',
    afrazStep: 'If ADDY_API_KEY is missing, Alta alias creation is unavailable (OAuth picker still opens): Afraz pastes ADDY_API_KEY in Vercel Production env, then redeploy.',
    note: 'Veyra 1.0 is Alta: Alta has no standalone entry — it appears only when a Sign Up or Log In button is clicked. Picking Veyra opens the Browser; open a signup/login page there and Alta offers the alias/OAuth picker.',
  },
  {
    id: 'vexeno-i',
    label: 'Vexeno I 1.0', version: '1.0',
    kind: 'chat',
    role: 'Decides · careful',
    oneLiner: 'Decides careful · one Kobi call',
    underlying: 'openai/gpt-oss-120b',
    underlyingLabel: 'GPT-OSS-120B via Groq, careful decision prompt',
    route: 'comms',
    availability: 'ready',
    afrazStep: 'If missing: Afraz pastes GROQ_API_KEY in Vercel Production env, then redeploy.',
    note: 'Vexeno I 1.0 decides careful: one Kobi 1.0 call with a careful decision prompt (options, main risk, one decision, next action). Decision only, no Axlion tools.',
  },
  {
    id: 'vexeno-ii',
    label: 'Vexeno II 1.0', version: '1.0',
    kind: 'chat',
    role: 'Decides · verification',
    oneLiner: 'Decides + verification · Kobi → Dextram checks → Kobi final (3 calls)',
    underlying: 'openai/gpt-oss-120b',
    underlyingLabel: 'GPT-OSS-120B decides, Qwen3.8-27B verifies, GPT-OSS-120B finals, via Groq',
    route: 'comms',
    availability: 'ready',
    afrazStep: 'If missing: Afraz pastes GROQ_API_KEY in Vercel Production env, then redeploy.',
    note: 'Vexeno II 1.0 decides with verification: Kobi 1.0 drafts the decision, Axlion Dextram 3.2 checks it for wrong facts, missed options and risks, then Kobi gives the corrected final. 3 real calls. Decision only, no Axlion tools.',
  },
  {
    id: 'vexeno-iii',
    label: 'Vexeno III 1.0', version: '1.0',
    kind: 'chat',
    role: 'Decides · Ironits debate',
    oneLiner: 'Ironits debate · Kobi vs Dextram vs Astra, Kobi judges (4 calls)',
    underlying: 'openai/gpt-oss-120b',
    underlyingLabel: 'GPT-OSS-120B + Qwen3.8-27B + GPT-OSS-20B debate, GPT-OSS-120B judges, via Groq',
    route: 'comms',
    availability: 'ready',
    afrazStep: 'If missing: Afraz pastes GROQ_API_KEY in Vercel Production env, then redeploy.',
    note: 'Vexeno III 1.0 is an Ironits debate: Kobi 1.0, Axlion Dextram 3.2 and Astra 1.0 each argue their own decision in parallel, then Kobi judges one winner. 4 real calls. Decision only, no Axlion tools.',
  },
  {
    id: 'vexeno-iv',
    label: 'Vexeno IV 1.0', version: '1.0',
    kind: 'app',
    role: 'Decides · full orchestration',
    oneLiner: 'Full orchestration · Ironits 3×5 Full (15 calls)',
    underlying: 'Ironits orchestra',
    underlyingLabel: 'Ironits 3 rows × 5 slots Full preset reusing Qwen3.8-27B / GPT-OSS-120B / GPT-OSS-20B via Groq',
    route: 'cluster',
    availability: 'ready',
    afrazStep: 'If missing: Afraz pastes GROQ_API_KEY in Vercel Production env, then redeploy.',
    note: 'Vexeno IV 1.0 is full orchestration: picking it opens Ironits with every slot on (Full preset, 3 rows × 5 slots = 15 real calls reusing the Dextram/Kobi/Astra engines). It is not a single bigger model, and 15 calls can hit free-tier rate limits.',
  },
  {
    id: 'dextram-forge', label: 'Dextram Forge 3.2', version: '3.2', kind: 'chat',
    role: 'Codes · self-check + fix', oneLiner: 'Codes + self-check + fix · Dextram ×3 calls',
    underlying: 'qwen/qwen3.8-27b', underlyingLabel: 'Qwen3.8-27B via Groq, draft/check/fix passes',
    route: 'comms', availability: 'ready',
    afrazStep: 'If missing: Afraz pastes GROQ_API_KEY in Vercel Production env, then redeploy.',
    note: 'Dextram Forge 3.2 is an effort preset on Axlion Dextram 3.2: draft, static self-check, fix. 3 calls, and the check is not a test run.',
  },
  {
    id: 'dextram-ship', label: 'Dextram Ship 3.2', version: '3.2', kind: 'chat',
    role: 'Codes · forge + deploy plan', oneLiner: 'Forge + deploy plan · Dextram ×4 calls, approval-gated',
    underlying: 'qwen/qwen3.8-27b', underlyingLabel: 'Qwen3.8-27B via Groq + approval-gated deploy planner',
    route: 'comms', availability: 'ready',
    afrazStep: 'If missing: Afraz pastes GROQ_API_KEY in Vercel Production env, then redeploy. Deploy itself needs Afraz approval of exact target + URL.',
    note: 'Dextram Ship 3.2 is Forge plus a deploy plan. 4 Dextram calls. A website reply gets a Publish button using the same Cloudflare Pages route as Ironits: approval tap first, free name.pages.dev, live-verified. It never deploys/publishes by itself and never claims deployed.',
  },
  {
    id: 'dextram-deep', label: 'Dextram Deep 3.2', version: '3.2', kind: 'chat',
    role: 'Codes · Ironits review', oneLiner: 'Ironits coding · Dextram → Kobi review → Dextram patch + gate (4 calls)',
    underlying: 'qwen/qwen3.8-27b', underlyingLabel: 'Qwen3.8-27B drafts/patches, GPT-OSS-120B reviews, via Groq',
    route: 'comms', availability: 'ready',
    afrazStep: 'If missing: Afraz pastes GROQ_API_KEY in Vercel Production env, then redeploy.',
    note: 'Dextram Deep 3.2 is Ironits coding: Dextram drafts, Kobi 1.0 reviews architecture, Dextram patches and gates. 4 calls.',
  },
];

export const BRANDED_MODEL_IDS = BRANDED_MODELS.map((m) => m.id);

/** Earlier picker ids stored in prefs, mapped to the exact-name
 * roster so an old selection lands on the same real engine:
 * Old Spark ids -> Astra 1.0, old Nemo/GPT/Gravon -> Kobi 1.0,
 * Dextram/Dextram3.2/Qwen -> Axlion Dextram 3.2, Grolo/Formian/
 * Formian2 -> Grolo Formian 2.0 (video, not MiniCAD), Stillmin ->
 * Grolo Stillmin, Vono -> Grolo Vono, Auricle -> Audion. Chordex
 * (old orchestra label, retired) -> Axlion Dextram 3.2 default. */
export const LEGACY_BRANDED_MODEL_IDS = {
  // Booted 2026-12-26: Spark -> Astra, Nemo -> Kobi (same engines,
  // old stored prefs/chats land on the renamed brand, never break).
  'axlion-spark-3-1': 'axlion-astra-1-0',
  spark: 'axlion-astra-1-0',
  'spark-3-1': 'axlion-astra-1-0',
  'axlion-nemo': 'axlion-kobi-1-0',
  'axlion-nemo-3-4': 'axlion-kobi-1-1',
  'axlion-nemo-3-5': 'axlion-kobi-1-2',
  helium: 'axlion-kobi-1-2', 'spark-helium': 'axlion-kobi-1-2', 'nemo-helium': 'axlion-kobi-1-2',
  hydrogen: 'axlion-kobi-1-1', 'spark-hydrogen': 'axlion-kobi-1-1', 'nemo-hydrogen': 'axlion-kobi-1-1',
  nemo: 'axlion-kobi-1-0',
  gpt: 'axlion-kobi-1-0',
  gravon: 'axlion-kobi-1-0',
  astra: 'axlion-astra-1-0', kobi: 'axlion-kobi-1-0',
  minto: 'axlion-minto-1-0', winsk: 'axlion-winsk-1-0',
  dextram: 'axlion-dextram-3-2',
  'dextram-3-2': 'axlion-dextram-3-2',
  qwen: 'axlion-dextram-3-2',
  grolo: 'grolo-macher-1-0', macher: 'grolo-macher-1-0', 'macher-1': 'grolo-macher-1-0',
  formian: 'grolo-formian-2-0',
  'formian-2': 'grolo-formian-2-0',
  stillmin: 'grolo-stillmin',
  vono: 'grolo-vono',
  auricle: 'audion',
  chordex: 'axlion-dextram-3-2',
  'vexeno-1': 'vexeno-i',
  vexeno1: 'vexeno-i',
  'vexeno-2': 'vexeno-ii',
  vexeno2: 'vexeno-ii',
  'vexeno-3': 'vexeno-iii',
  vexeno3: 'vexeno-iii',
  'vexeno-4': 'vexeno-iv',
  vexeno4: 'vexeno-iv',
};

export function brandedModelById(id) {
  const canonical = LEGACY_BRANDED_MODEL_IDS[id] ?? id;
  return BRANDED_MODELS.find((m) => m.id === canonical) ?? null;
}

/** Chat brand whose underlying Groq model matches, else Axlion
 * Dextram 3.2 (Qwen) default. */
export function brandForChatModel(model) {
  return (
    BRANDED_MODELS.find((m) => m.kind === 'chat' && m.underlying === model)?.id ??
    'axlion-dextram-3-2'
  );
}

/** Stored picker value may be missing/garbage/legacy (old prefs):
 * legacy ids resolve to their exact-name brand, anything else falls
 * back to the brand matching the stored raw chat model. */
export function normalizeBrandedModel(value, fallbackChatModel) {
  return brandedModelById(value)?.id ?? brandForChatModel(fallbackChatModel);
}

/**
 * What picking a brand does. Chat brands only change the exact Groq
 * model sent to /api/chat; app brands navigate to the real app and
 * leave the last chat model untouched.
 */
export function brandedSelectionAction(id) {
  const entry = brandedModelById(id) ?? brandedModelById('axlion-dextram-3-2');
  if (entry.kind === 'chat') {
    return { type: 'chat', id: entry.id, model: entry.underlying, note: entry.note, availability: entry.availability, afrazStep: entry.afrazStep, oneLiner: entry.oneLiner ?? null };
  }
  return { type: 'app', id: entry.id, view: entry.route, note: entry.note, availability: entry.availability, afrazStep: entry.afrazStep, oneLiner: entry.oneLiner ?? null };
}

export function brandedOptionLabel(entry) {
  // Vexeno tiers carry a picker one-liner: label + how it decides +
  // call count, one line, no engine essay.
  if (entry.oneLiner) return `${entry.label} — ${entry.oneLiner}`;
  // Branded names only in UI (Afraz 2026-12-19): underlyingLabel is
  // code/status honesty, never rendered in the picker.
  return `${entry.label} — ${entry.role}`;
}
