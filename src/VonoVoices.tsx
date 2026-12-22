import { useEffect, useRef, useState } from 'react';
import {
  AFRAZ_RECORDING_SCRIPT,
  AFRAZ_SAMPLE_GUIDE,
  VONO_VOICES,
  resolveVonoVoice,
  validateVoiceSample,
} from '../shared/vonoVoices.mjs';

// Vono voice picker. Honest status per voice, no fake voices.
// Personal samples stay private in this browser's IndexedDB until
// Afraz approves sending one for training; delete any time.
const DB_NAME = 'axlion-vono-voices';
const STORE = 'samples';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function idb(op: 'get' | 'put' | 'delete', key: string, value?: Blob) {
  const db = await openDb();
  return new Promise<Blob | undefined>((resolve, reject) => {
    const tx = db.transaction(STORE, op === 'get' ? 'readonly' : 'readwrite');
    const store = tx.objectStore(STORE);
    const req = op === 'get' ? store.get(key) : op === 'put' ? store.put(value, key) : store.delete(key);
    req.onsuccess = () => resolve(req.result as Blob | undefined);
    req.onerror = () => reject(req.error);
  });
}

const STATUS_LABEL: Record<string, string> = {
  ready: 'Ready',
  training: 'Training',
  'needs-sample': 'Needs sample',
  'reference-received': 'Reference received',
  'sample-ready': 'Sample ready',
};

export default function VonoVoices({ playSample }: { playSample: (n: number) => void }) {
  const [selected, setSelected] = useState<string>(() =>
    localStorage.getItem('axlion-vono-voice') || 'vono-0-2');
  const [consent, setConsent] = useState(false);
  const [saved, setSaved] = useState<Record<string, boolean>>({});
  const [msg, setMsg] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const voice = VONO_VOICES.find((v) => v.id === selected) || VONO_VOICES[0];
  const resolved = resolveVonoVoice(selected);

  useEffect(() => {
    localStorage.setItem('axlion-vono-voice', selected);
  }, [selected]);
  useEffect(() => {
    void (async () => {
      const out: Record<string, boolean> = {};
      for (const v of VONO_VOICES) {
        try { out[v.id] = Boolean(await idb('get', v.id)); } catch { out[v.id] = false; }
      }
      setSaved(out);
    })();
  }, []);

  async function onFile(file: File) {
    const duration = await new Promise<number>((resolve) => {
      const url = URL.createObjectURL(file);
      const audio = new Audio(url);
      audio.onloadedmetadata = () => { URL.revokeObjectURL(url); resolve(audio.duration); };
      audio.onerror = () => { URL.revokeObjectURL(url); resolve(NaN); };
    });
    const checked = validateVoiceSample({
      type: file.type, size: file.size, durationSeconds: duration, consent,
    });
    if ('error' in checked) { setMsg(checked.error); return; }
    await idb('put', voice.id, file);
    setSaved((s) => ({ ...s, [voice.id]: true }));
    setMsg(`Sample saved privately on this device (${Math.round(duration)}s). ` +
      'Status: sample saved, training pending your approval — nothing uploaded.');
  }

  async function playSaved() {
    const blob = await idb('get', voice.id);
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const audio = new Audio(url);
    audio.onended = () => URL.revokeObjectURL(url);
    await audio.play();
  }

  async function deleteSaved() {
    if (!window.confirm(`Delete the saved ${voice.label} sample from this device?`)) return;
    await idb('delete', voice.id);
    setSaved((s) => ({ ...s, [voice.id]: false }));
    setMsg('Sample deleted from this device.');
  }

  return (
    <div>
      <h3>Vono voices</h3>
      <div role="radiogroup" aria-label="Vono voice picker">
        {VONO_VOICES.map((v) => (
          <p key={v.id} className="muted small">
            <label>
              <input type="radio" name="vono-voice" checked={selected === v.id}
                onChange={() => setSelected(v.id)} />{' '}
              <strong>{v.label}</strong>{v.isDefault ? ' (default)' : ''}{' '}
              <span className={`badge badge-${v.status === 'ready' ? 'done' : 'awaiting-approval'}`}>
                {saved[v.id] && v.status !== 'ready' ? 'Sample saved — training pending' : STATUS_LABEL[v.status]}
              </span>
            </label>
          </p>
        ))}
      </div>
      <p className="muted small">{voice.note}</p>
      <p className="muted small">Source: {voice.source}</p>
      {resolved.fellBack && (
        <p className="muted small">
          {voice.label} cannot speak yet, so lines use {resolved.voice.label} — honestly, no fake voice.
        </p>
      )}
      {voice.samples.map((s, i) => (
        <p key={s.id} className="muted small">
          <button onClick={() => playSample(i + 1)}>Play {s.label}</button>
        </p>
      ))}
      {voice.status !== 'ready' && (
        <div>
          <p className="muted small">{AFRAZ_SAMPLE_GUIDE.instructions}</p>
          <p className="muted small"><strong>Read this script:</strong></p>
          <ol className="muted small">
            {AFRAZ_RECORDING_SCRIPT.map((line) => <li key={line}>{line}</li>)}
          </ol>
          <label className="muted small">
            <input type="checkbox" checked={consent}
              onChange={(e) => setConsent(e.target.checked)} />{' '}
            This is my voice, or the person gave clear permission to use theirs.
          </label>
          <p className="muted small">
            <input ref={fileRef} type="file" accept="audio/*" aria-label="Upload voice sample"
              onChange={(e) => { const f = e.target.files?.[0]; if (f) void onFile(f); }} />
          </p>
          {saved[voice.id] && (
            <p className="muted small">
              <button onClick={() => void playSaved()}>Play my saved sample</button>{' '}
              <button onClick={() => void deleteSaved()}>Delete my sample</button>
            </p>
          )}
          <p className="muted small">
            Privacy: the sample stays in this browser only. It is never
            uploaded or used for training without your approval.
          </p>
        </div>
      )}
      {msg && <p className="muted small" role="status">{msg}</p>}
    </div>
  );
}
