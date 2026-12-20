// Animatus workstation: paint studio + editing timeline + AI animator.
// Grolo (Kaggle AI video, slow) vs Animatus (code/canvas animation,
// instant). Stage 1280x720 scaled to fit; one-touch pointer drawing.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { callFunction, load, save, type GroqModel } from './lib';
import {
  MP4_RECORDER_CANDIDATES,
  WEBM_RECORDER_CANDIDATES,
  canvasToWebpBytes,
  downloadBlob,
  exportFileName,
  muxAnimatedWebp,
  pickRecorderMimeType,
} from './mediaExport';
import { ANIMATUS_MODEL, buildAnimatusPrompt } from '../shared/animatusPrompt.mjs';
import {
  ANIMATUS_EXPORT_HEIGHT,
  ANIMATUS_EXPORT_SCALE,
  ANIMATUS_EXPORT_WIDTH,
  ANIMATUS_RENDER_SCALE,
  ANIMATUS_BLENDS,
  ANIMATUS_BRUSHES,
  ANIMATUS_LAYERS,
  ANIMATUS_STAGE,
  ANIMATUS_MOTION_MODEL,
  ANIMATUS_MOTION_STYLES,
  addDetailLayers,
  cloneFrame,
  generateMotionScene,
  cursorPathForFrame,
  tweenProject,
  type AnimEasing,
  deleteFrame,
  drawFrame,
  drawShape,
  exportStandaloneHtml,
  extractSceneSpec,
  flipFrameShapes,
  frameAtTime,
  makeFrame,
  makeProject,
  makeShape,
  moveFrame,
  rotateFrameShapes,
  spriteLayout,
  starterProject,
  totalDurationMs,
  validateSceneSpec,
  type AnimBlend,
  type AnimBrush,
  type AnimFrame,
  type AnimLayer,
  type AnimProject,
  type AnimShape,
} from './animatus';
import {
  ANIMATUS_HAND_MODEL,
  applyLineBoil,
  drawHandStrokeUntil,
  handPoseAt,
  planHandDrawing,
  starryNightHandPlan,
  type HandPlan,
} from './animatusHand';
import {
  analyzeHandTrack,
  handTrackToTrainingSamples,
  profileFromAnalysis,
  type HandProfile,
  type HandTrackFrame,
} from './animatusHandTracking.ts';
import {
  extractImperfectionStyle,
  styleToHandOpts,
  traceImageToStrokes,
  type ImperfectionStyle,
  type SampleStroke,
} from './animatusHandStyle.ts';

type Tool = 'brush' | 'eraser' | 'line' | 'rect' | 'ellipse' | 'star' | 'heart' | 'fill' | 'text';

const PALETTE = [
  '#1f2321', '#ffffff', '#2f7d6b', '#57a773', '#f2c94c', '#e07a5f',
  '#b3261e', '#3d5a80', '#98c1d9', '#7b5ea7', '#e8a2bf', '#8a6642',
];

interface Props {
  ownerId: string;
  model: GroqModel;
  /** Spec staged from an MCP view link; validated before loading. */
  externalProject?: { id: string; spec: unknown } | null;
  onSaveFile: (name: string, kind: 'app' | 'animation', content: string) => void;
  onNotice: (message: string) => void;
}

function s0IsBrush(shape: AnimShape | null): boolean {
  return shape?.kind === 'stroke';
}

function storageKey(ownerId: string): string {
  return `animatusProject:${ownerId}`;
}

function loadProject(ownerId: string): AnimProject {
  const saved = load<AnimProject | null>(storageKey(ownerId), null);
  if (saved) {
    const checked = validateSceneSpec(saved);
    if ('project' in checked) {
      // validateSceneSpec re-ids frames; keep paint images it sanitized.
      return { ...checked.project, id: saved.id, ownerId, title: saved.title };
    }
  }
  return starterProject(ownerId);
}

async function decodeImage(dataUrl: string | null): Promise<HTMLImageElement | null> {
  if (!dataUrl) return null;
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}

