import { useEffect, useMemo, useRef, useState } from 'react';
import {
  hearingRepresentation,
  type AudioAnalysis,
  type TranscriptSegment,
} from '../shared/audioHearing.mjs';
import { MicHearing, analyzeAudioFile, analyzeAudioArrayBuffer, type LiveFrame } from './audioHearing';
import { callFunction } from './lib';
import { classifyHearingUrl, blockedPlatformMessage } from '../shared/hearingUrl.mjs';
import { HEARING_FILE_ACCEPT } from '../shared/hearingMedia.mjs';
import { sectionEnergies, buildFeelPrompt, danceProfile } from '../shared/hearingFeel.mjs';
import TastePanel from './TastePanel';

// Astra 1.0 (everyday model). Route model must match the branded
// registry entry axlion-astra-1-0 or the server will not apply
// Astra's persona. UI shows branded names only.
const ASTRA_BRANDED_ID = 'axlion-astra-1-0';
const ASTRA_ROUTE_MODEL = 'openai/gpt-oss-20b';

// Axlion hearing: Web Audio FFT analysis on-device. File or mic in;
// loudness / pitch / tempo / spectrogram / key out, plus the compact
// representation the chat model can reason over. Transcription uses
// the browser's Web Speech API when present — otherwise the
// representation honestly says acoustic-only.
export default function Hearing({
  onUseRepresentation,
}: {
  onUseRepresentation: (text: string) => void;
}) {
  const [analysis, setAnalysis] = useState<AudioAnalysis | null>(null);
  const [transcript, setTranscript] = useState<TranscriptSegment[]>([]);
  const [manualTranscript, setManualTranscript] = useState('');
  const [live, setLive] = useState<LiveFrame | null>(null);
  const [recording, setRecording] = useState(false);
  const [busy, setBusy] = useState(false);
  const [busyLabel, setBusyLabel] = useState('');
  const [error, setError] = useState('');
  const [sourceName, setSourceName] = useState('');
  const [wavStored, setWavStored] = useState<boolean | null>(null);
  const [url, setUrl] = useState('');
  const [feelStatus, setFeelStatus] = useState<'idle' | 'working' | 'done' | 'error'>('idle');
  const [feelText, setFeelText] = useState('');
  const [feelError, setFeelError] = useState('');
  const [feelElapsed, setFeelElapsed] = useState(0);
  const [dancing, setDancing] = useState(true);
  const [danceSection, setDanceSection] = useState(0);
  const tasteContextRef = useRef<{ summary: string; predicted: number | null }>(
    { summary: '', predicted: null });
  const micRef = useRef<MicHearing | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const speechAvailable = useMemo(() => {
    const w = window as unknown as Record<string, unknown>;
    return Boolean(w.SpeechRecognition || w.webkitSpeechRecognition);
  }, []);

  const segments = useMemo<TranscriptSegment[]>(() => {
    if (transcript.length) return transcript;
    const text = manualTranscript.trim();
    return text && analysis
      ? [{ start: 0, end: analysis.durationSeconds, text, confidence: null }]
      : [];
  }, [transcript, manualTranscript, analysis]);

  const representation = useMemo(
    () => (analysis ? hearingRepresentation(analysis, segments) : null),
    [analysis, segments],
  );

  const feelSections = useMemo(
    () => (analysis ? sectionEnergies(analysis) : []), [analysis]);
  const dance = useMemo(
    () => (analysis ? danceProfile(analysis, feelSections) : null),
    [analysis, feelSections]);
  const currentSection = feelSections[danceSection % Math.max(1, feelSections.length)];

  // Dancer walks the track timeline: section (and its energy) changes
  // in real time, looping, so drops get bigger moves than quiet parts.
  useEffect(() => {
    if (!dancing || !analysis || feelSections.length < 2) return;
    const perSectionMs = Math.max(1200, (analysis.durationSeconds / feelSections.length) * 1000);
    const id = window.setInterval(
      () => setDanceSection((i) => (i + 1) % feelSections.length), perSectionMs);
    return () => window.clearInterval(id);
  }, [dancing, analysis, feelSections.length]);

  // Named waiting state with a clock — never silent nothing.
  useEffect(() => {
    if (feelStatus !== 'working') return;
    setFeelElapsed(0);
    const started = Date.now();
    const id = window.setInterval(
      () => setFeelElapsed(Math.floor((Date.now() - started) / 1000)), 500);
    return () => window.clearInterval(id);
  }, [feelStatus]);

  async function callAstra(prompt: string): Promise<string> {
    const data = await callFunction<{
      message?: { content?: string | null }; fallback?: boolean;
    }>('chat', {
      body: {
        model: ASTRA_ROUTE_MODEL, brandedModel: ASTRA_BRANDED_ID,
        messages: [{ role: 'user', content: prompt }],
      },
      timeoutMs: 90000,
    });
    const text = (data.message?.content ?? '').trim();
    if (!text) throw new Error('Astra returned an empty reaction.');
    return text;
  }

  async function feelItWithAstra() {
    if (!analysis || !representation || feelStatus === 'working') return;
    setFeelStatus('working'); setFeelError(''); setFeelText('');
    try {
      const prompt = buildFeelPrompt(analysis, representation.text, {
        sections: feelSections, hasTranscript: representation.hasTranscript,
        tasteSummary: tasteContextRef.current.summary || undefined,
        predictedDopamine: tasteContextRef.current.predicted,
      });
      setFeelText(await callAstra(prompt));
      setFeelStatus('done');
    } catch (err) {
      setFeelError(err instanceof Error ? err.message
        : 'Astra could not feel this one right now.');
      setFeelStatus('error');
    }
  }

  // Spectrogram canvas: time →, log-frequency bands ↑.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !analysis) return;
    const frames = analysis.spectrogram.frames;
    const bands = analysis.spectrogram.bands;
    canvas.width = Math.max(1, frames.length);
    canvas.height = bands;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const img = ctx.createImageData(canvas.width, bands);
    for (let x = 0; x < frames.length; x++) {
      for (let b = 0; b < bands; b++) {
        const v = frames[x][b] || 0;
        const y = bands - 1 - b;
        const i = (y * canvas.width + x) * 4;
        img.data[i] = Math.round(30 + v * 225);
        img.data[i + 1] = Math.round(40 + v * 150);
        img.data[i + 2] = Math.round(90 + (1 - v) * 60);
        img.data[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  }, [analysis]);

  function applyResult(result: { analysis: AudioAnalysis; wavStored: boolean | null }) {
    setAnalysis(result.analysis);
    setWavStored(result.wavStored);
    setFeelStatus('idle'); setFeelText(''); setFeelError(''); setDanceSection(0);
  }

  async function onFile(file: File | undefined) {
    if (!file) return;
    setBusy(true); setBusyLabel('Analyzing…'); setError(''); setTranscript([]); setSourceName(file.name);
    try {
      applyResult(await analyzeAudioFile(file, setBusyLabel));
    } catch (err) {
      setError(err instanceof Error ? err.message
        : 'Could not decode that file in this browser. Audion hears WAV, MP3, M4A, OGG, and the audio track of MOV/MP4 video.');
    } finally {
      setBusy(false); setBusyLabel('');
    }
  }

  async function onUrl() {
    const target = url.trim();
    if (!target) return;
    const cls = classifyHearingUrl(target);
    if (cls.kind === 'blocked') { setError(blockedPlatformMessage(cls.platform || 'That platform')); return; }
    if (cls.kind === 'invalid') { setError('Enter a full URL like https://example.com/song.mp3.'); return; }
    setBusy(true); setBusyLabel('Fetching…'); setError(''); setTranscript([]); setSourceName(target);
    try {
      // Direct fetch first (no server, no size cap) when CORS allows;
      // otherwise the gated server proxy extracts it (3 MB cap).
      let data: ArrayBuffer | null = null;
      if (cls.kind === 'audio' || cls.kind === 'video') {
        try {
          const res = await fetch(target);
          if (res.ok) data = await res.arrayBuffer();
        } catch { data = null; }
      }
      if (!data) {
        const got = await callFunction<{ base64: string; truncated?: boolean }>(
          'hearing-url', { body: { url: target } });
        const bin = atob(got.base64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        data = bytes.buffer;
        if (got.truncated) setSourceName(`${target} (first 3 MB of stream)`);
      }
      applyResult(await analyzeAudioArrayBuffer(data, { name: target, onStatus: setBusyLabel }));
    } catch (err) {
      setError(err instanceof Error ? err.message
        : 'Could not hear that URL. Try a direct audio link or download + file hearing.');
    } finally { setBusy(false); setBusyLabel(''); }
  }

  async function toggleMic() {
    setError('');
    if (recording && micRef.current) {
      setBusy(true);
      try {
        const { analysis: clip, transcript: heard } = await micRef.current.stop();
        setTranscript(heard);
        setSourceName('microphone clip');
        if (clip) { setAnalysis(clip); setFeelStatus('idle'); setFeelText(''); setFeelError(''); }
        else setError('Recording could not be decoded for full analysis; live hearing above still worked.');
      } finally {
        micRef.current = null;
        setRecording(false);
        setBusy(false);
        setLive(null);
      }
      return;
    }
    const mic = new MicHearing();
    micRef.current = mic;
    try {
      await mic.start(setLive);
      setRecording(true);
    } catch {
      micRef.current = null;
      setError('Microphone permission was denied or unavailable. File hearing still works.');
    }
  }

  const meterPct = live?.rmsDb != null
    ? Math.min(100, Math.max(0, ((live.rmsDb + 60) / 60) * 100)) : 0;

  return (
    <div className="panel-scroll">
      <section className="panel">
        <div className="panel-head">
          <div>
            <h2>Audion 1.0</h2>
            <p className="muted">
              Audion 1.0 hearing — Web Audio FFT on this device: loudness, pitch, tempo, spectrogram,
              key — and a representation the AI can reason over. Nothing is uploaded.
              Video files (iPhone MOV, MP4 screen recordings): Audion ignores the graphics,
              extracts the audio track to WAV, and hears that. The extracted WAV is kept
              on this device in one overwritable slot — each new video replaces it.
              Audion listens up to 10 minutes. If fast extraction fails, the fallback
              plays the video through in real time, so it takes as long as the clip.
            </p>
          </div>
        </div>
        <div className="hearing-controls">
          <label className="ghost-button hearing-file">
            {busy ? (busyLabel || 'Analyzing…') : 'Hear an audio or video file'}
            <input
              type="file" accept={HEARING_FILE_ACCEPT} hidden disabled={busy || recording}
              onChange={(e) => void onFile(e.target.files?.[0])}
            />
          </label>
          <button className="ghost-button" disabled={busy} onClick={() => void toggleMic()}>
            {recording ? '■ Stop + analyze' : '● Hear microphone'}
          </button>
          <span className="muted small">
            {speechAvailable
              ? 'Transcription: Web Speech API while recording.'
              : 'Transcription: not in this browser — acoustic features only, or paste a transcript below.'}
          </span>
        </div>
        <div className="hearing-controls">
          <input className="hearing-url" type="url" value={url} disabled={busy || recording}
            onChange={(e) => setUrl(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') void onUrl(); }}
            placeholder="Paste audio / video (MOV/MP4) / stream / playlist URL to hear…" />
          <button className="ghost-button" disabled={busy || recording || !url.trim()}
            onClick={() => void onUrl()}>
            {busy ? (busyLabel || 'Fetching…') : 'Hear URL'}
          </button>
          <span className="muted small">
            Direct audio/video files, public streams, .m3u/.pls, pages with embedded audio.
            YouTube/Spotify/etc. block extraction — download + file hearing for those.
          </span>
        </div>
        {busy && busyLabel && <p className="muted small" aria-live="polite">{busyLabel}</p>}
        {error && <p className="honest-note">{error}</p>}
        {recording && live && (
          <div className="hearing-live" aria-live="polite">
            <div className="hearing-meter"><div style={{ width: `${meterPct}%` }} /></div>
            <span>
              {live.rmsDb != null ? `${live.rmsDb.toFixed(1)} dBFS` : '—'}
              {live.pitchHz ? ` · pitch ${live.pitchHz.toFixed(0)} Hz (${live.note})` : ' · no pitch'}
              {` · dominant ${live.dominantHz} Hz · centroid ${live.centroidHz} Hz`}
            </span>
          </div>
        )}
        <TastePanel
          analysis={analysis}
          sections={feelSections}
          sourceName={sourceName}
          onTasteContext={(summary, predicted) => {
            tasteContextRef.current = { summary, predicted };
          }}
          onReactionAnalysis={(result, name) => {
            setSourceName(name); setTranscript([]); applyResult(result);
          }}
          callAstra={callAstra}
        />
        {analysis && (
          <>
            <p className="muted small">
              {sourceName} · {analysis.durationSeconds}s @ {analysis.sampleRate} Hz
              {analysis.truncated ? ' · analyzed first 10 min only' : ''}
              {wavStored === true ? ' · extracted WAV saved on-device (one overwritable slot)' : ''}
              {wavStored === false ? ' · extracted WAV could not be saved on-device (storage full/private mode); hearing still worked' : ''}
            </p>
            <div className="hearing-grid">
              <article className="node-card"><h3>Kind</h3>
                <p>{analysis.classification.kind}</p>
                <p className="muted small">heuristic: {analysis.classification.reason}</p></article>
              <article className="node-card"><h3>Loudness</h3>
                <p>RMS {analysis.loudness.rmsDb} dBFS · peak {analysis.loudness.peakDb} dBFS</p>
                <p className="muted small">silence {(analysis.loudness.silenceRatio * 100).toFixed(0)}%</p></article>
              <article className="node-card"><h3>Pitch</h3>
                <p>{analysis.pitch.medianHz
                  ? `${analysis.pitch.medianHz} Hz (${analysis.pitch.note?.name})`
                  : 'none detected'}</p>
                <p className="muted small">voiced {(analysis.pitch.voicedRatio * 100).toFixed(0)}% of frames</p></article>
              <article className="node-card"><h3>Tempo</h3>
                <p>{analysis.tempo.bpm ? `${analysis.tempo.bpm} BPM` : 'none detected'}</p>
                <p className="muted small">confidence {analysis.tempo.confidence}</p></article>
              <article className="node-card"><h3>Key / brightness</h3>
                <p>{analysis.key ?? 'unknown'}</p>
                <p className="muted small">centroid {analysis.centroidHz} Hz</p></article>
            </div>
            <h3>Spectrogram</h3>
            <canvas ref={canvasRef} className="hearing-spectrogram"
              aria-label="Spectrogram: time left to right, pitch low at bottom to high at top" />
            <p className="muted small">Time → · low pitch bottom → high top · brighter = louder</p>
            {dance && (
              <div className="hearing-feel">
                <div className="hearing-dancer-wrap">
                  <svg
                    className={`hearing-dancer mood-${dance.mood}${dancing ? ' is-dancing' : ''}`}
                    viewBox="0 0 120 120" role="img"
                    aria-label={dance.label}
                    style={{
                      ['--beat' as string]: `${dance.beatSeconds}s`,
                      ['--amp' as string]: `${Math.round(4 + (currentSection?.energy ?? dance.amplitude) * 14)}px`,
                      ['--sway' as string]: `${Math.round(3 + (currentSection?.energy ?? dance.amplitude) * 9)}deg`,
                    }}
                  >
                    <ellipse className="dancer-shadow" cx="60" cy="108" rx="26" ry="5" />
                    <g className="dancer-body">
                      <circle cx="60" cy="30" r="13" />
                      <path d="M60 43 L60 72" />
                      <g className="dancer-arm arm-left"><path d="M60 52 L38 40" /></g>
                      <g className="dancer-arm arm-right"><path d="M60 52 L82 40" /></g>
                      <g className="dancer-leg leg-left"><path d="M60 72 L46 98" /></g>
                      <g className="dancer-leg leg-right"><path d="M60 72 L74 98" /></g>
                    </g>
                  </svg>
                  <div>
                    <p className="hearing-dance-label">{dance.label}</p>
                    {currentSection && (
                      <p className="muted small">
                        {currentSection.start.toFixed(0)}–{currentSection.end.toFixed(0)}s · {currentSection.label}
                        {' '}· energy {currentSection.energy} · bass {currentSection.bass}
                      </p>
                    )}
                    <button className="ghost-button" onClick={() => setDancing((d) => !d)}>
                      {dancing ? 'Pause dance' : 'Dance'}
                    </button>
                  </div>
                </div>
                <div className="hearing-controls">
                  <button className="ghost-button" disabled={feelStatus === 'working'}
                    onClick={() => void feelItWithAstra()}>
                    {feelStatus === 'working' ? 'Astra is feeling it…' : 'Feel it with Astra'}
                  </button>
                  <span className="muted small">
                    Astra reads the spectrogram section by section and reacts like a human —
                    dance map, goosebumps moment, body stuff. Reading the spectrogram, not
                    literally hearing raw audio.
                  </span>
                </div>
                {feelStatus === 'working' && (
                  <p className="muted small" aria-live="polite">
                    Working: Astra is reading the spectrogram and feeling the sections… {feelElapsed}s
                  </p>
                )}
                {feelStatus === 'error' && (
                  <div aria-live="polite">
                    <p className="honest-note">Needs attention: {feelError}</p>
                    <button className="ghost-button" onClick={() => void feelItWithAstra()}>
                      Retry with Astra
                    </button>
                  </div>
                )}
                {feelStatus === 'done' && feelText && (
                  <article className="hearing-feel-reaction" aria-live="polite">
                    <h3>How Astra feels it</h3>
                    {feelText.split(/\n{2,}/).map((para, i) => <p key={i}>{para}</p>)}
                  </article>
                )}
              </div>
            )}
            {transcript.length > 0 ? (
              <>
                <h3>Transcript</h3>
                {transcript.map((s, i) => (
                  <p key={i} className="muted">[{s.start.toFixed(1)}–{s.end.toFixed(1)}s] {s.text}</p>
                ))}
              </>
            ) : (
              <label className="hearing-transcript">
                Transcript (optional — paste lyrics/words to align with the acoustics)
                <textarea value={manualTranscript} rows={3}
                  onChange={(e) => setManualTranscript(e.target.value)}
                  placeholder="No transcript = acoustic features only; the AI will not invent words." />
              </label>
            )}
            {representation && (
              <>
                <h3>Representation for the AI</h3>
                <pre className="hearing-representation">{representation.text}</pre>
                <div className="hearing-controls">
                  <button className="ghost-button"
                    onClick={() => onUseRepresentation(representation.text)}>
                    Send to chat
                  </button>
                  <button className="ghost-button"
                    onClick={() => void navigator.clipboard?.writeText(representation.text)}>
                    Copy
                  </button>
                </div>
              </>
            )}
          </>
        )}
      </section>
    </div>
  );
}
