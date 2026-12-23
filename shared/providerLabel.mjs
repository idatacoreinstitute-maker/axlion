// UI branded-only (Afraz): raw provider/model/env names never reach
// chat labels, degraded notes, or error text. Owner setup screens keep
// env names (he pastes those himself) — this guards user-facing text.
const RAW = /\b(groq|gemini|openrouter|nvidia(?:\s+nim)?|cloudflare(?:\s+workers\s+ai)?|workers\s+ai|kaggle|elevenlabs|hugging\s*face|gpt-oss(?:-\d+b)?|qwen[\w./-]*|llama[\w./-]*|openai|anthropic|claude|cosyvoice\w*)\b/gi;
const ENV_NAME = /\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+(?:_KEY|_TOKEN|_URL|_ID)?\b/g;
const BRANDED = /^(backup route answered|vexeno\b|dextram\b|nemo\b|n4m\b|ironits\b|grolo\b|vono\b|axlion\b|astraos\b)/i;

const BRANDED_MODEL_LABELS = {
  'qwen/qwen3.8-27b': 'Axlion Dextram 3.2',
  'openai/gpt-oss-120b': 'Axlion Nemo 3.3',
  'openai/gpt-oss-20b': 'Axlion Spark 3.1',
  'gemini-4-hydrogen': 'Axlion Nemo 3.4',
  'gemini-helium': 'Axlion Nemo 3.5',
};
/** Response `model` field: branded label only, never the raw id.
 * Unknown fallback-route models stay honest, not invented brands. */
export function brandedModelLabel(model) {
  return BRANDED_MODEL_LABELS[String(model ?? '')] ?? 'Axlion backup route';
}

export function sanitizeProviderLabel(label) {
  const s = String(label ?? '').trim();
  if (!s) return undefined;
  if (BRANDED.test(s) && !RAW.test(s)) { RAW.lastIndex = 0; return s.slice(0, 80); }
  RAW.lastIndex = 0;
  // Old persisted raw labels ("Gemini", "Groq · model") become honest
  // branded text; unknown labels are dropped, never shown raw.
  return RAW.test(s) ? 'backup route answered' : undefined;
}

export function sanitizeProviderText(text) {
  return String(text ?? '')
    .replace(/https?:\/\/\S+/gi, 'the route')
    .replace(ENV_NAME, 'the host setting')
    .replace(RAW, 'backup route')
    .replace(/\b[\w-]+\/[\w.-]+\b/g, 'the model')
    .replace(/(backup route\s*){2,}/gi, 'backup route ')
    .slice(0, 600);
}

export function sanitizeChats(chats) {
  if (!Array.isArray(chats)) return [];
  return chats.map((c) => (c && Array.isArray(c.messages)
    ? { ...c, messages: c.messages.map((m) => {
        if (!m || !('providerLabel' in m)) return m;
        const clean = sanitizeProviderLabel(m.providerLabel);
        const { providerLabel, ...rest } = m;
        return clean ? { ...rest, providerLabel: clean } : rest;
      }) }
    : c));
}

export function sanitizeSteps(steps) {
  if (!Array.isArray(steps)) return [];
  return steps.map(({ providerLabel, actualModel, requestedModel, model, error, ...rest }) => ({
    ...rest, ...(error ? { error: sanitizeProviderText(error) } : {}),
  }));
}