export default function Animatus({ ownerId, model: _model, externalProject, onSaveFile, onNotice }: Props) {
  const [project, setProject] = useState<AnimProject>(() => loadProject(ownerId));
  const [frameIndex, setFrameIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  // Editing center + frame strip stay hidden until Afraz opens them.
  const [editingCenterOpen, setEditingCenterOpen] = useState(false);
  const [onion, setOnion] = useState(true);
  const [tool, setTool] = useState<Tool>('brush');
  const [color, setColor] = useState('#2f7d6b');
  const [brushSize, setBrushSize] = useState(10);
  const [brush, setBrush] = useState<AnimBrush>('round');
  const [activeLayer, setActiveLayer] = useState<AnimLayer>('character');
  const [blend, setBlend] = useState<AnimBlend>('source-over');
  const [shapeOpacity, setShapeOpacity] = useState(1);
  const [textValue, setTextValue] = useState('Hello');
  const [prompt, setPrompt] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const [exportBusy, setExportBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [clipboard, setClipboard] = useState<AnimFrame | null>(null);
  // AI self-animation: visible cursor paints/edits frame by frame when
  // code animation looks flat/choppy. Speed drives cursor + playback.
  const [speed, setSpeed] = useState(1);
  const [easing, setEasing] = useState<AnimEasing>('ease-in-out');
  const [squash, setSquash] = useState(true);
  const [inbetweens, setInbetweens] = useState(2);
  const [cursor, setCursor] = useState<{ x: number; y: number; label: string } | null>(null);
  // Digital hand: a visible pen draws stroke by stroke (pressure +
  // speed + tremor), then the painting animates with line boil.
  const [handDrawing, setHandDrawing] = useState(false);
  const [imperfection, setImperfection] = useState(1);
  const penRef = useRef<HTMLDivElement | null>(null);
  const penLabelRef = useRef<HTMLSpanElement | null>(null);
  const handRef = useRef<{
    plan: HandPlan;
    raf: number;
    lastNow: number;
    elapsed: number;
    drawn: number[];
    offscreen: HTMLCanvasElement;
    doneProject: AnimProject | null;
    labelAt: number;
  } | null>(null);
  const handSamplesRef = useRef<{ count: number; pressure: number }>({ count: 0, pressure: 0 });
  // Afraz sample drawings: his own paint strokes (copy-then-invent).
  const sampleStrokesRef = useRef<SampleStroke[]>([]);
  const currentSampleRef = useRef<SampleStroke | null>(null);
  // Free video hand tracking (camera + MediaPipe, on-device): measures
  // real tremor/pressure/speed. EMG hardware is expensive — not needed.
  const [tracking, setTracking] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const trackRef = useRef<{
    stream: MediaStream; raf: number; frames: HandTrackFrame[]; startedAt: number;
  } | null>(null);
  const [selfAnimating, setSelfAnimating] = useState(false);
  const selfAnimCancelRef = useRef(false);
  const undoRef = useRef<string[]>([]);
  const redoRef = useRef<string[]>([]);
  const [, setHistoryTick] = useState(0);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const paintRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef<{
    points: [number, number][];
    start: [number, number];
    shape: AnimShape | null;
  } | null>(null);
  const projectRef = useRef(project);
  projectRef.current = project;
  const frameIndexRef = useRef(frameIndex);
  frameIndexRef.current = frameIndex;
  const speedRef = useRef(1);

  const frame = project.frames[Math.min(frameIndex, project.frames.length - 1)];

  // Owner-scoped autosave on this device (Supabase sync covers Files;
  // the working project itself is device-local until saved to Files).
  useEffect(() => {
    save(storageKey(ownerId), { ...project, ownerId, updatedAt: Date.now() });
  }, [project, ownerId]);

  // A chat animatus_create tool may have staged a project while this
  // window was closed; pick it up on mount / owner change. An MCP
  // view-link spec wins: validate it and load that exact animation.
  const appliedExternalRef = useRef<string | null>(null);
  useEffect(() => {
    if (externalProject && appliedExternalRef.current !== externalProject.id) {
      appliedExternalRef.current = externalProject.id;
      const checked = validateSceneSpec(externalProject.spec);
      if ('project' in checked) {
        setProject({ ...checked.project, ownerId });
        setFrameIndex(0);
        onNotice(`Opened from MCP link: “${checked.project.title}” (${checked.project.frames.length} frames).`);
        return;
      }
      onNotice(`MCP link animation was invalid: ${checked.error}`);
    }
    setProject(loadProject(ownerId));
    setFrameIndex(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ownerId, externalProject]);

  const mutate = useCallback((next: AnimProject, record = true) => {
    if (record) {
      undoRef.current = [...undoRef.current.slice(-49), JSON.stringify(projectRef.current)];
      redoRef.current = [];
      setHistoryTick((t) => t + 1);
    }
    setProject({ ...next, updatedAt: Date.now() });
  }, []);

  const updateFrame = useCallback(
    (index: number, patch: Partial<AnimFrame>, record = true) => {
      const p = projectRef.current;
      mutate(
        { ...p, frames: p.frames.map((f, i) => (i === index ? { ...f, ...patch } : f)) },
        record,
      );
    },
    [mutate],
  );

  // ---------- Stage rendering ----------
  const render = useCallback(async () => {
    if (handRef.current) return; // digital hand owns the stage
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    // Supersampled backing store (2560x1440) over the 1280x720 stage:
    // crisp edges/text on retina and large screens, same coordinates.
    ctx.setTransform(ANIMATUS_RENDER_SCALE, 0, 0, ANIMATUS_RENDER_SCALE, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    const p = projectRef.current;
    const idx = Math.min(frameIndexRef.current, p.frames.length - 1);
    const current = p.frames[idx];
    const [paint, onionPaint] = await Promise.all([
      decodeImage(current.image),
      onion && idx > 0 ? decodeImage(p.frames[idx - 1].image) : Promise.resolve(null),
    ]);
    // A newer render may have superseded us; still safe to draw latest refs.
    drawFrame(
      ctx, p, current, paint,
      onion && idx > 0 ? { frame: p.frames[idx - 1], image: onionPaint } : null,
    );
    const draft = drawingRef.current?.shape;
    if (draft) drawShape(ctx, draft);
  }, [onion]);

  useEffect(() => {
    void render();
  }, [project, frameIndex, render]);

  // Playback loop honoring per-frame durations.
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const start = performance.now() - project.frames
      .slice(0, frameIndexRef.current)
      .reduce((s, f) => s + f.durationMs, 0);
    const tick = (now: number) => {
      setFrameIndex(frameAtTime(projectRef.current, (now - start) * speedRef.current));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing]);

  // ---------- Paint studio ----------
  function stagePoint(e: React.PointerEvent): [number, number] {
    const rect = canvasRef.current!.getBoundingClientRect();
    return [
      ((e.clientX - rect.left) / rect.width) * ANIMATUS_STAGE.width,
      ((e.clientY - rect.top) / rect.height) * ANIMATUS_STAGE.height,
    ];
  }

  async function paintCanvas(): Promise<HTMLCanvasElement> {
    if (!paintRef.current) {
      paintRef.current = document.createElement('canvas');
      paintRef.current.width = ANIMATUS_STAGE.width * ANIMATUS_RENDER_SCALE;
      paintRef.current.height = ANIMATUS_STAGE.height * ANIMATUS_RENDER_SCALE;
    }
    const c = paintRef.current;
    const ctx = c.getContext('2d')!;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    const img = await decodeImage(frame.image);
    if (img) ctx.drawImage(img, 0, 0, c.width, c.height);
    // Callers draw in stage coordinates; scale them onto the 2x raster.
    ctx.setTransform(ANIMATUS_RENDER_SCALE, 0, 0, ANIMATUS_RENDER_SCALE, 0, 0);
    return c;
  }

  async function floodFill(x: number, y: number, fillColor: string) {
    // Flood fill on a composite of background+paint, stored back as paint.
    const c = await paintCanvas();
    const ctx = c.getContext('2d')!;
    const W = c.width;
    const H = c.height;
    const data = ctx.getImageData(0, 0, W, H);
    const px = Math.floor(x * ANIMATUS_RENDER_SCALE);
    const py = Math.floor(y * ANIMATUS_RENDER_SCALE);
    if (px < 0 || py < 0 || px >= W || py >= H) return;
    const idx = (py * W + px) * 4;
    const target = [data.data[idx], data.data[idx + 1], data.data[idx + 2], data.data[idx + 3]];
    const probe = document.createElement('canvas').getContext('2d')!;
    probe.fillStyle = fillColor;
    probe.fillRect(0, 0, 1, 1);
    const fc = probe.getImageData(0, 0, 1, 1).data;
    if (target.every((v, i) => v === fc[i])) return;
    const stack: [number, number][] = [[px, py]];
    const seen = new Uint8Array(W * H);
    while (stack.length) {
      const [cx, cy] = stack.pop()!;
      if (cx < 0 || cy < 0 || cx >= W || cy >= H || seen[cy * W + cx]) continue;
      const i = (cy * W + cx) * 4;
      if (!target.every((v, k) => Math.abs(data.data[i + k] - v) < 24)) continue;
      seen[cy * W + cx] = 1;
      data.data[i] = fc[0]; data.data[i + 1] = fc[1];
      data.data[i + 2] = fc[2]; data.data[i + 3] = 255;
      stack.push([cx + 1, cy], [cx - 1, cy], [cx, cy + 1], [cx, cy - 1]);
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.putImageData(data, 0, 0);
    updateFrame(frameIndex, { image: c.toDataURL('image/png'), showPaint: true });
  }

  function onPointerDown(e: React.PointerEvent) {
    if (playing) return;
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    const point = stagePoint(e);
    setError(null);
    if (tool === 'fill') {
      void floodFill(point[0], point[1], color);
      return;
    }
    if (tool === 'text') {
      const shape = makeShape({
        kind: 'text', x: point[0], y: point[1], text: textValue || 'Text',
        fill: color, fontSize: Math.max(20, brushSize * 5),
        layer: activeLayer, blend, opacity: shapeOpacity,
      });
      updateFrame(frameIndex, { shapes: [...frame.shapes, shape], showShapes: true });
      return;
    }
    let shape: AnimShape | null = null;
    if (tool === 'brush' || tool === 'eraser') {
      shape = makeShape({
        kind: 'stroke', points: [point], x: point[0], y: point[1],
        stroke: tool === 'eraser' ? frame.background : color,
        fill: tool === 'eraser' ? frame.background : color,
        strokeWidth: brushSize, brush, layer: activeLayer, blend,
        opacity: shapeOpacity,
      });
    } else if (tool === 'line') {
      shape = makeShape({
        kind: 'line', x: point[0], y: point[1], x2: point[0], y2: point[1],
        stroke: color, fill: color, strokeWidth: brushSize,
        layer: activeLayer, blend, opacity: shapeOpacity,
      });
    } else {
      shape = makeShape({
        kind: tool, x: point[0], y: point[1], w: 0, h: 0,
        fill: color, stroke: color, strokeWidth: Math.max(1, brushSize / 3),
        layer: activeLayer, blend, opacity: shapeOpacity,
      });
    }
    drawingRef.current = { points: [point], start: point, shape };
    if (tool === 'brush') {
      currentSampleRef.current = {
        points: [{ x: point[0], y: point[1], tMs: performance.now(), pressure: e.pressure || 0.5, width: brushSize }],
      };
    }
    void render();
  }

  function onPointerMove(e: React.PointerEvent) {
    const drawing = drawingRef.current;
    if (!drawing?.shape) return;
    const point = stagePoint(e);
    if (s0IsBrush(drawing.shape)) {
      // The hand learns from Afraz's own painting: pressure samples
      // (real training data for the next Hand Model version).
      handSamplesRef.current.count += 1;
      handSamplesRef.current.pressure += e.pressure || 0.5;
      currentSampleRef.current?.points.push({
        x: point[0], y: point[1], tMs: performance.now(),
        pressure: e.pressure || 0.5, width: brushSize,
      });
    }
    const s = drawing.shape;
    if (s.kind === 'stroke') {
      drawing.points.push(point);
      drawing.shape = { ...s, points: [...drawing.points] };
    } else if (s.kind === 'line') {
      drawing.shape = { ...s, x2: point[0], y2: point[1] };
    } else {
      drawing.shape = {
        ...s,
        x: Math.min(drawing.start[0], point[0]),
        y: Math.min(drawing.start[1], point[1]),
        w: Math.abs(point[0] - drawing.start[0]),
        h: Math.abs(point[1] - drawing.start[1]),
      };
    }
    void render();
  }

  async function onPointerUp() {
    if (handSamplesRef.current.count > 0) {
      const prev = load<{ count: number; pressure: number }>(
        `animatusHandCalibration:${ownerId}`, { count: 0, pressure: 0 });
      save(`animatusHandCalibration:${ownerId}`, {
        count: prev.count + handSamplesRef.current.count,
        pressure: prev.pressure + handSamplesRef.current.pressure,
      });
      handSamplesRef.current = { count: 0, pressure: 0 };
    }
    if (currentSampleRef.current && currentSampleRef.current.points.length >= 4) {
      sampleStrokesRef.current = [...sampleStrokesRef.current.slice(-119), currentSampleRef.current];
    }
    currentSampleRef.current = null;
    const drawing = drawingRef.current;
    drawingRef.current = null;
    if (!drawing?.shape) return;
    const s = drawing.shape;
    if (tool === 'brush' || tool === 'eraser') {
      // Bake strokes into the paint raster layer.
      const c = await paintCanvas();
      const ctx = c.getContext('2d')!;
      if (tool === 'eraser') ctx.globalCompositeOperation = 'destination-out';
      drawShape(ctx, { ...s, stroke: tool === 'eraser' ? '#000' : s.stroke });
      ctx.globalCompositeOperation = 'source-over';
      updateFrame(frameIndex, { image: c.toDataURL('image/png'), showPaint: true });
    } else if (s.kind === 'line' || s.w > 4 || s.h > 4) {
      updateFrame(frameIndex, { shapes: [...frame.shapes, s], showShapes: true });
    } else {
      void render();
    }
  }

  // ---------- Editing workstation ----------
  const undo = () => {
    const prev = undoRef.current[undoRef.current.length - 1];
    if (!prev) return;
    undoRef.current = undoRef.current.slice(0, -1);
    redoRef.current = [...redoRef.current, JSON.stringify(projectRef.current)];
    setProject(JSON.parse(prev) as AnimProject);
    setHistoryTick((t) => t + 1);
  };
  const redo = () => {
    const next = redoRef.current[redoRef.current.length - 1];
    if (!next) return;
    redoRef.current = redoRef.current.slice(0, -1);
    undoRef.current = [...undoRef.current, JSON.stringify(projectRef.current)];
    setProject(JSON.parse(next) as AnimProject);
    setHistoryTick((t) => t + 1);
  };

  async function transformPaint(fn: (ctx: CanvasRenderingContext2D, c: HTMLCanvasElement) => void) {
    if (!frame.image) return null;
    const src = await decodeImage(frame.image);
    if (!src) return null;
    const c = document.createElement('canvas');
    c.width = ANIMATUS_STAGE.width * ANIMATUS_RENDER_SCALE;
    c.height = ANIMATUS_STAGE.height * ANIMATUS_RENDER_SCALE;
    const ctx = c.getContext('2d')!;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    fn(ctx, c);
    ctx.drawImage(src, 0, 0, c.width, c.height);
    return c.toDataURL('image/png');
  }

  async function flipFrame() {
    const image = await transformPaint((ctx, c) => {
      ctx.translate(c.width, 0);
      ctx.scale(-1, 1);
    });
    const flipped = flipFrameShapes(frame);
    updateFrame(frameIndex, { shapes: flipped.shapes, ...(image ? { image } : {}) });
  }

  async function rotateFrame() {
    const image = await transformPaint((ctx, c) => {
      ctx.translate(c.width / 2, c.height / 2);
      ctx.rotate(Math.PI / 2);
      ctx.scale(c.width / c.height, c.height / c.width);
      ctx.translate(-c.width / 2, -c.height / 2);
    });
    const rotated = rotateFrameShapes(frame);
    updateFrame(frameIndex, { shapes: rotated.shapes, ...(image ? { image } : {}) });
  }

  // ---------- AI animator ----------
  async function aiCreate() {
    const description = prompt.trim();
    if (!description || aiBusy) return;
    // Dedicated Animatus Motion Model first: known animated styles
    // generate instantly with real motion, no text LLM at all.
    const motion = generateMotionScene(description, ownerId);
    if (motion && /hand|pen|draw it|paint it/.test(description.toLowerCase())) {
      startHandDrawing(
        planHandDrawing(motion.frames[0], measuredHandOpts()),
        motion,
        motion.frames[0].background,
      );
      return;
    }
    if (motion) {
      mutate(motion);
      setFrameIndex(0);
      setPlaying(true);
      onNotice(
        `${ANIMATUS_MOTION_MODEL} generated “${motion.title}” instantly ` +
          `(${motion.frames.length} animated frames, seamless loop) — no Qwen/text model used.`,
      );
      return;
    }
    setAiBusy(true);
    setError(null);
    try {
      // Creative lane: biggest model, temp 0.95, 9000 tokens, layered
      // detail prompt (shared/animatusPrompt.mjs) — NOT main chat 0.6.
      const data = await callFunction<{
        message: { content: string | null };
      }>('chat', {
        body: {
          mode: 'neois',
          callType: 'animatus',
          model: ANIMATUS_MODEL,
          prompt: buildAnimatusPrompt(description),
        },
      });
      const result = extractSceneSpec(data.message.content ?? '');
      if ('error' in result) {
        setError(`${result.error} Nothing was changed — try describing it again.`);
        return;
      }
      const smoothed = tweenProject(addDetailLayers(result.project), 2, easing, squash);
      mutate({ ...smoothed, ownerId });
      setFrameIndex(0);
      setTimeout(() => void aiAnimatesItself(), 350);
      onNotice(
        `Animatus created “${result.project.title}” (${result.project.frames.length} detailed keyframes, ` +
          `${result.project.frames[0]?.shapes.length ?? 0}+ shapes/frame + detail layers) — ` +
          'instant code/canvas animation, not a Grolo Kaggle render.',
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setAiBusy(false);
    }
  }

  // ---------- Exports ----------
  function exportHtml(saveToFiles: boolean) {
    const html = exportStandaloneHtml(project);
    if (saveToFiles) {
      onSaveFile(`Animatus — ${project.title}`, 'app', html);
      onNotice('Saved standalone HTML animation to Files (preview in Live Maker).');
    } else {
      downloadBlob(
        exportFileName(project.title, 'html'),
        new Blob([html], { type: 'text/html' }),
      );
    }
  }

  async function renderFrameTo(
    ctx: CanvasRenderingContext2D,
    index: number,
    dx = 0,
    dy = 0,
    scale = ANIMATUS_EXPORT_SCALE,
  ) {
    const f = project.frames[index];
    const img = await decodeImage(f.image);
    ctx.save();
    ctx.translate(dx, dy);
    ctx.scale(scale, scale);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    drawFrame(ctx, project, f, img);
    ctx.restore();
  }

  async function exportSprite() {
    const { cols, sheetWidth, sheetHeight } = spriteLayout(
      project.frames.length,
      project.width * ANIMATUS_RENDER_SCALE,
      project.height * ANIMATUS_RENDER_SCALE,
    );
    const c = document.createElement('canvas');
    c.width = sheetWidth;
    c.height = sheetHeight;
    const ctx = c.getContext('2d')!;
    for (let i = 0; i < project.frames.length; i++) {
      await renderFrameTo(ctx, i, (i % cols) * project.width * ANIMATUS_RENDER_SCALE, Math.floor(i / cols) * project.height * ANIMATUS_RENDER_SCALE, ANIMATUS_RENDER_SCALE);
    }
    c.toBlob((blob) => {
      if (blob) downloadBlob('animatus-sprite-sheet.png', blob);
      else setError('Sprite sheet export failed in this browser.');
    }, 'image/png');
  }

  // MP4 / WebM: record the stage canvas in real time, honoring
  // per-frame durations, effects (drawFrame applies them) and speed.
  // MP4 recording only exists in some browsers (Safari, newer Chrome);
  // where MediaRecorder has no video/mp4 we say so exactly and point
  // at WebM — never a renamed WebM pretending to be MP4.
  async function exportVideo(format: 'mp4' | 'webm') {
    if (exportBusy) return;
    const label = format.toUpperCase();
    setError(null);
    const c = document.createElement('canvas');
    c.width = ANIMATUS_EXPORT_WIDTH;
    c.height = ANIMATUS_EXPORT_HEIGHT;
    const stream = (c as HTMLCanvasElement & {
      captureStream?: (fps: number) => MediaStream;
    }).captureStream?.(project.fps);
    const mimeType = typeof MediaRecorder === 'undefined'
      ? null
      : pickRecorderMimeType(
          format === 'mp4' ? MP4_RECORDER_CANDIDATES : WEBM_RECORDER_CANDIDATES,
          (candidate) => MediaRecorder.isTypeSupported(candidate),
        );
    if (!stream || !mimeType) {
      setError(
        format === 'mp4'
          ? 'MP4 export is not supported in this browser (MediaRecorder has no video/mp4 here) — Download WebM or HTML instead.'
          : 'WebM export is not supported in this browser — HTML and sprite PNG still work.',
      );
      return;
    }
    setExportBusy(`Recording ${label}…`);
    try {
      const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 16_000_000 });
      const chunks: Blob[] = [];
      recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      const done = new Promise<void>((resolve) => {
        recorder.onstop = () => resolve();
      });
      recorder.start();
      const ctx = c.getContext('2d')!;
      for (let i = 0; i < project.frames.length; i++) {
        await renderFrameTo(ctx, i);
        await new Promise((r) => setTimeout(r, project.frames[i].durationMs / speedRef.current));
      }
      recorder.stop();
      await done;
      downloadBlob(
        exportFileName(project.title, format),
        new Blob(chunks, { type: mimeType.split(';')[0] }),
      );
      onNotice(`${label} exported in 1920×1080 HD (${project.frames.length} frames, ${speedRef.current}× speed).`);
    } catch (err) {
      setError(`${label} export failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setExportBusy(null);
    }
  }

  // Animated WebP: encode each frame as a still WebP, then mux the
  // bitstreams into one looping animated WebP (pure JS, mediaExport).
  async function exportWebp() {
    if (exportBusy) return;
    setError(null);
    setExportBusy('Encoding WebP…');
    try {
      const c = document.createElement('canvas');
      c.width = ANIMATUS_EXPORT_WIDTH;
      c.height = ANIMATUS_EXPORT_HEIGHT;
      const ctx = c.getContext('2d')!;
      const frames = [];
      for (let i = 0; i < project.frames.length; i++) {
        setExportBusy(`Encoding WebP frame ${i + 1}/${project.frames.length}…`);
        await renderFrameTo(ctx, i);
        frames.push({
          stillWebp: await canvasToWebpBytes(c, 0.95),
          durationMs: Math.round(project.frames[i].durationMs / speedRef.current),
        });
      }
      const bytes = muxAnimatedWebp({
        width: ANIMATUS_EXPORT_WIDTH,
        height: ANIMATUS_EXPORT_HEIGHT,
        frames,
        loopCount: 0,
      });
      downloadBlob(
        exportFileName(project.title, 'webp'),
        new Blob([bytes.buffer as ArrayBuffer], { type: 'image/webp' }),
      );
      onNotice(
        `Animated WebP exported in 1920×1080 HD (${frames.length} frames, loops forever, ` +
          `${(bytes.length / 1024).toFixed(0)} KB).`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setExportBusy(null);
    }
  }

  useEffect(() => { speedRef.current = speed; }, [speed]);


  // ---------- Digital hand: pen moves like a human, lo-fi imperfect ----------
  function stopHandDrawing(restore = true) {
    const hand = handRef.current;
    if (hand) cancelAnimationFrame(hand.raf);
    handRef.current = null;
    setHandDrawing(false);
    if (penRef.current) penRef.current.style.display = 'none';
    if (restore) void render();
  }

  function startHandDrawing(plan: HandPlan, doneProject: AnimProject | null, background: string) {
    stopHandDrawing(false);
    setPlaying(false);
    setError(null);
    const offscreen = document.createElement('canvas');
    offscreen.width = ANIMATUS_STAGE.width * ANIMATUS_RENDER_SCALE;
    offscreen.height = ANIMATUS_STAGE.height * ANIMATUS_RENDER_SCALE;
    const octx = offscreen.getContext('2d')!;
    octx.setTransform(ANIMATUS_RENDER_SCALE, 0, 0, ANIMATUS_RENDER_SCALE, 0, 0);
    octx.fillStyle = background;
    octx.fillRect(0, 0, ANIMATUS_STAGE.width, ANIMATUS_STAGE.height);
    // Lo-fi paper grain under the paint.
    octx.globalAlpha = 0.05;
    octx.fillStyle = '#ffffff';
    for (let i = 0; i < 900; i++) {
      octx.fillRect((i * 613) % 1280, (i * 389) % 720, 2, 2);
    }
    octx.globalAlpha = 1;
    const hand = {
      plan, raf: 0, lastNow: performance.now(), elapsed: 0,
      drawn: plan.strokes.map(() => 0), offscreen, doneProject, labelAt: 0,
    };
    handRef.current = hand;
    setHandDrawing(true);
    onNotice(
      `${ANIMATUS_HAND_MODEL} is drawing by hand: ${plan.stats.strokeCount} pen strokes, ` +
        `pressure + speed + tremor, ${(plan.totalMs / 1000).toFixed(0)}s timelapse. ` +
        'Watch the pen — it lifts, hovers, overshoots and corrects like a person.',
    );
    const tick = (now: number) => {
      if (handRef.current !== hand) return;
      hand.elapsed += Math.min(80, now - hand.lastNow) * speedRef.current;
      hand.lastNow = now;
      const elapsed = hand.elapsed;
      plan.strokes.forEach((stroke, i) => {
        hand.drawn[i] = drawHandStrokeUntil(octx, stroke, elapsed, hand.drawn[i]);
      });
      const canvas = canvasRef.current;
      const ctx = canvas?.getContext('2d');
      if (canvas && ctx) {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(offscreen, 0, 0);
      }
      const pose = handPoseAt(plan, elapsed);
      const pen = penRef.current;
      if (pose && pen) {
        pen.style.display = 'block';
        pen.style.left = `${(pose.x / ANIMATUS_STAGE.width) * 100}%`;
        pen.style.top = `${(pose.y / ANIMATUS_STAGE.height) * 100}%`;
        const liftScale = pose.penDown ? 1 : 1.22;
        const squash = pose.penDown ? 1 - pose.pressure * 0.08 : 1;
        pen.style.transform =
          `translate(-7px, -52px) rotate(${pose.tilt - 28}deg) scale(${liftScale}, ${liftScale * squash})`;
        pen.style.filter = pose.penDown
          ? 'drop-shadow(2px 3px 2px rgba(0,0,0,0.35))'
          : 'drop-shadow(10px 16px 6px rgba(0,0,0,0.30))';
        if (penLabelRef.current && now - hand.labelAt > 140) {
          hand.labelAt = now;
          penLabelRef.current.textContent = pose.penDown
            ? `${pose.label} · pressure ${Math.round(pose.pressure * 100)}% · ${Math.round(pose.speed)} px/s`
            : pose.label;
        }
      }
      if (elapsed >= plan.totalMs) {
        const finished = hand.doneProject;
        stopHandDrawing(false);
        if (finished) {
          mutate(applyLineBoil(finished, 0.6 + imperfection * 0.6));
          setFrameIndex(0);
          setPlaying(true);
          onNotice(
            'Hand finished — now it animates with lo-fi line boil: ' +
              'the lines vibrate a little every frame, like real hand-drawn animation.',
          );
        } else {
          void render();
          onNotice('Digital hand finished drawing this frame, stroke by stroke.');
        }
        return;
      }
      hand.raf = requestAnimationFrame(tick);
    };
    hand.raf = requestAnimationFrame(tick);
  }


  async function stopHandTracking(analyze = true) {
    const track = trackRef.current;
    if (!track) return;
    cancelAnimationFrame(track.raf);
    track.stream.getTracks().forEach((t) => t.stop());
    trackRef.current = null;
    setTracking(false);
    if (!analyze) return;
    const analysis = analyzeHandTrack(track.frames);
    if (!analysis) {
      setError('Hand tracking got too few frames — keep your hand in view and try again.');
      return;
    }
    const profile = profileFromAnalysis(analysis);
    save(`animatusHandProfile:${ownerId}`, profile);
    const samples = handTrackToTrainingSamples(track.frames);
    save(`animatusHandTrainingSamples:${ownerId}`, samples);
    onNotice(
      `Measured your real hand (free video tracking, on-device): ` +
        `micro-vibration ${analysis.tremorHz.toFixed(1)} Hz at ` +
        `${analysis.tremorAmpPx.toFixed(1)}px, avg pressure ` +
        `${Math.round(analysis.avgPressure * 100)}%, avg speed ` +
        `${Math.round(analysis.avgSpeed)} px/s, ${analysis.strokeCount} strokes. ` +
        `Digital hand now uses your tremor ×${profile.tremorScale.toFixed(2)} / ` +
        `pressure ×${profile.pressureScale.toFixed(2)}. ` +
        `${samples.features.length} training samples saved locally for Hand Model 0.2.`,
    );
  }

  async function startHandTracking(file?: File) {
    if (tracking) { void stopHandTracking(); return; }
    setError(null);
    try {
      // Osmo Pocket 3 on tripod, two free routes: import the recorded
      // MP4 (best: 4K/60, wide lens keeps hand in frame) or live
      // webcam mode over USB. No EMG hardware.
      const stream = file
        ? new MediaStream()
        : await navigator.mediaDevices.getUserMedia({
            video: { facingMode: 'user', width: 640, height: 480 }, audio: false,
          });
      setTracking(true);
      // Wait a tick for the <video> element to mount.
      await new Promise((r) => setTimeout(r, 60));
      const video = videoRef.current;
      if (!video) throw new Error('camera preview missing');
      if (file) {
        video.srcObject = null;
        video.src = URL.createObjectURL(file);
        video.muted = true;
      } else {
        video.srcObject = stream;
      }
      await video.play();
      onNotice(file
        ? `Measuring hand from “${file.name}” on-device (Osmo tripod video) — ` +
          'landmarks frame by frame, nothing uploads.'
        : 'Measuring your hand for up to 30s: draw in the air or on paper in view, ' +
          'pinch thumb+index = pen down, open hand = pen up. Video stays on this device. ' +
          'Tap “Stop measuring” when done.');
      // MediaPipe Tasks Vision from CDN (CSP already allows jsdelivr +
      // wasm). Free, on-device inference; no EMG hardware.
      const visionUrl: string =
        'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs';
      const vision = await import(/* @vite-ignore */ visionUrl) as {
        FilesetResolver: { forVisionTasks: (url: string) => Promise<unknown> };
        HandLandmarker: {
          createFromOptions: (fileset: unknown, options: unknown) => Promise<{
            detectForVideo: (video: HTMLVideoElement, ts: number) => {
              landmarks?: { x: number; y: number; z: number }[][];
            };
          }>;
        };
      };
      const fileset = await vision.FilesetResolver.forVisionTasks(
        'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm',
      );
      const landmarker = await vision.HandLandmarker.createFromOptions(fileset, {
        baseOptions: {
          modelAssetPath:
            'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
        },
        runningMode: 'VIDEO',
        numHands: 1,
      });
      const track = { stream, raf: 0, frames: [] as HandTrackFrame[], startedAt: performance.now() };
      trackRef.current = track;
      const loop = () => {
        if (trackRef.current !== track) return;
        const now = performance.now();
        try {
          const result = landmarker.detectForVideo(video, now);
          const landmarks = result.landmarks?.[0];
          if (landmarks && landmarks.length >= 21) {
            track.frames.push({ tMs: now, landmarks });
          }
        } catch { /* frame skip */ }
        const limitMs = file ? 180000 : 30000;
        if (now - track.startedAt > limitMs || (file && video.ended)) {
          void stopHandTracking(); return;
        }
        track.raf = requestAnimationFrame(loop);
      };
      track.raf = requestAnimationFrame(loop);
    } catch (err) {
      setTracking(false);
      setError(
        `Hand tracking could not start (${err instanceof Error ? err.message : String(err)}). ` +
          'Camera permission + internet for the free MediaPipe model are needed; nothing was recorded.',
      );
    }
  }

  function measuredHandOpts() {
    const profile = load<HandProfile | null>(`animatusHandProfile:${ownerId}`, null);
    const style = load<ImperfectionStyle | null>(`animatusHandStyle:${ownerId}`, null);
    // Sample-drawing style (copy-then-invent) wins for imperfection;
    // video-tracked profile wins for tremor/pressure when present.
    const styleOpts = style ? styleToHandOpts(style) : null;
    return {
      imperfection: styleOpts ? styleOpts.imperfection * imperfection : imperfection,
      tremorScale: profile?.tremorScale ?? styleOpts?.tremorScale,
      pressureScale: profile?.pressureScale ?? styleOpts?.pressureScale,
      overshootScale: styleOpts?.overshootScale,
      correctionRate: styleOpts?.correctionRate,
    };
  }

  function trainHandOnSamples() {
    const style = extractImperfectionStyle(sampleStrokesRef.current);
    if (!style) {
      setError('Draw a few sample strokes with the brush first — the hand learns your imperfection from them.');
      return;
    }
    save(`animatusHandStyle:${ownerId}`, style);
    onNotice(
      `Hand trained on your ${style.sampleStrokes} sample strokes (${style.samplePoints} points): ` +
        `wobble ${style.wobbleAmpPx.toFixed(1)}px @ ${style.wobbleHz.toFixed(1)}Hz, ` +
        `pressure ${Math.round(style.avgPressure * 100)}%, overshoot ${style.overshootPx.toFixed(1)}px, ` +
        `corrections ${Math.round(style.correctionRate * 100)}%. ` +
        'Now “Hand draws Starry Night” invents with YOUR hand.',
    );
  }

  async function copySampleDrawing(file: File) {
    try {
      const bitmap = await createImageBitmap(file);
      const scale = Math.min(1, 900 / bitmap.width);
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(bitmap.width * scale);
      canvas.height = Math.round(bitmap.height * scale);
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const traced = traceImageToStrokes(
        { width: canvas.width, height: canvas.height, data: pixels.data },
      );
      if (!traced.length) {
        setError('No drawing lines found in that image — dark pen/pencil on light paper works best.');
        return;
      }
      // Fit traced strokes into the 1280x720 stage.
      const fit = Math.min(1180 / canvas.width, 640 / canvas.height);
      const ox = (1280 - canvas.width * fit) / 2;
      const oy = (720 - canvas.height * fit) / 2;
      const fitted: SampleStroke[] = traced.map((stroke) => ({
        points: stroke.points.map((p) => ({ x: ox + p.x * fit, y: oy + p.y * fit })),
      }));
      const style = extractImperfectionStyle(fitted);
      if (style) save(`animatusHandStyle:${ownerId}`, style);
      const copyFrame = makeFrame({
        background: '#fdfbf5',
        shapes: fitted.map((stroke) => makeShape({
          kind: 'stroke', brush: 'pencil', stroke: '#2b2b2b', fill: '#2b2b2b',
          strokeWidth: 5, layer: 'character',
          points: stroke.points.map((p) => [p.x, p.y] as [number, number]),
        })),
      });
      startHandDrawing(
        planHandDrawing(copyFrame, measuredHandOpts()), null, '#fdfbf5',
      );
      onNotice(
        `Copying your sample drawing stroke-for-stroke (${fitted.length} traced strokes) ` +
          'with your imperfection signature — then the same hand invents new scenes.',
      );
    } catch (err) {
      setError(`Sample drawing import failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  function handDrawStarryNight() {
    if (handDrawing) { stopHandDrawing(); return; }
    const { project: starry, plan } = starryNightHandPlan(measuredHandOpts());
    startHandDrawing(plan, { ...starry, ownerId }, starry.frames[0].background);
  }

  // AI animates itself: cursor visibly moves tool-to-canvas, paints each
  // frame's shapes in order, frame by frame, at chosen speed.
  async function aiAnimatesItself() {
    if (selfAnimating) { selfAnimCancelRef.current = true; return; }
    setSelfAnimating(true);
    setPlaying(false);
    selfAnimCancelRef.current = false;
    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms / speedRef.current));
    try {
      const frames = projectRef.current.frames;
      for (let i = 0; i < frames.length; i++) {
        if (selfAnimCancelRef.current) break;
        setFrameIndex(i);
        const path = cursorPathForFrame(frames[i]);
        if (!path.length) {
          setCursor({ x: 640, y: 360, label: `frame ${i + 1}` });
          await sleep(320);
          continue;
        }
        for (const point of path) {
          if (selfAnimCancelRef.current) break;
          setCursor({ ...point, label: `frame ${i + 1}: ${point.label}` });
          await sleep(point.label === 'painting stroke' ? 70 : 260);
        }
        await sleep(Math.min(600, frames[i].durationMs));
      }
      if (!selfAnimCancelRef.current) {
        onNotice('AI animated itself frame by frame — cursor painted every frame in the workstation.');
        setPlaying(true);
      }
    } finally {
      setCursor(null);
      setSelfAnimating(false);
    }
  }

  function smoothChoppiness() {
    const before = project.frames.length;
    const next = tweenProject(project, inbetweens, easing, squash);
    if (next.frames.length === before) {
      setError('Nothing to tween — need at least 2 keyframes and in-betweens above 0.');
      return;
    }
    mutate(next);
    setFrameIndex(0);
    onNotice(
      `Tweened ${before} keyframes into ${next.frames.length} frames (${easing}` +
        `${squash ? ', squash & stretch' : ''}) — choppiness smoothed. ` +
        'Run “AI animates itself” to watch the cursor paint it.',
    );
  }

  const totalSeconds = useMemo(
    () => (totalDurationMs(project) / 1000).toFixed(1),
    [project],
  );

  return (
    <div className="panel-scroll">
      <section className="panel animatus-panel">
        <div className="panel-head">
          <div>
            <h2>Animatus 2.1</h2>
            <p className="muted">
              Grolo's animator sibling: animation in HTML/TSX/CSS + canvas, rendered
              instantly in your browser at 2560×1440 supersampled detail. <strong>Animatus = code/canvas, instant.</strong>{' '}
              Grolo = AI video on Kaggle, slow and photoreal. Paint by hand, cut frames
              in the workstation, or describe it and the AI animates a scene spec.
            </p>
          </div>
          <span className="badge badge-ok">instant · no GPU queue</span>
        </div>

        <div className="field-row">
          <label className="field grow">
            <span>Title</span>
            <input
              value={project.title}
              onChange={(e) => mutate({ ...project, title: e.target.value }, false)}
            />
          </label>
          <span className="muted small">
            {totalSeconds}s loop · renders 2560×1440 · exports 1920×1080 HD
          </span>
        </div>

        <div className="animatus-ai field-row">
          <label className="field grow">
            <span>Describe animation (AI animator)</span>
            <input
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="A cat chases a red ball across a sunny park…"
              onKeyDown={(e) => e.key === 'Enter' && void aiCreate()}
            />
          </label>
          <button className="primary-button" disabled={aiBusy || !prompt.trim()} onClick={() => void aiCreate()}>
            {aiBusy ? 'Animating…' : 'Animate it'}
          </button>
        </div>
        <div className="animatus-tool-grid" aria-label="Animatus Motion Model styles">
          <span className="muted small">{ANIMATUS_MOTION_MODEL} (dedicated, no text LLM):</span>
          {ANIMATUS_MOTION_STYLES.map((style) => (
            <button
              key={style.id}
              className="ghost-button"
              onClick={() => {
                const motion = style.make(ownerId);
                mutate(motion);
                setFrameIndex(0);
                setPlaying(true);
                onNotice(`${ANIMATUS_MOTION_MODEL}: “${motion.title}” playing (${motion.frames.length} frames).`);
              }}
            >
              ▶ {style.label}
            </button>
          ))}
          <button className="primary-button" onClick={handDrawStarryNight}>
            {handDrawing ? 'Stop hand' : '✋ Hand draws Starry Night'}
          </button>
          <button className="ghost-button" onClick={() => void startHandTracking()}>
            {tracking ? 'Stop measuring' : '📷 Measure my hand (free video tracking)'}
          </button>
          <label className="ghost-button animatus-import-video">
            🎥 Import Osmo Pocket 3 video
            <input
              type="file" accept="video/*" hidden disabled={tracking}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) void startHandTracking(file);
              }}
            />
          </label>
          <button className="ghost-button" onClick={trainHandOnSamples}>
            🎨 Train hand on my sample strokes
          </button>
          <label className="ghost-button animatus-import-video">
            ✏️ Copy my sample drawing
            <input
              type="file" accept="image/*" hidden
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) void copySampleDrawing(file);
              }}
            />
          </label>
          <span className="muted small">
            {ANIMATUS_HAND_MODEL}: visible pen, pressure, speed, tremor — then it animates.
            Copy-then-invent: train imperfection on your samples, hand copies them, then invents in your style.
            Osmo Pocket 3 on tripod — ActiveTrack keeps your hand in frame for wide drawing, locked gimbal for pure tremor drills, 60fps — or any camera: measures your real micro-vibrations on-device; no EMG hardware.
          </span>
          {tracking && (
            <video ref={videoRef} className="animatus-track-video" muted playsInline
              aria-label="Hand tracking camera preview" />
          )}
        </div>
        {error && <p className="error-note" role="alert">{error}</p>}

        <div className="animatus-stage-wrap">
          <canvas
            ref={canvasRef}
            className="animatus-stage"
            width={ANIMATUS_STAGE.width * ANIMATUS_RENDER_SCALE}
            height={ANIMATUS_STAGE.height * ANIMATUS_RENDER_SCALE}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={() => void onPointerUp()}
            aria-label="Animatus stage — tap and drag to paint"
          />
          {cursor && (
            <div
              className="animatus-cursor"
              style={{
                left: `${(cursor.x / ANIMATUS_STAGE.width) * 100}%`,
                top: `${(cursor.y / ANIMATUS_STAGE.height) * 100}%`,
              }}
              aria-live="polite"
            >
              <span className="animatus-cursor-arrow">➤</span>
              <span className="animatus-cursor-label">AI · {cursor.label}</span>
            </div>
          )}
          <div ref={penRef} className="animatus-pen" style={{ display: 'none' }} aria-live="polite">
            <svg width="56" height="56" viewBox="0 0 56 56" aria-hidden="true">
              <path d="M8 50 L14 34 L40 6 Q46 0 50 4 Q54 8 48 14 L22 42 Z"
                fill="#f2c94c" stroke="#8a6642" strokeWidth="2" />
              <path d="M8 50 L14 34 L22 42 Z" fill="#1f2321" />
              <path d="M36 12 L44 20" stroke="#8a6642" strokeWidth="3" />
              <circle cx="8" cy="50" r="2.4" fill="#16265c" />
            </svg>
            <span ref={penLabelRef} className="animatus-pen-label">hand</span>
          </div>
        </div>

        <div className="animatus-transport">
          <button className="primary-button" onClick={() => setPlaying((p) => !p)}>
            {playing ? 'Pause' : 'Play'}
          </button>
          <label className="field animatus-duration">
            <span>Duration (seconds)</span>
            <input
              type="number" min={0.5} max={60} step={0.5} value={totalSeconds}
              onChange={(e) => {
                const targetSeconds = Math.max(0.5, Math.min(60, Number(e.target.value) || 0.5));
                const currentMs = Math.max(1, totalDurationMs(project));
                const scale = (targetSeconds * 1000) / currentMs;
                mutate({
                  ...project,
                  frames: project.frames.map((f) => ({
                    ...f,
                    durationMs: Math.max(40, Math.min(10000, Math.round(f.durationMs * scale))),
                  })),
                }, false);
              }}
            />
          </label>
          <button
            className="ghost-button"
            aria-expanded={editingCenterOpen}
            onClick={() => setEditingCenterOpen((open) => !open)}
          >
            {editingCenterOpen ? 'Hide editing center' : 'Editing center'}
          </button>
          {editingCenterOpen && (
            <>
              <button className="ghost-button" onClick={() => setFrameIndex((i) => Math.max(0, i - 1))}>← Frame</button>
              <span className="muted small">Frame {frameIndex + 1} / {project.frames.length}</span>
              <button className="ghost-button" onClick={() => setFrameIndex((i) => Math.min(project.frames.length - 1, i + 1))}>Frame →</button>
              <label className="check-field animatus-check">
                <input type="checkbox" checked={onion} onChange={(e) => setOnion(e.target.checked)} />
                Onion skin
              </label>
              <button className="ghost-button" disabled={!undoRef.current.length} onClick={undo}>Undo</button>
              <button className="ghost-button" disabled={!redoRef.current.length} onClick={redo}>Redo</button>
            </>
          )}
        </div>

        {editingCenterOpen && (
        <>
        <div className="animatus-effects">
          <div>
            <h3>AI animates itself</h3>
            <p className="muted small">
              When HTML/CSS/JS motion looks flat and choppy, Animatus animates
              itself with a visible cursor, frame by frame, in this workstation —
              painting each frame, with blur, speed, easing and tweening.
            </p>
            <div className="animatus-tool-grid">
              <button className="primary-button" onClick={() => void aiAnimatesItself()}>
                {selfAnimating ? 'Stop cursor' : '▶ AI animates itself'}
              </button>
              <button className="ghost-button" onClick={smoothChoppiness}>
                Tween keyframes (fix choppy)
              </button>
              <button
                className="ghost-button"
                onClick={() => handDrawing
                  ? stopHandDrawing()
                  : startHandDrawing(
                      planHandDrawing(frame, measuredHandOpts()), null, frame.background)}
              >
                {handDrawing ? 'Stop hand' : '✋ Digital hand draws this frame'}
              </button>
            </div>
          </div>
          <label className="field">
            <span>FPS</span>
            <input
              type="number" min={1} max={60} value={project.fps}
              onChange={(e) => {
                const fps = Math.max(1, Math.min(60, Number(e.target.value) || 12));
                mutate({
                  ...project, fps,
                  frames: project.frames.map((f) => ({ ...f, durationMs: Math.round(1000 / fps) })),
                }, false);
              }}
            />
          </label>
          <label className="field">
            <span>Lo-fi imperfection: {imperfection.toFixed(2)}× (tremor, overshoot, corrections, line boil)</span>
            <input type="range" min={0} max={2} step={0.25} value={imperfection}
              onChange={(e) => setImperfection(Number(e.target.value))} />
          </label>
          <label className="field">
            <span>Speed: {speed}× (hand + cursor + playback)</span>
            <input type="range" min={0.25} max={3} step={0.25} value={speed}
              onChange={(e) => setSpeed(Number(e.target.value))} />
          </label>
          <label className="field">
            <span>Easing</span>
            <select value={easing} onChange={(e) => setEasing(e.target.value as AnimEasing)}>
              {(['linear', 'ease-in', 'ease-out', 'ease-in-out', 'bounce'] as AnimEasing[]).map((e) => (
                <option key={e} value={e}>{e}</option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>In-betweens per keyframe: {inbetweens}</span>
            <input type="range" min={0} max={8} step={1} value={inbetweens}
              onChange={(e) => setInbetweens(Number(e.target.value))} />
          </label>
          <label className="check-field animatus-check">
            <input type="checkbox" checked={squash} onChange={(e) => setSquash(e.target.checked)} />
            Squash &amp; stretch
          </label>
          <label className="field">
            <span>Motion blur: {Math.round(frame.blur)}px</span>
            <input type="range" min={0} max={40} step={1} value={frame.blur}
              onChange={(e) => updateFrame(frameIndex, { blur: Number(e.target.value) }, false)} />
          </label>
          <label className="field">
            <span>Glow: {Math.round(frame.glow)}px</span>
            <input type="range" min={0} max={80} step={1} value={frame.glow}
              onChange={(e) => updateFrame(frameIndex, { glow: Number(e.target.value) }, false)} />
          </label>
          <label className="field">
            <span>Shadow: {Math.round(frame.shadow)}px</span>
            <input type="range" min={0} max={80} step={1} value={frame.shadow}
              onChange={(e) => updateFrame(frameIndex, { shadow: Number(e.target.value) }, false)} />
          </label>
          <label className="field">
            <span>Saturation: {Math.round(frame.saturation)}%</span>
            <input type="range" min={0} max={300} step={5} value={frame.saturation}
              onChange={(e) => updateFrame(frameIndex, { saturation: Number(e.target.value) }, false)} />
          </label>
          <label className="field">
            <span>Contrast: {Math.round(frame.contrast)}%</span>
            <input type="range" min={0} max={300} step={5} value={frame.contrast}
              onChange={(e) => updateFrame(frameIndex, { contrast: Number(e.target.value) }, false)} />
          </label>
          <label className="field">
            <span>Hue shift: {Math.round(frame.hue)}°</span>
            <input type="range" min={-180} max={180} step={5} value={frame.hue}
              onChange={(e) => updateFrame(frameIndex, { hue: Number(e.target.value) }, false)} />
          </label>
        </div>

        <div className="animatus-columns">
          <div className="animatus-tools">
            <h3>Paint studio — brushes, layers, blend</h3>
            <div className="animatus-tool-grid">
              {(['brush', 'eraser', 'line', 'rect', 'ellipse', 'star', 'heart', 'fill', 'text'] as Tool[]).map((t) => (
                <button
                  key={t}
                  className={`ghost-button ${tool === t ? 'animatus-active' : ''}`}
                  onClick={() => setTool(t)}
                >
                  {t}
                </button>
              ))}
            </div>
            <span className="muted small">Brush (AI paints with these too)</span>
            <div className="animatus-tool-grid">
              {ANIMATUS_BRUSHES.map((b) => (
                <button
                  key={b}
                  className={`ghost-button ${brush === b ? 'animatus-active' : ''}`}
                  onClick={() => { setBrush(b); setTool('brush'); }}
                >
                  {b}
                </button>
              ))}
            </div>
            <label className="field">
              <span>Color</span>
              <span className="animatus-palette">
                {PALETTE.map((c) => (
                  <button
                    key={c}
                    aria-label={`Color ${c}`}
                    className={`animatus-swatch ${color === c ? 'animatus-active' : ''}`}
                    style={{ background: c }}
                    onClick={() => setColor(c)}
                  />
                ))}
                <input type="color" value={color} onChange={(e) => setColor(e.target.value)} aria-label="Custom color" />
              </span>
            </label>
            <label className="field">
              <span>Brush size: {brushSize}</span>
              <input type="range" min={1} max={80} value={brushSize}
                onChange={(e) => setBrushSize(Number(e.target.value))} />
            </label>
            <label className="field">
              <span>Opacity: {Math.round(shapeOpacity * 100)}%</span>
              <input type="range" min={5} max={100} value={Math.round(shapeOpacity * 100)}
                onChange={(e) => setShapeOpacity(Number(e.target.value) / 100)} />
            </label>
            <label className="field">
              <span>Blend mode</span>
              <select value={blend} onChange={(e) => setBlend(e.target.value as AnimBlend)}>
                {ANIMATUS_BLENDS.map((b) => <option key={b} value={b}>{b}</option>)}
              </select>
            </label>
            <div className="animatus-layers">
              <span className="muted small">Painting layers (tap = paint on it, eye = show/hide)</span>
              {ANIMATUS_LAYERS.map((layer) => {
                const count = frame.shapes.filter((sh) => (sh.layer ?? 'midground') === layer).length;
                const hidden = (frame.hiddenLayers ?? []).includes(layer);
                return (
                  <span key={layer} className="animatus-layer-row">
                    <button
                      className={`ghost-button ${activeLayer === layer ? 'animatus-active' : ''}`}
                      onClick={() => setActiveLayer(layer)}
                    >
                      {layer} · {count}
                    </button>
                    <button
                      className="ghost-button"
                      aria-label={`${hidden ? 'Show' : 'Hide'} ${layer} layer`}
                      onClick={() => updateFrame(frameIndex, {
                        hiddenLayers: hidden
                          ? (frame.hiddenLayers ?? []).filter((l) => l !== layer)
                          : [...(frame.hiddenLayers ?? []), layer],
                      }, false)}
                    >
                      {hidden ? 'show' : 'hide'}
                    </button>
                  </span>
                );
              })}
            </div>
            {tool === 'text' && (
              <label className="field">
                <span>Text (tap stage to place)</span>
                <input value={textValue} onChange={(e) => setTextValue(e.target.value)} />
              </label>
            )}
            <label className="field">
              <span>Frame background</span>
              <input
                type="color"
                value={/^#[0-9a-fA-F]{6}$/.test(frame.background) ? frame.background : '#ffffff'}
                onChange={(e) => updateFrame(frameIndex, { background: e.target.value }, false)}
              />
            </label>
            <div className="animatus-layers">
              <span className="muted small">Layers</span>
              {([
                ['showBackground', 'Background'],
                ['showPaint', 'Paint'],
                ['showShapes', 'Shapes / AI'],
              ] as const).map(([key, label]) => (
                <label key={key} className="check-field animatus-check">
                  <input
                    type="checkbox"
                    checked={frame[key]}
                    onChange={(e) => updateFrame(frameIndex, { [key]: e.target.checked }, false)}
                  />
                  {label}
                </label>
              ))}
            </div>
            <button
              className="ghost-button danger"
              onClick={() => updateFrame(frameIndex, { image: null, shapes: [] })}
            >
              Clear frame
            </button>
          </div>

          <div className="animatus-edit">
            <h3>Editing workstation</h3>
            <div className="animatus-tool-grid">
              <button className="ghost-button" onClick={() => {
                const frames = [...project.frames];
                frames.splice(frameIndex + 1, 0, makeFrame({ background: frame.background, durationMs: frame.durationMs }));
                mutate({ ...project, frames });
                setFrameIndex(frameIndex + 1);
              }}>Add frame</button>
              <button className="ghost-button" onClick={() => {
                const frames = [...project.frames];
                frames.splice(frameIndex + 1, 0, cloneFrame(frame));
                mutate({ ...project, frames });
                setFrameIndex(frameIndex + 1);
              }}>Duplicate</button>
              <button className="ghost-button danger" disabled={project.frames.length <= 1} onClick={() => {
                mutate({ ...project, frames: deleteFrame(project.frames, frameIndex) });
                setFrameIndex(Math.max(0, frameIndex - 1));
              }}>Delete</button>
              <button className="ghost-button" onClick={() => {
                mutate({ ...project, frames: moveFrame(project.frames, frameIndex, frameIndex - 1) });
                setFrameIndex(Math.max(0, frameIndex - 1));
              }}>Move ←</button>
              <button className="ghost-button" onClick={() => {
                mutate({ ...project, frames: moveFrame(project.frames, frameIndex, frameIndex + 1) });
                setFrameIndex(Math.min(project.frames.length - 1, frameIndex + 1));
              }}>Move →</button>
              <button className="ghost-button" onClick={() => setClipboard(cloneFrame(frame))}>Copy frame</button>
              <button className="ghost-button" disabled={!clipboard} onClick={() => {
                if (!clipboard) return;
                const frames = [...project.frames];
                frames.splice(frameIndex + 1, 0, cloneFrame(clipboard));
                mutate({ ...project, frames });
                setFrameIndex(frameIndex + 1);
              }}>Paste frame</button>
              <button className="ghost-button" onClick={() => void flipFrame()}>Flip horizontal</button>
              <button className="ghost-button" onClick={() => void rotateFrame()}>Rotate 90°</button>
            </div>
            <label className="field">
              <span>Frame duration (ms)</span>
              <input
                type="number" min={40} max={10000} step={20} value={frame.durationMs}
                onChange={(e) => updateFrame(
                  frameIndex,
                  { durationMs: Math.max(40, Math.min(10000, Number(e.target.value) || 500)) },
                  false,
                )}
              />
            </label>
            <h3>Export & save</h3>
            <div className="animatus-tool-grid">
              <button className="ghost-button" onClick={() => exportHtml(true)}>HTML → Files</button>
              <button className="ghost-button" onClick={() => exportHtml(false)}>Download HTML</button>
              <button className="ghost-button" disabled={Boolean(exportBusy)} onClick={() => void exportVideo('mp4')}>Download MP4</button>
              <button className="ghost-button" disabled={Boolean(exportBusy)} onClick={() => void exportWebp()}>Download WebP</button>
              <button className="ghost-button" disabled={Boolean(exportBusy)} onClick={() => void exportVideo('webm')}>Download WebM</button>
              <button className="ghost-button" onClick={() => void exportSprite()}>PNG sprite sheet</button>
              <button className="primary-button" onClick={() => {
                onSaveFile(`Animatus — ${project.title}`, 'animation', JSON.stringify(project));
                onNotice('Animatus project saved to Files (owner-scoped; syncs with Supabase when signed in).');
              }}>Save project</button>
              <button className="ghost-button" onClick={() => {
                mutate(makeProject({ ownerId }));
                setFrameIndex(0);
              }}>New blank</button>
            </div>
            <p className="muted small">
              Working project autosaves on this device for your owner profile.
              Saved projects and HTML exports land in Files. MP4/WebM record in
              real time via MediaRecorder (MP4 only in browsers that support
              recording it — otherwise you get an exact error, use WebM);
              WebP is an animated image that loops forever. HTML plays anywhere.
              {exportBusy ? ` ${exportBusy}` : ''}
            </p>
          </div>
        </div>

        <div className="animatus-strip" aria-label="Timeline frames">
          {project.frames.map((f, i) => (
            <FrameThumb
              key={f.id}
              project={project}
              frame={f}
              index={i}
              active={i === frameIndex}
              onSelect={() => { setPlaying(false); setFrameIndex(i); }}
            />
          ))}
        </div>
        </>
        )}
      </section>
    </div>
  );
}

function FrameThumb({
  project, frame, index, active, onSelect,
}: {
  project: AnimProject;
  frame: AnimFrame;
  index: number;
  active: boolean;
  onSelect: () => void;
}) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const canvas = ref.current;
      const ctx = canvas?.getContext('2d');
      if (!canvas || !ctx) return;
      const img = await decodeImage(frame.image);
      if (cancelled) return;
      ctx.save();
      ctx.scale(canvas.width / project.width, canvas.height / project.height);
      drawFrame(ctx, project, frame, img);
      ctx.restore();
    })();
    return () => { cancelled = true; };
  }, [project, frame]);
  return (
    <button
      className={`animatus-thumb ${active ? 'animatus-active' : ''}`}
      onClick={onSelect}
      aria-label={`Frame ${index + 1}, ${frame.durationMs} milliseconds`}
    >
      <canvas ref={ref} width={320} height={180} style={{ width: 160, height: 90 }} />
      <span>{index + 1} · {frame.durationMs}ms</span>
    </button>
  );
}
