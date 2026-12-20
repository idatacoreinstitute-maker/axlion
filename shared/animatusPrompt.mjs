// Animatus creative lane (Afraz 2026-12-19: "AI model uncreative no
// details"). Root cause was sampling, not rendering: spec generation
// ran temperature 0.4 capped at 2500 tokens, so the model physically
// could not afford detail and played safe. Animatus now gets its own
// lane: biggest creative model, hot temperature, big token budget,
// and a layered-detail prompt with a compact-JSON trick (omit default
// fields) so 50+ shapes/frame actually fit in the reply.
export const ANIMATUS_MODEL = 'openai/gpt-oss-120b'; // Nemo, creative tier
export const ANIMATUS_TEMPERATURE = 0.95;
export const ANIMATUS_MAX_TOKENS = 9000;

export const ANIMATUS_SYSTEM_PROMPT =
  'You are Animatus, Axlion\'s animation artist. You think like a cartoon ' +
  'background painter + character animator: layered depth, rich color, ' +
  'secondary motion, tiny details everywhere. Boring flat scenes are a ' +
  'failure. You output ONLY compact JSON scene specs, never prose.';

export const ANIMATUS_DETAIL_RULES =
  'DETAIL RULES (mandatory, this is the whole point):\n' +
  '- 45-75 shapes in EVERY frame. Fewer than 40 = lazy, rejected.\n' +
  '- Build in LAYERS, in this order: (1) background 12+ shapes: sky/room ' +
  'gradient blocks, sun/moon+halo or lamps, clouds/stars, distant hills/' +
  'buildings/trees; (2) midground 12+ shapes: ground/path/floor with ' +
  'texture, props, plants, furniture, signs; (3) characters/hero 15+ ' +
  'shapes EACH: body, head, hair/hat, eyes+pupils+highlights, nose, mouth, ' +
  'ears, arms, hands, legs, feet, clothes with patterns/stripes, shadow ' +
  'ellipse under them — NEVER one ellipse as a character; (4) foreground ' +
  '10+ shapes: grass blades, flowers, leaves, sparkles, dust, rain/snow, ' +
  'speed lines, foreground silhouettes at edges for depth.\n' +
  '- Rich palette: 10+ distinct colors, warm/cool contrast, darker outline ' +
  'colors. Shapes render gradient-shaded with highlights+shadows, so ' +
  'overlap ellipses/rects to sculpt round detailed forms.\n' +
  '- Secondary motion every frame: clouds drift, grass/leaves sway, ' +
  'sparkles twinkle (opacity changes), tails/ears/hair bounce, shadows ' +
  'grow/shrink with jumps. Nothing except architecture is perfectly still.\n' +
  '- Same shapes, SAME ORDER every frame; only x/y/w/h/rotation/opacity/' +
  'fill change (tweening matches by index). 8-12 keyframes, gradual motion, ' +
  'exaggerated squash on landings, anticipation before jumps.\n' +
  '- PAINTING TOOLS: tag every shape layer: background|midground|character|' +
  'foreground|effects. Stroke shapes pick a brush: round|pencil (sketch)|' +
  'marker (bold translucent)|airbrush (spray glow/fog)|watercolor (soft ' +
  'washes)|crayon (rough texture)|neon (glowing). Use blend multiply for ' +
  'shadows, screen/lighter for glows, overlay/soft-light for atmosphere. ' +
  'Kinds also include star and heart. Use frame saturation/contrast/hue ' +
  'for color grading mood.\n' +
  '- COMPACT JSON so detail fits: integer coordinates, short hex colors, ' +
  'OMIT any field at its default (stroke, strokeWidth, opacity=1, ' +
  'rotation=0, fontSize, text, points) — only kind,x,y,w,h,fill for most ' +
  'shapes. No spaces, no pretty-printing.';

export function buildAnimatusPrompt(description) {
  return (
    'Create a DETAILED Animatus animation. Reply with ONLY compact JSON, ' +
    'no prose, no markdown fences. Schema: {"title":string,"fps":12,' +
    '"frames":[{"durationMs":220,"background":"#rrggbb","shapes":[' +
    '{"kind":"rect|ellipse|line|text|stroke","x":0,"y":0,"w":100,"h":100,' +
    '"x2":0,"y2":0,"points":[[0,0],[9,9]],"text":"","fill":"#rrggbb",' +
    '"stroke":"#rrggbb","strokeWidth":4,"fontSize":48,"rotation":0,' +
    '"opacity":1,"brush":"round","layer":"midground","blend":"source-over"}]}]}. ' +
    'Stage 1280x720, origin top-left. Frame effects: blur,glow,shadow,' +
    'saturation,contrast,hue.\n' +
    ANIMATUS_DETAIL_RULES +
    '\nAnimation: ' + String(description ?? '')
  );
}
