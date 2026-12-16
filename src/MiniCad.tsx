import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { load, save, type FileKind } from './lib';
import {
  ALL_PRESETS,
  BIOLOGY_PRESETS,
  CAD_PRESETS,
  DEFAULT_CAMERA,
  MINICAD_HONESTY,
  MINICAD_SHAPES,
  clampCamera,
  cloneModel,
  minicadStorageKey,
  minicadUid,
  modelToJson,
  newPart,
  parseModelJson,
  pickPart,
  presetById,
  projectModel,
  shadeColor,
  validateMiniCadModel,
  type MiniCadCamera,
  type MiniCadModel,
  type MiniCadPart,
  type MiniCadShape,
  type Projection,
} from './minicad';
import {
  MAX_SUBDIVIDE_LEVEL,
  SCULPT_MODES,
  detectWebgl,
  raycastModel,
  sanitizeSculptOffsets,
  screenRay,
  sculptDab,
  smoothAllOffsets,
  type SculptMode,
  type SculptOffsets,
} from './minicadMesh';
import {
  MINICAD_MATERIALS,
  MiniCadWebgl,
  qualitySettings,
  type MiniCadMaterial,
  type MiniCadQuality,
} from './minicadWebgl';
import { MiniCadWebgpu } from './minicadWebgpu';
import { RecoRail, recordReco } from './recommend';

// MiniCAD 3D window: Google-AR-style preset gallery (Biology + CAD),
// real orbit viewport (drag/touch rotate, pinch/wheel zoom, pan),
// labelled parts, and a mini CAD editor. Canvas 2D painter renderer
// from minicad.ts — no WebGL, no new deps. Stylized teaching models,
// not medical accuracy. Real WebGL viewport (minicadWebgl.ts) with
// press-and-sculpt mesh deformation (minicadMesh.ts): push/pull/
// smooth/inflate brush, touch + mouse, undo strokes, reset mesh.
// Canvas painter is the fallback when WebGL is unavailable.

export interface MiniCadExternal { id: string; model: MiniCadModel }

const AXES = ['X', 'Y', 'Z'] as const;

