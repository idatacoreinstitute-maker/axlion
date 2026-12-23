// Token-saver (Afraz 2026-12-21: fewer thinking/context tokens).
// Pure helpers, no provider calls: compact history to last N + rolling
// extractive summary, cap output/thinking by tier + task difficulty,
// classify easy tasks for the cheap Spark route, and a safe exact-repeat
// answer cache (never personal/time-sensitive/tool turns).

export const estimateTokens = (text) => Math.ceil(String(text ?? '').length / 4);
export const messagesTokens = (messages) =>
  (messages ?? []).reduce((n, m) => n + estimateTokens(m?.content) + 4, 0);

const HARD_RE = /\b(code|debug|build|app|website|plan|design|architect|prove|proof|math|calculate|essay|story|research|compare|analy[sz]e|explain (?:why|how)|step by step|fix|error|bug)\b/i;
const TOOLY_RE = /\b(open|browse|search|video|animate|animation|3d|model|delete|terminal|file|app|arkon|neoi|astraos|browser|login|sign ?up|email|grolo|animatus|minicad|self.?heal|install|store)\b/i;

/** easy = short, no hard/tool keywords: cheap route + small caps. */
export function classifyTask(text) {
  const t = String(text ?? '').trim();
  if (!t) return 'easy';
  if (t.length > 600 || HARD_RE.test(t)) return 'hard';
  if (t.length <= 160 && !TOOLY_RE.test(t)) return 'easy';
  return 'normal';
}

/** Tier from internal model id (never rendered). */
export function modelTier(model) {
  const m = String(model ?? '');
  if (/(^|[^0-9])20b\b/.test(m) || m.includes('flash-lite')) return 'spark';
  if (m.includes('qwen')) return 'dextram';
  return 'nemo';
}

/**
 * Output cap by tier+difficulty. Easy answers stop early instead of
 * burning the free daily token cap on rambling/thinking.
 */
export function maxTokensFor({ model, text } = {}) {
  const task = classifyTask(text);
  const tier = modelTier(model);
  // Night guard 2026-12-22: thinking tokens count against max_tokens
  // (n4m empty-reply bug). Old 400–2000 caps could be spent entirely
  // thinking on Nemo/Gemini/gpt-oss, returning empty replies that
  // silently fell back. Caps now carry thinking headroom; low
  // reasoning effort below keeps actual spend small.
  if (task === 'easy') return tier === 'spark' ? 1000 : 1600;
  if (task === 'hard') return tier === 'spark' ? 2200 : 3200;
  return tier === 'spark' ? 1400 : 2200;
}

/** Thinking effort for thinking models; null = omit the field. */
export function reasoningEffortFor({ providerModel, text } = {}) {
  const m = String(providerModel ?? '');
  if (!/gpt-oss|gemini|helium|hydrogen/.test(m)) return null;
  const task = classifyTask(text);
  return task === 'hard' ? 'medium' : 'low';
}

/**
 * Easy task + autoRoute opt-in -> Spark (gpt-oss-20b internal).
 * An explicit Nemo/Dextram pick is never silently downgraded: without
 * autoRoute the requested model stands and only caps shrink.
 */
export function routeModel({ requestedModel, text, autoRoute = false } = {}) {
  if (autoRoute && classifyTask(text) === 'easy') return 'openai/gpt-oss-20b';
  return requestedModel;
}

const firstLine = (s, n) => {
  const line = String(s ?? '').replace(/\s+/g, ' ').trim();
  return line.length <= n ? line : `${line.slice(0, n - 1)}…`;
};

/**
 * Last `keepLast` messages verbatim + one rolling summary system
 * message for everything older (extractive: first line of each older
 * user/assistant turn, capped). Orphan tool results at the window
 * edge are dropped so providers never see a tool reply without its
 * assistant tool_calls. Returns { messages, summarized, savedTokens }.
 */
export function compactHistory(messages, { keepLast = 12, summaryMaxChars = 1200 } = {}) {
  const list = Array.isArray(messages) ? messages : [];
  if (list.length <= keepLast) return { messages: list, summarized: 0, savedTokens: 0 };
  let tail = list.slice(-keepLast);
  while (tail.length && tail[0].role === 'tool') tail = tail.slice(1);
  const older = list.slice(0, list.length - tail.length);
  const lines = [];
  for (const m of older) {
    if (m.role !== 'user' && m.role !== 'assistant') continue;
    const line = firstLine(m.content, 140);
    if (line) lines.push(`${m.role === 'user' ? 'User' : 'Axlion'}: ${line}`);
  }
  let summary = lines.join('\n');
  if (summary.length > summaryMaxChars) {
    summary = `…${summary.slice(summary.length - summaryMaxChars + 1)}`;
  }
  const out = summary
    ? [{ role: 'system', content: `Earlier conversation summary (older turns compacted to save tokens):\n${summary}` }, ...tail]
    : tail;
  return {
    messages: out,
    summarized: older.length,
    savedTokens: Math.max(0, messagesTokens(list) - messagesTokens(out)),
  };
}

// ---- Safe exact-repeat cache ----
// Only short, impersonal, non-time-sensitive questions with no tool
// history. Anything personal ("my", "I"), time-bound ("today", "now",
// "latest"), or action-shaped never caches, so no stale personal
// answer can ever be replayed.
const UNCACHEABLE_RE = /\b(i|me|my|mine|we|our|you|your|today|now|latest|current|news|price|weather|time|date|remember|open|delete|send|buy|login|password|code|file|app|video|browse|search)\b/i;
export function cacheableQuestion(text, messages = []) {
  const t = String(text ?? '').trim();
  if (!t || t.length > 160) return false;
  if (UNCACHEABLE_RE.test(t)) return false;
  if ((messages ?? []).some((m) => m.role === 'tool' || m.tool_calls)) return false;
  return classifyTask(t) === 'easy';
}

const hash = (s) => {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36);
};

export class AnswerCache {
  constructor({ ttlMs = 10 * 60_000, max = 100, nowImpl = Date.now } = {}) {
    this.ttlMs = ttlMs; this.max = max; this.nowImpl = nowImpl; this.map = new Map();
  }
  key(model, question) { return `${model}:${hash(String(question).trim().toLowerCase())}`; }
  get(model, question) {
    const k = this.key(model, question);
    const hit = this.map.get(k);
    if (!hit) return null;
    if (this.nowImpl() - hit.at > this.ttlMs) { this.map.delete(k); return null; }
    return hit.content;
  }
  set(model, question, content) {
    if (!content) return;
    if (this.map.size >= this.max) this.map.delete(this.map.keys().next().value);
    this.map.set(this.key(model, question), { content, at: this.nowImpl() });
  }
}
