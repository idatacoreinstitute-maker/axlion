// AstraOS Browser hybrid (Afraz 2026-12-19): normal rendered
// pages — CSS layout, images, headings — inside the AstraOS
// Browser window. The tiny guest cannot run Chromium, so the
// host renders with real headless Chromium (/api/browse, same
// engine as Axlion Browser) and this overlay sits exactly over
// the guest Browser window rect. Screenshot is the page; clicks
// and scroll go back to Chromium. Honest limits: screenshot
// head (no video/audio, typing into pages not wired here —
// use Axlion Browser/Alta for logins), each action is a round
// trip. Link protector gates every navigation.
import { useRef, useState } from 'react';
import { callFunction } from './lib';
import { assessLink } from '../shared/linkProtector.mjs';

interface BrowseData {
  ok: boolean; url: string; title: string;
  screenshotBase64: string; screenshotContentType: string;
  scrollY: number; viewport: { width: number; height: number };
}
interface Tab {
  id: number; url: string; title: string; shot: string;
  scrollY: number; history: string[]; histi: number;
}
const HOME = 'https://en.wikipedia.org/wiki/Main_Page';
let nextId = 2;

export default function AstraBrowserHybrid({
  rect, onClose,
}: {
  rect: { left: number; top: number; width: number; height: number };
  onClose: () => void;
}) {
  const [tabs, setTabs] = useState<Tab[]>([
    { id: 1, url: '', title: 'New tab', shot: '', scrollY: 0, history: [], histi: -1 },
  ]);
  const [active, setActive] = useState(1);
  const [address, setAddress] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [warn, setWarn] = useState('');
  const busyRef = useRef(false);
  const tab = tabs.find((t) => t.id === active) ?? tabs[0];

  async function run(action: string, url: string, extra: Record<string, unknown> = {}, pushHist = true) {
    if (busyRef.current) return;
    const target = /^[a-z][a-z0-9+.-]*:/i.test(url.trim())
      ? url.trim()
      : url.includes('.') && !url.includes(' ')
        ? `https://${url.trim()}`
        : `https://www.bing.com/search?q=${encodeURIComponent(url.trim())}`;
    const risk = assessLink(target);
    if (risk.shouldWarn && action === 'goto') {
      setWarn(`Link protector: ${risk.reasons.map((r: { text: string }) => r.text).join('; ')} — tap Go again to open anyway.`);
      if (warn) setWarn('');
      else return;
    }
    busyRef.current = true; setLoading(true); setError('');
    try {
      const data = await callFunction<BrowseData>('browse', {
        body: { url: target, action, ...extra },
      });
      setTabs((prev) => prev.map((t) => {
        if (t.id !== active) return t;
        const history = pushHist
          ? [...t.history.slice(0, t.histi + 1), data.url]
          : t.history;
        return {
          ...t, url: data.url, title: data.title || data.url,
          shot: `data:${data.screenshotContentType};base64,${data.screenshotBase64}`,
          scrollY: data.scrollY, history,
          histi: pushHist ? history.length - 1 : t.histi,
        };
      }));
      setAddress(data.url);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      busyRef.current = false; setLoading(false);
    }
  }

  function go(url = address) { if (url.trim()) void run('goto', url); }
  function hist(dir: number) {
    const i = tab.histi + dir;
    if (i < 0 || i >= tab.history.length) return;
    setTabs((prev) => prev.map((t) => (t.id === active ? { ...t, histi: i } : t)));
    void run('goto', tab.history[i], {}, false);
  }
  function onShotClick(e: React.MouseEvent<HTMLImageElement>) {
    if (!tab.url || loading) return;
    const r = e.currentTarget.getBoundingClientRect();
    const x = Math.round(((e.clientX - r.left) / r.width) * 1280);
    const y = Math.round(((e.clientY - r.top) / r.height) * 720);
    void run('click', tab.url, { x, y, scrollY: tab.scrollY });
  }
  const wheelAt = useRef(0);
  function onWheel(e: React.WheelEvent) {
    if (!tab.url || loading || Date.now() - wheelAt.current < 900) return;
    wheelAt.current = Date.now();
    void run('scroll', tab.url,
      { scrollY: Math.max(0, tab.scrollY + (e.deltaY > 0 ? 600 : -600)) }, false);
  }
  function newTab() {
    const id = nextId++;
    setTabs((prev) => [...prev.slice(-4),
      { id, url: '', title: 'New tab', shot: '', scrollY: 0, history: [], histi: -1 }]);
    setActive(id); setAddress('');
  }
  function closeTab(id: number) {
    setTabs((prev) => {
      const next = prev.filter((t) => t.id !== id);
      if (!next.length) { onClose(); return prev; }
      if (id === active) setActive(next[next.length - 1].id);
      return next;
    });
  }

  return (
    <div className="astra-hybrid-browser" style={rect} role="region" aria-label="AstraOS Browser (host-rendered)">
      <div className="ahb-titlebar">
        <span className="ahb-dot" style={{ background: '#ff5f57' }} />
        <span className="ahb-dot" style={{ background: '#febc2e' }} />
        <span className="ahb-dot" style={{ background: '#28c840' }} />
        <span className="ahb-title">Browser — rendered pages (host Chromium)</span>
        <button type="button" className="ahb-close" onClick={onClose} aria-label="Close rendered browser, back to AstraOS">✕</button>
      </div>
      <div className="ahb-tabs" role="tablist">
        {tabs.map((t) => (
          <span key={t.id} className={`ahb-tab${t.id === active ? ' active' : ''}`}>
            <button type="button" role="tab" aria-selected={t.id === active}
              onClick={() => { setActive(t.id); setAddress(t.url); }}>
              {t.title.slice(0, 24)}
            </button>
            <button type="button" aria-label="Close tab" onClick={() => closeTab(t.id)}>×</button>
          </span>
        ))}
        <button type="button" className="ahb-newtab" onClick={newTab} aria-label="New tab">+</button>
      </div>
      <div className="ahb-bar">
        <button type="button" onClick={() => hist(-1)} disabled={tab.histi <= 0} aria-label="Back">←</button>
        <button type="button" onClick={() => hist(1)} disabled={tab.histi >= tab.history.length - 1} aria-label="Forward">→</button>
        <button type="button" onClick={() => tab.url && void run('goto', tab.url, {}, false)} aria-label="Reload">↻</button>
        <input
          value={address}
          onChange={(e) => setAddress(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') go(); }}
          placeholder="Search or type address — Enter"
          aria-label="Address"
        />
        <button type="button" className="ahb-go" onClick={() => go()}>Go</button>
      </div>
      {warn && <p className="ahb-warn" role="alert">{warn}</p>}
      {error && <p className="ahb-error" role="alert">{error}</p>}
      <div className="ahb-page" onWheel={onWheel}>
        {tab.shot ? (
          <img src={tab.shot} alt={tab.title} onClick={onShotClick} draggable={false} />
        ) : (
          <div className="ahb-home">
            <h2>Browser</h2>
            <p>Real rendered pages — CSS, images, headings. Host Chromium renders, AstraOS window shows it.</p>
            <div className="ahb-shortcuts">
              {[
                ['Wikipedia', HOME],
                ['Hacker News', 'https://news.ycombinator.com'],
                ['Example', 'https://example.com'],
                ['Bing search', 'https://www.bing.com'],
              ].map(([label, url]) => (
                <button key={url} type="button" onClick={() => { setAddress(url); go(url); }}>{label}</button>
              ))}
            </div>
            <p className="ahb-note">Screenshot head: clicks + scroll work, video/audio and page typing do not — Axlion Browser/Alta handles logins. ✕ returns to AstraOS lite browser.</p>
          </div>
        )}
        {loading && <div className="ahb-loading" role="status">Rendering page…</div>}
      </div>
    </div>
  );
}
