// AstraOS Calculator app logic: safe arithmetic, no eval.
export function calculate(expr) {
  const tokens = String(expr ?? '').match(/\d+(?:\.\d+)?|[+\-*/()]/g);
  if (!tokens || tokens.join('') !== String(expr).replace(/\s/g, '')) {
    return { ok: false, error: 'Use numbers and + - * / ( ) only.' };
  }
  let pos = 0;
  const peek = () => tokens[pos];
  function parseExpr() {
    let v = parseTerm();
    while (peek() === '+' || peek() === '-') {
      const op = tokens[pos++]; const r = parseTerm();
      v = op === '+' ? v + r : v - r;
    }
    return v;
  }
  function parseTerm() {
    let v = parseFactor();
    while (peek() === '*' || peek() === '/') {
      const op = tokens[pos++]; const r = parseFactor();
      if (op === '/' && r === 0) throw new Error('Cannot divide by zero.');
      v = op === '*' ? v * r : v / r;
    }
    return v;
  }
  function parseFactor() {
    const t = tokens[pos++];
    if (t === '(') { const v = parseExpr(); if (tokens[pos++] !== ')') throw new Error('Missing ).'); return v; }
    if (t === '-') return -parseFactor();
    const n = Number(t);
    if (!Number.isFinite(n)) throw new Error('Bad number.');
    return n;
  }
  try {
    const value = parseExpr();
    if (pos !== tokens.length || !Number.isFinite(value)) throw new Error('Bad expression.');
    return { ok: true, value: Math.round(value * 1e10) / 1e10 };
  } catch (e) { return { ok: false, error: e.message }; }
}
