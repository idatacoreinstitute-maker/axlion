// Command palette (⌘K Quick jump) matching: pure, shared by the
// Axlion UI and its tests. Every query token must match somewhere in
// the label, hint, or keywords; label matches rank first.

function normalize(value) {
  return String(value ?? '').toLowerCase().trim();
}

export function filterPaletteItems(items, query, limit = 12) {
  const tokens = normalize(query).split(/\s+/).filter(Boolean);
  const scored = [];
  items.forEach((item, index) => {
    const label = normalize(item.label);
    const haystack = normalize(
      [item.label, item.hint ?? '', item.keywords ?? ''].join(' '),
    );
    if (!tokens.every((token) => haystack.includes(token))) return;
    let score = index;
    if (tokens.length > 0) {
      if (label.startsWith(tokens[0])) score -= 1000;
      else if (label.includes(tokens[0])) score -= 500;
    }
    scored.push({ item, score });
  });
  scored.sort((a, b) => a.score - b.score);
  return scored.slice(0, Math.max(0, limit)).map(({ item }) => item);
}

export function movePaletteIndex(current, delta, count) {
  if (count <= 0) return 0;
  return ((current + delta) % count + count) % count;
}
