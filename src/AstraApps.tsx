import { Suspense, lazy, useState } from 'react';
import { calculate } from '../shared/calculator.mjs';

// AstraOS features disassembled onto the Axlion sidebar
// (Afraz 2026-12-25): Calculator, Editor, Snake as first-class
// sidebar apps. AstraOS desktop stays as the way back.
const SnakeGame = lazy(() => import('./SnakeGame'));

export function CalculatorApp() {
  const [expr, setExpr] = useState('');
  const [result, setResult] = useState('');
  return (
    <div className="panel-scroll"><section className="panel">
      <h2>Calculator</h2>
      <p className="muted">From AstraOS, now on the sidebar. Status: Ready.</p>
      <form className="field-row" onSubmit={(e) => {
        e.preventDefault();
        const r = calculate(expr);
        setResult(r.ok ? `= ${r.value}` : (r.error ?? 'Error'));
      }}>
        <input className="grow mono" value={expr} onChange={(e) => setExpr(e.target.value)}
          placeholder="12 * (3 + 4)" aria-label="Calculator expression" autoFocus />
        <button className="primary-button" type="submit">=</button>
      </form>
      {result && <p className="mono" role="status">{result}</p>}
    </section></div>
  );
}

export function EditorApp() {
  const [text, setText] = useState(() => {
    try { return localStorage.getItem('axlion-editor-v1') ?? ''; } catch { return ''; }
  });
  return (
    <div className="panel-scroll"><section className="panel">
      <h2>Editor</h2>
      <p className="muted">From AstraOS, now on the sidebar. Saved on this device as you type.</p>
      <textarea className="grow mono" rows={18} value={text} aria-label="Editor text"
        onChange={(e) => {
          setText(e.target.value);
          try { localStorage.setItem('axlion-editor-v1', e.target.value); } catch { /* private mode */ }
        }} />
      <p className="muted small">{text.length} characters · Status: Done (saved locally)</p>
    </section></div>
  );
}

export function SnakeApp() {
  return (
    <div className="panel-scroll"><section className="panel">
      <h2>Snake</h2>
      <p className="muted">From the AstraOS boot screen, now its own sidebar app.</p>
      <Suspense fallback={<p className="muted">Loading Snake…</p>}>
        <SnakeGame active />
      </Suspense>
    </section></div>
  );
}

export default function AstraApps({ view }: { view: string }) {
  if (view === 'calculator') return <CalculatorApp />;
  if (view === 'editor') return <EditorApp />;
  return <SnakeApp />;
}