export default function MiniCad({
  ownerId,
  onNotice,
  onSaveFile,
  externalModel,
}: {
  ownerId: string;
  onNotice: (msg: string) => void;
  onSaveFile: (name: string, kind: FileKind, content: string) => void;
  externalModel: MiniCadExternal | null;
}) {
  const [model, setModel] = useState<MiniCadModel>(() => {
    const stored = validateMiniCadModel(load(minicadStorageKey(ownerId), null));
    return 'model' in stored ? stored.model : presetById('bio-animal-cell')!;
  });
  const [camera, setCamera] = useState<MiniCadCamera>(DEFAULT_CAMERA);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [tab, setTab] = useState<'biology' | 'cad' | 'add'>('biology');
  const [showLabels, setShowLabels] = useState(true);
  const [wireframe, setWireframe] = useState(false);
  const [showGrid, setShowGrid] = useState(true);
  const [autoRotate, setAutoRotate] = useState(false);
  const [history, setHistory] = useState<MiniCadModel[]>([]);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ width: 720, height: 460 });
  const pointersRef = useRef(new Map<number, { x: number; y: number }>());
  const gestureRef = useRef<{ moved: number; pinch: number; pan: boolean }>(
    { moved: 0, pinch: 0, pan: false },
  );
  const appliedExternalRef = useRef<string | null>(null);
  const [sculptOn, setSculptOn] = useState(false);
  const [sculptMode, setSculptMode] = useState<SculptMode>('push');
  const [brushRadius, setBrushRadius] = useState(0.85);
  const [brushStrength, setBrushStrength] = useState(0.16);
  const [offsets, setOffsets] = useState<SculptOffsets>(() => {
    const stored = load(minicadStorageKey(ownerId), null) as
      { sculptOffsets?: unknown } | null;
    const checked = validateMiniCadModel(stored);
    return 'model' in checked
      ? sanitizeSculptOffsets(stored?.sculptOffsets, checked.model)
      : {};
  });
  const [sculptHistory, setSculptHistory] = useState<SculptOffsets[]>([]);
  const [sculptRedo, setSculptRedo] = useState<SculptOffsets[]>([]);
  const [symmetry, setSymmetry] = useState(false);
  const [sculptSelectedOnly, setSculptSelectedOnly] = useState(false);
  const [subdivideLevel, setSubdivideLevel] = useState(0);
  const [material, setMaterial] = useState<MiniCadMaterial>('glossy');
  const [wireOverlay, setWireOverlay] = useState(false);
  const [quality, setQuality] = useState<MiniCadQuality>('auto');
  const [fps, setFps] = useState(0);
  const [webglOk, setWebglOk] = useState<boolean | null>(null);
  // WebGPU (Vulkan/Metal/D3D12 underneath — browsers expose no raw
  // Vulkan) where available, WebGL fallback, canvas last.
  const [renderer, setRenderer] = useState<'webgpu' | 'webgl' | 'canvas' | null>(null);
  const webgpuRef = useRef<MiniCadWebgpu | null>(null);
  const rendererInitRef = useRef(false);
  const [gyroOn, setGyroOn] = useState(false);
  const glCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const webglRef = useRef<MiniCadWebgl | null>(null);
  const sculptingRef = useRef(false);
  const offsetsRef = useRef<SculptOffsets>({});
  offsetsRef.current = offsets;

  const selected = model.parts.find((p) => p.id === selectedId) ?? null;
  const projection: Projection = useMemo(
    () => projectModel(model, camera, size.width, size.height, showGrid),
    [model, camera, size, showGrid],
  );

  // Owner-scoped autosave.
  useEffect(() => {
    save(minicadStorageKey(ownerId), { ...model, ownerId, sculptOffsets: offsets });
  }, [model, ownerId, offsets]);

  // AI minicad_create hand-off: apply once per external id.
  useEffect(() => {
    if (!externalModel || appliedExternalRef.current === externalModel.id) return;
    appliedExternalRef.current = externalModel.id;
    recordReco(ownerId, {
      kind: 'invention', id: externalModel.model.id, title: externalModel.model.name,
      tags: ['ai-invention', externalModel.model.category,
        ...externalModel.model.parts.map((part) => part.shape)],
      weight: 2,
    });
    setHistory((h) => [...h.slice(-29), cloneModel(model)]);
    setOffsets({});
    setSculptHistory([]);
    setModel(cloneModel(externalModel.model));
    setSelectedId(null);
    setCamera(DEFAULT_CAMERA);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [externalModel]);

  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const observer = new ResizeObserver(() => {
      const rect = wrap.getBoundingClientRect();
      setSize({
        width: Math.max(280, Math.floor(rect.width)),
        height: Math.max(300, Math.min(560, Math.floor(rect.width * 0.72))),
      });
    });
    observer.observe(wrap);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!autoRotate) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(50, now - last);
      last = now;
      setCamera((c) => clampCamera({ ...c, yaw: c.yaw + dt * 0.03 }));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [autoRotate]);

  // WebGPU viewport where available, WebGL fallback; canvas
  // painter below is last fallback + labels. Init is async
  // (adapter/device), checked before taking the canvas context
  // so the WebGL fallback stays open on the same canvas.
  useEffect(() => {
    const canvas = glCanvasRef.current;
    if (!canvas || rendererInitRef.current) return;
    rendererInitRef.current = true;
    void (async () => {
      const gpu = await MiniCadWebgpu.create(canvas);
      if (gpu) {
        webgpuRef.current = gpu;
        setRenderer('webgpu');
        setWebglOk(true);
        return;
      }
      const gl = detectWebgl(canvas);
      if (!gl) {
        setRenderer('canvas');
        setWebglOk(false);
        return;
      }
      try {
        webglRef.current = new MiniCadWebgl(gl);
        setRenderer('webgl');
        setWebglOk(true);
      } catch {
        setRenderer('canvas');
        setWebglOk(false);
      }
    })();
  }, []);

  useEffect(() => {
    if (!renderer || renderer === 'canvas') return;
    const isMobile = Math.min(window.innerWidth, window.innerHeight) < 820;
    const q = qualitySettings(quality, fps, isMobile);
    const level = Math.min(subdivideLevel, q.levelCap);
    if (renderer === 'webgpu' && webgpuRef.current) {
      webgpuRef.current.render(model, offsets, camera, size.width, size.height, {
        selectedId, level, dprCap: q.dprCap,
      });
    } else if (webglRef.current) {
      webglRef.current.render(model, offsets, camera, size.width, size.height, {
        wireframe, wireframeOverlay: wireOverlay, showGrid, selectedId,
        material, level, quality: q,
      });
    }
  }, [renderer, model, offsets, camera, size, wireframe, wireOverlay, showGrid, selectedId, material, subdivideLevel, quality, fps]);

  // Adaptive quality: sample fps while animating/sculpting.
  useEffect(() => {
    if (quality !== 'auto' || (!autoRotate && !sculptOn)) return;
    let frames = 0;
    let start = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      frames += 1;
      if (now - start >= 1000) {
        setFps(Math.round((frames * 1000) / (now - start)));
        frames = 0;
        start = now;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [quality, autoRotate, sculptOn]);

  // Device-orientation look-around (permission-gated on iOS).
  useEffect(() => {
    if (!gyroOn) return;
    const onOrient = (e: DeviceOrientationEvent) => {
      const { gamma, beta } = e;
      if (gamma === null || beta === null) return;
      setCamera((c) => clampCamera({
        ...c,
        yaw: -32 + gamma * 1.4,
        pitch: 22 + (beta - 45) * 0.7,
      }));
    };
    window.addEventListener('deviceorientation', onOrient);
    return () => window.removeEventListener('deviceorientation', onOrient);
  }, [gyroOn]);

  async function toggleGyro() {
    if (gyroOn) { setGyroOn(false); return; }
    const doe = DeviceOrientationEvent as unknown as {
      requestPermission?: () => Promise<string>;
    };
    if (typeof doe.requestPermission === 'function') {
      try {
        const result = await doe.requestPermission();
        if (result !== 'granted') {
          onNotice('Motion permission denied — drag to orbit instead.');
          return;
        }
      } catch {
        onNotice('Motion look-around unavailable here — drag to orbit instead.');
        return;
      }
    }
    setGyroOn(true);
    onNotice('Tilt your device to look around the model.');
  }

  function sculptAt(clientX: number, clientY: number, scaleStrength: number): boolean {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return false;
    const { origin, direction } = screenRay(
      camera, clientX - rect.left, clientY - rect.top, size.width, size.height,
    );
    const hit = raycastModel(model, offsetsRef.current, origin, direction, subdivideLevel);
    if (!hit) return false;
    const part = model.parts.find((pt) => pt.id === hit.partId);
    if (!part) return false;
    if (sculptSelectedOnly && selectedId && part.id !== selectedId) return false;
    setSelectedId(part.id);
    const next = sculptDab(
      part, offsetsRef.current[part.id], hit.point, hit.normal,
      sculptMode, brushRadius, brushStrength * scaleStrength,
      { symmetry, level: subdivideLevel },
    );
    const merged = { ...offsetsRef.current, [part.id]: next };
    offsetsRef.current = merged;
    setOffsets(merged);
    return true;
  }

  // Draw: grid floor, painter-sorted shaded faces, selection outline,
  // label leader lines + chips.
  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = size.width * dpr;
    canvas.height = size.height * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size.width, size.height);
    if (!webglOk) {
      const bg = ctx.createLinearGradient(0, 0, 0, size.height);
      bg.addColorStop(0, '#f4f8fc');
      bg.addColorStop(1, '#e8f0e9');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, size.width, size.height);
    }

    ctx.strokeStyle = 'rgba(90,120,150,0.28)';
    ctx.lineWidth = 1;
    for (const [a, b] of webglOk ? [] : projection.grid) {
      ctx.beginPath();
      ctx.moveTo(a[0], a[1]);
      ctx.lineTo(b[0], b[1]);
      ctx.stroke();
    }

    for (const face of webglOk ? [] : projection.faces) {
      ctx.beginPath();
      face.points.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
      ctx.closePath();
      if (wireframe) {
        ctx.globalAlpha = 0.75;
        ctx.strokeStyle = shadeColor(face.color, face.shade * 0.8);
        ctx.stroke();
      } else {
        ctx.globalAlpha = face.opacity;
        ctx.fillStyle = shadeColor(face.color, face.shade);
        ctx.fill();
        ctx.globalAlpha = Math.min(1, face.opacity + 0.15);
        ctx.strokeStyle = shadeColor(face.color, face.shade * 0.72);
        ctx.lineWidth = 0.6;
        ctx.stroke();
      }
      if (face.partId === selectedId) {
        ctx.globalAlpha = 0.9;
        ctx.strokeStyle = '#1f6feb';
        ctx.lineWidth = 1.6;
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;

    if (showLabels) {
      const seen = new Set<string>();
      ctx.font = '600 11px system-ui, sans-serif';
      for (const label of projection.labels) {
        if (seen.has(label.label)) continue;
        seen.add(label.label);
        const active = label.partId === selectedId;
        const textWidth = ctx.measureText(label.label).width;
        const lx = Math.min(Math.max(6, label.x + 14), size.width - textWidth - 22);
        const ly = Math.min(Math.max(16, label.y - 14), size.height - 8);
        ctx.strokeStyle = active ? '#1f6feb' : 'rgba(70,90,115,0.55)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(label.x, label.y);
        ctx.lineTo(lx, ly - 4);
        ctx.stroke();
        ctx.fillStyle = active ? '#1f6feb' : 'rgba(255,255,255,0.92)';
        const w = textWidth + 12;
        ctx.beginPath();
        ctx.roundRect(lx - 2, ly - 14, w, 17, 8);
        ctx.fill();
        ctx.strokeStyle = 'rgba(70,90,115,0.35)';
        ctx.stroke();
        ctx.fillStyle = active ? '#ffffff' : '#2c3e50';
        ctx.fillText(label.label, lx + 4, ly - 2);
        ctx.fillStyle = active ? '#1f6feb' : '#46607a';
        ctx.beginPath();
        ctx.arc(label.x, label.y, 3, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }, [projection, size, wireframe, showLabels, selectedId, webglOk]);

  function commit(next: MiniCadModel) {
    setHistory((h) => [...h.slice(-29), cloneModel(model)]);
    setModel({ ...next, updatedAt: Date.now() });
  }

  function loadPreset(id: string) {
    const preset = presetById(id);
    if (!preset) return;
    commit(preset);
    recordReco(ownerId, {
      kind: 'preset', id: preset.id, title: preset.name,
      tags: [preset.category, ...preset.parts.map((part) => part.shape)],
    });
    setOffsets({});
    setSculptHistory([]);
    setSelectedId(null);
    setCamera(DEFAULT_CAMERA);
    onNotice(`${preset.name} loaded in MiniCAD. Drag to spin it.`);
  }

  function updatePart(id: string, patch: Partial<MiniCadPart>, record = false) {
    if (record) setHistory((h) => [...h.slice(-29), cloneModel(model)]);
    setModel((m) => ({
      ...m,
      updatedAt: Date.now(),
      parts: m.parts.map((p) => (p.id === id ? { ...p, ...patch } : p)),
    }));
  }

  function addShape(shape: MiniCadShape) {
    const part = newPart(shape, model.parts.length);
    commit({ ...model, category: 'custom', parts: [...model.parts, part] });
    setSelectedId(part.id);
  }

  function duplicateSelected() {
    if (!selected) return;
    const copy: MiniCadPart = {
      ...JSON.parse(JSON.stringify(selected)) as MiniCadPart,
      id: minicadUid(),
      label: `${selected.label} copy`.slice(0, 48),
      position: [selected.position[0] + 0.6, selected.position[1], selected.position[2] + 0.6],
    };
    commit({ ...model, category: 'custom', parts: [...model.parts, copy] });
    setSelectedId(copy.id);
  }

  function deleteSelected() {
    if (!selected || model.parts.length <= 1) return;
    commit({ ...model, category: 'custom', parts: model.parts.filter((p) => p.id !== selected.id) });
    setSelectedId(null);
  }

  function undo() {
    const prev = history[history.length - 1];
    if (!prev) return;
    setHistory((h) => h.slice(0, -1));
    setModel(prev);
    setSelectedId(null);
  }

  function clearModel() {
    const part = newPart('cube', 0);
    commit({
      ...model, name: 'Untitled model', description: '', category: 'custom', parts: [part],
    });
    setOffsets({});
    setSculptHistory([]);
    setSelectedId(part.id);
  }

  function download(name: string, blob: Blob) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }
  const slug = model.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'minicad';

  function exportPng() {
    canvasRef.current?.toBlob((blob) => {
      if (blob) {
        download(`${slug}.png`, blob);
        onNotice('PNG snapshot downloaded.');
      }
    }, 'image/png');
  }

  async function importJson(file: File) {
    const checked = parseModelJson(await file.text());
    if ('error' in checked) {
      onNotice(`Import failed: ${checked.error} Nothing changed.`);
      return;
    }
    commit(checked.model);
    setOffsets({});
    setSculptHistory([]);
    setSelectedId(null);
    setCamera(DEFAULT_CAMERA);
    onNotice(`Imported "${checked.model.name}" (${checked.model.parts.length} parts).`);
  }

  // Pointer orbit: 1 finger drag rotate (shift/right = pan),
  // 2 finger pinch zoom + pan, tap selects a part.
  function onPointerDown(e: ReactPointerEvent<HTMLCanvasElement>) {
    (e.target as HTMLCanvasElement).setPointerCapture(e.pointerId);
    if (sculptOn && pointersRef.current.size === 0) {
      setSculptHistory((h) => [...h.slice(-29),
        JSON.parse(JSON.stringify(offsetsRef.current)) as SculptOffsets]);
      setSculptRedo([]);
      if (sculptAt(e.clientX, e.clientY, 1)) {
        sculptingRef.current = true;
        pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        gestureRef.current = { moved: 99, pinch: 0, pan: false };
        return;
      }
      setSculptHistory((h) => h.slice(0, -1));
    }
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    gestureRef.current = {
      moved: 0,
      pinch: 0,
      pan: e.shiftKey || e.button === 2,
    };
  }
  function onPointerMove(e: ReactPointerEvent<HTMLCanvasElement>) {
    const prev = pointersRef.current.get(e.pointerId);
    if (!prev) return;
    const dx = e.clientX - prev.x;
    const dy = e.clientY - prev.y;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    gestureRef.current.moved += Math.abs(dx) + Math.abs(dy);
    if (sculptingRef.current && pointersRef.current.size === 1) {
      sculptAt(e.clientX, e.clientY, 0.45);
      return;
    }
    if (pointersRef.current.size === 2) {
      const [a, b] = [...pointersRef.current.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      if (gestureRef.current.pinch > 0) {
        const ratio = dist / gestureRef.current.pinch;
        setCamera((c) => clampCamera({ ...c, zoom: c.zoom * ratio, panX: c.panX + dx / 2, panY: c.panY + dy / 2 }));
      }
      gestureRef.current.pinch = dist;
      return;
    }
    if (gestureRef.current.pan) {
      setCamera((c) => clampCamera({ ...c, panX: c.panX + dx, panY: c.panY + dy }));
    } else {
      setCamera((c) => clampCamera({ ...c, yaw: c.yaw + dx * 0.45, pitch: c.pitch + dy * 0.35 }));
    }
  }
  function onPointerUp(e: ReactPointerEvent<HTMLCanvasElement>) {
    sculptingRef.current = false;
    const wasTap = pointersRef.current.size === 1 && gestureRef.current.moved < 6;
    pointersRef.current.delete(e.pointerId);
    gestureRef.current.pinch = 0;
    if (wasTap) {
      const rect = (e.target as HTMLCanvasElement).getBoundingClientRect();
      const hit = pickPart(projection, e.clientX - rect.left, e.clientY - rect.top);
      setSelectedId(hit);
    }
  }

  const gallery = tab === 'biology' ? BIOLOGY_PRESETS : tab === 'cad' ? CAD_PRESETS : [];
  const uniqueLabels = [...new Map(model.parts.map((p) => [p.label, p])).values()];

  return (
    <div className="panel-scroll">
      <section className="panel minicad-panel">
        <div className="panel-head">
          <div>
            <h2>MiniCAD 3D</h2>
            <p className="muted">
              3D presets + a mini CAD editor in real WebGL. Drag to spin,
              pinch or scroll to zoom, tap a part to select it — or hit
              Press &amp; sculpt and deform the mesh with your finger. {MINICAD_HONESTY}
            </p>
          </div>
        </div>

        <div className="store-chips" role="tablist" aria-label="MiniCAD gallery">
          {(['biology', 'cad', 'add'] as const).map((t) => (
            <button
              key={t}
              role="tab"
              aria-selected={tab === t}
              className={`chip-button${tab === t ? ' active' : ''}`}
              onClick={() => setTab(t)}
            >
              {t === 'biology' ? '🧬 Biology presets' : t === 'cad' ? '◆ CAD presets' : '+ Add shape'}
            </button>
          ))}
        </div>
        <div className="minicad-gallery">
          {tab === 'add'
            ? MINICAD_SHAPES.map((shape) => (
                <button key={shape} className="minicad-preset" onClick={() => addShape(shape)}>
                  <span className="minicad-preset-name">+ {shape}</span>
                  <span className="muted small">Add to model</span>
                </button>
              ))
            : gallery.map((preset) => (
                <button
                  key={preset.id}
                  className={`minicad-preset${model.id === preset.id ? ' active' : ''}`}
                  onClick={() => loadPreset(preset.id)}
                >
                  <span className="minicad-preset-name">{preset.name}</span>
                  <span className="muted small">{preset.parts.length} parts</span>
                </button>
              ))}
        </div>

        <RecoRail
          ownerId={ownerId}
          title="Recommended CAD tools & presets"
          candidates={[
            ...ALL_PRESETS.map((preset) => ({
              id: preset.id, title: preset.name,
              tags: [preset.category, ...preset.parts.map((part) => part.shape)],
            })),
            { id: 'sculpt-push', title: 'Sculpt: push', tags: ['sculpt', 'cad'] },
            { id: 'sculpt-pull', title: 'Sculpt: pull', tags: ['sculpt', 'cad'] },
            { id: 'sculpt-smooth', title: 'Sculpt: smooth', tags: ['sculpt', 'cad'] },
            { id: 'sculpt-inflate', title: 'Sculpt: inflate', tags: ['sculpt', 'cad'] },
          ]}
          excludeIds={[model.id]}
          onPick={(pick) => {
            if (pick.id.startsWith('sculpt-')) {
              setSculptOn(true);
              setSculptMode(pick.id.replace('sculpt-', '') as SculptMode);
              onNotice(`${pick.title} on — press and drag on the mesh.`);
            } else {
              loadPreset(pick.id);
            }
          }}
        />
        <div className="minicad-title-row">
          <input
            className="grow minicad-name"
            value={model.name}
            maxLength={80}
            aria-label="Model name"
            onChange={(e) => setModel((m) => ({ ...m, name: e.target.value }))}
          />
          <span className="muted small">{model.parts.length} parts · autosaved</span>
        </div>
        {model.description && <p className="muted small">{model.description}</p>}

        <div className="minicad-viewport" ref={wrapRef}>
          <canvas
            ref={glCanvasRef}
            className="minicad-gl-canvas"
            style={{ width: size.width, height: size.height }}
            aria-hidden="true"
          />
          <canvas
            ref={canvasRef}
            className="minicad-canvas"
            style={{ width: size.width, height: size.height }}
            role="img"
            aria-label={`${model.name} 3D viewport. Drag to rotate, pinch to zoom, tap a part to select.`}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            onContextMenu={(e) => e.preventDefault()}
            onWheel={(e) => {
              e.preventDefault();
              setCamera((c) => clampCamera({ ...c, zoom: c.zoom * (e.deltaY < 0 ? 1.1 : 0.9) }));
            }}
          />
        </div>

        <div className="minicad-toolbar">
          <button className="ghost-button" onClick={() => setCamera((c) => clampCamera({ ...c, zoom: c.zoom * 1.2 }))}>Zoom +</button>
          <button className="ghost-button" onClick={() => setCamera((c) => clampCamera({ ...c, zoom: c.zoom / 1.2 }))}>Zoom −</button>
          <button className="ghost-button" onClick={() => setCamera(DEFAULT_CAMERA)}>Reset view</button>
          <label className="check-field minicad-check">
            <input type="checkbox" checked={autoRotate} onChange={(e) => setAutoRotate(e.target.checked)} /> Turntable spin
          </label>
          <label className="check-field minicad-check">
            <input type="checkbox" checked={showLabels} onChange={(e) => setShowLabels(e.target.checked)} /> Labels
          </label>
          <label className="check-field minicad-check">
            <input type="checkbox" checked={wireframe} onChange={(e) => setWireframe(e.target.checked)} /> Wireframe
          </label>
          <label className="check-field minicad-check">
            <input type="checkbox" checked={showGrid} onChange={(e) => setShowGrid(e.target.checked)} /> Grid
          </label>
        </div>

        <div className="minicad-toolbar" role="group" aria-label="Sculpt tools">
          <button
            className={sculptOn ? 'primary-button' : 'ghost-button'}
            aria-pressed={sculptOn}
            onClick={() => {
              setSculptOn((v) => !v);
              onNotice(sculptOn
                ? 'Sculpt off — drag orbits the model.'
                : 'Sculpt on — press and drag on the mesh to deform it.');
            }}
          >
            ✋ {sculptOn ? 'Sculpting — press the mesh' : 'Press & sculpt'}
          </button>
          {sculptOn && SCULPT_MODES.map((mode) => (
            <button
              key={mode}
              className={`chip-button${sculptMode === mode ? ' active' : ''}`}
              aria-pressed={sculptMode === mode}
              onClick={() => { setSculptMode(mode); recordReco(ownerId, { kind: 'tool', id: `sculpt-${mode}`, title: `Sculpt: ${mode}`, tags: ['sculpt', 'cad'] }); }}
            >
              {mode}
            </button>
          ))}
          <button
            className="ghost-button"
            disabled={!sculptHistory.length}
            onClick={() => {
              const prev = sculptHistory[sculptHistory.length - 1];
              if (!prev) return;
              setSculptHistory((h) => h.slice(0, -1));
              setSculptRedo((h) => [...h.slice(-29), offsets]);
              offsetsRef.current = prev;
              setOffsets(prev);
            }}
          >
            Undo sculpt
          </button>
          <button
            className="ghost-button"
            disabled={!Object.keys(offsets).length}
            onClick={() => {
              setSculptHistory((h) => [...h.slice(-29), offsets]);
              offsetsRef.current = {};
              setOffsets({});
              onNotice('Mesh reset to the clean preset shape.');
            }}
          >
            Reset mesh
          </button>
          <button
            className="ghost-button"
            disabled={!sculptRedo.length}
            onClick={() => {
              const next = sculptRedo[sculptRedo.length - 1];
              if (!next) return;
              setSculptRedo((h) => h.slice(0, -1));
              setSculptHistory((h) => [...h.slice(-29), offsets]);
              offsetsRef.current = next;
              setOffsets(next);
            }}
          >
            Redo sculpt
          </button>
          <button
            className="ghost-button"
            disabled={subdivideLevel >= MAX_SUBDIVIDE_LEVEL}
            onClick={() => {
              setSubdivideLevel((l) => Math.min(MAX_SUBDIVIDE_LEVEL, l + 1));
              offsetsRef.current = {};
              setOffsets({});
              setSculptHistory([]);
              setSculptRedo([]);
              onNotice('Mesh subdivided — denser vertices, smoother sculpting. Sculpt reset for the new mesh.');
            }}
          >
            Subdivide mesh ({subdivideLevel}/{MAX_SUBDIVIDE_LEVEL})
          </button>
          <button
            className="ghost-button"
            onClick={() => {
              setSculptHistory((h) => [...h.slice(-29), offsets]);
              const next: SculptOffsets = {};
              for (const part of model.parts) {
                next[part.id] = smoothAllOffsets(part, offsets[part.id], 2, subdivideLevel);
              }
              offsetsRef.current = next;
              setOffsets(next);
              onNotice('Smoothed the whole mesh.');
            }}
          >
            Smooth all
          </button>
          <label className="check-field minicad-check">
            <input type="checkbox" checked={symmetry} onChange={(e) => setSymmetry(e.target.checked)} />
            Mirror X symmetry
          </label>
          <label className="check-field minicad-check">
            <input
              type="checkbox" checked={sculptSelectedOnly}
              onChange={(e) => setSculptSelectedOnly(e.target.checked)}
            />
            Sculpt selected part only
          </label>
          <label className="check-field minicad-check">
            <input type="checkbox" checked={wireOverlay} onChange={(e) => setWireOverlay(e.target.checked)} />
            Wireframe overlay
          </label>
          {(['auto', 'ultra', 'lite'] as MiniCadQuality[]).map((q) => (
            <button
              key={q}
              className={`chip-button${quality === q ? ' active' : ''}`}
              aria-pressed={quality === q}
              onClick={() => setQuality(q)}
            >
              {q === 'auto' ? `Quality: Auto${fps ? ` (${fps} fps)` : ''}` : q === 'ultra' ? 'Ultra' : 'Lite'}
            </button>
          ))}
          {MINICAD_MATERIALS.map((m) => (
            <button
              key={m}
              className={`chip-button${material === m ? ' active' : ''}`}
              aria-pressed={material === m}
              onClick={() => setMaterial(m)}
            >
              {m}
            </button>
          ))}
          <button className="ghost-button" onClick={() => void toggleGyro()}>
            {gyroOn ? 'Tilt look: on' : 'Tilt to look'}
          </button>
          <button
            className="ghost-button"
            onClick={() => {
              const el = wrapRef.current;
              if (el?.requestFullscreen) void el.requestFullscreen().catch(() => {
                onNotice('Fullscreen unavailable here.');
              });
            }}
          >
            Fullscreen
          </button>
          <span className="muted small">
            {renderer === 'webgpu'
              ? 'Real WebGPU 3D (Vulkan/Metal underneath).'
              : renderer === 'webgl'
                ? 'Real WebGL 3D (WebGPU unavailable here).'
                : renderer === 'canvas'
                  ? 'GPU unavailable — canvas fallback renderer.'
                  : 'Starting 3D renderer…'}
          </span>
        </div>
        {sculptOn && (
          <div className="minicad-slider-row">
            <span className="minicad-slider-label">Brush</span>
            <label className="minicad-slider">
              <span>Size</span>
              <input
                type="range" min={0.25} max={2} step={0.05} value={brushRadius}
                aria-label="Brush radius"
                onChange={(e) => setBrushRadius(Number(e.target.value))}
              />
            </label>
            <label className="minicad-slider">
              <span>Strength</span>
              <input
                type="range" min={0.03} max={0.45} step={0.01} value={brushStrength}
                aria-label="Brush strength"
                onChange={(e) => setBrushStrength(Number(e.target.value))}
              />
            </label>
            <span className="muted small">
              {sculptMode === 'push' && 'Press in: dents the mesh inward.'}
              {sculptMode === 'pull' && 'Pull out: raises the mesh toward you.'}
              {sculptMode === 'smooth' && 'Smooth: relaxes bumps under the brush.'}
              {sculptMode === 'inflate' && 'Inflate: puffs the surface outward.'}
              {sculptMode === 'pinch' && 'Pinch: pulls vertices toward the brush center.'}
              {sculptMode === 'flatten' && 'Flatten: presses the surface into a flat plane.'}
            </span>
          </div>
        )}

        <h3 className="queue-title">Parts — tap to highlight</h3>
        <div className="minicad-parts">
          {uniqueLabels.map((part) => (
            <button
              key={part.id}
              className={`chip-button${selected?.label === part.label ? ' active' : ''}`}
              onClick={() => setSelectedId(part.id)}
            >
              <span className="minicad-swatch" style={{ background: part.color }} />
              {part.label}
            </button>
          ))}
        </div>

        {selected ? (
          <div className="minicad-editor">
            <div className="minicad-title-row">
              <input
                className="grow minicad-name"
                value={selected.label}
                maxLength={48}
                aria-label="Part label"
                onChange={(e) => updatePart(selected.id, { label: e.target.value })}
              />
              <span className="muted small">{selected.shape}</span>
              <input
                type="color"
                value={selected.color}
                aria-label="Part color"
                onChange={(e) => updatePart(selected.id, { color: e.target.value })}
              />
            </div>
            {(['position', 'rotation', 'scale'] as const).map((field) => (
              <div key={field} className="minicad-slider-row">
                <span className="minicad-slider-label">
                  {field === 'position' ? 'Move' : field === 'rotation' ? 'Rotate' : 'Scale'}
                </span>
                {AXES.map((axis, i) => (
                  <label key={axis} className="minicad-slider">
                    <span>{axis}</span>
                    <input
                      type="range"
                      min={field === 'position' ? -4 : field === 'rotation' ? -180 : 0.1}
                      max={field === 'position' ? 4 : field === 'rotation' ? 180 : 4}
                      step={field === 'rotation' ? 1 : 0.05}
                      value={selected[field][i]}
                      aria-label={`${field} ${axis}`}
                      onChange={(e) => {
                        const next = [...selected[field]] as [number, number, number];
                        next[i] = Number(e.target.value);
                        updatePart(selected.id, { [field]: next });
                      }}
                    />
                  </label>
                ))}
              </div>
            ))}
            <div className="minicad-slider-row">
              <span className="minicad-slider-label">Opacity</span>
              <label className="minicad-slider">
                <input
                  type="range" min={0.1} max={1} step={0.05} value={selected.opacity}
                  aria-label="Part opacity"
                  onChange={(e) => updatePart(selected.id, { opacity: Number(e.target.value) })}
                />
              </label>
            </div>
            <div className="minicad-toolbar">
              <button className="ghost-button" onClick={duplicateSelected}>Duplicate part</button>
              <button className="ghost-button danger" onClick={deleteSelected} disabled={model.parts.length <= 1}>
                Delete part
              </button>
            </div>
          </div>
        ) : (
          <p className="muted small">No part selected — tap the model or a part chip to edit it.</p>
        )}

        <div className="minicad-toolbar">
          <button className="primary-button" onClick={() => {
            onSaveFile(`MiniCAD — ${model.name}`, 'model3d', modelToJson(model));
            onNotice(`"${model.name}" saved to Files.`);
          }}>
            Save to Files
          </button>
          <button className="ghost-button" onClick={exportPng}>Export PNG</button>
          <button className="ghost-button" onClick={() => {
            download(`${slug}.json`, new Blob([modelToJson(model)], { type: 'application/json' }));
            onNotice('Model JSON downloaded.');
          }}>
            Export JSON
          </button>
          <label className="ghost-button minicad-import">
            Import JSON
            <input
              type="file" accept="application/json,.json" hidden
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void importJson(file);
                e.target.value = '';
              }}
            />
          </label>
          <button className="ghost-button" onClick={undo} disabled={!history.length}>Undo</button>
          <button className="ghost-button danger" onClick={clearModel}>Clear</button>
        </div>
        <p className="muted small">
          Ask in COMMS: "make a 3D rocket in MiniCAD" or "show me a neuron" —
          the AI builds it here. Presets: {ALL_PRESETS.length} total.
        </p>
      </section>
    </div>
  );
}
