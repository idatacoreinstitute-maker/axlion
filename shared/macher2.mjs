// Grolo Macher 2.0 planner — pure, free, runs nothing, burns nothing.
//
// Measured 2026-12-20 (watched benchmark, 17f segment, seed 42,
// sunny-park guy+cat): 192x112 grain 2 steps (15.6s) -> warm-start
// latent inject at schedule sigma 0.75037 (skip 2 of [999,900,750,500])
// -> 2 refine steps at 832x480 (188.1s). Segment total 203.7s vs exact
// arm 371.0s = 1.821x. Grain->Macher2 PSNR 21.42dB vs grain->exact
// 10.57dB: composition inheritance is real (drift fixed). SSIM-vs-exact
// FAILS by design — composition intentionally differs, so the adoption
// ruler is Afraz eyeballing actual MOTION (video), never a still/montage
// and never SSIM against a differently-composed exact arm.
//
// Honest limits:
// - 17f measured; 81f scaling is an EXTRAPOLATION until the approved
//   81-frame confirm burn measures it. Estimates below are ranges
//   labelled as such, never quoted as measured.
// - Macher 2.0 is NOT wired into the submit path yet. validateGroloRequest
//   refuses strategy:"macher2" so nobody burns quota on the wrong route
//   while believing it is Macher 2.0.
// - Grain approval gate stays: grain first, stop, Afraz approves the
//   actual grain VIDEO, only then refine burns.
// - Every stage finite-checks (NaN guard): a non-finite latent/pred
//   aborts BEFORE the next burn, never runs poisoned to a cap.

export const MACHER2_MEASURED = Object.freeze({
  date: '2026-12-20',
  frames: 17,
  fps: 16,
  grain: Object.freeze({ width: 192, height: 112, steps: 2, seconds: 15.6 }),
  injectSigma: 0.75037,
  skipSteps: 2,
  scheduleTimesteps: Object.freeze([999, 900, 750, 500]),
  refine: Object.freeze({ width: 832, height: 480, steps: 2, seconds: 188.1 }),
  segmentSeconds: 203.7,
  exactSegmentSeconds: 371.0,
  speedup: 1.821,
  ratio: 0.549, // 203.7 / 371.0
  grainToMacher2PsnrDb: 21.42,
  grainToExactPsnrDb: 10.57,
  ssimVsExactGate: 'FAIL by design (composition inherits grain); eyeball motion instead',
  quotaAfterHours: 15.12,
  quotaRefresh: '2026-12-26',
});

export const MACHER2_SEGMENT_FRAMES = 81; // ~5.06s at 16fps
export const MACHER2_FPS = 16;
// Session overhead measured in the benchmark notebook (pip + model load
// + prompt encode). Counted in any honest burn statement.
export const MACHER2_SESSION_OVERHEAD_SECONDS = 29.9 + 251.8 + 8.9; // 290.6

const FINITE_CHECKS = Object.freeze([
  'grain latent finite',
  'upscaled grain latent finite',
  'warm-start latent finite',
  'each refine step prediction finite',
  'each refine step latent finite',
  'decoded frames finite',
]);

function segmentsFor(durationSeconds) {
  return Math.max(1, Math.ceil((durationSeconds * MACHER2_FPS) / MACHER2_SEGMENT_FRAMES));
}

/**
 * Estimate one Macher 2.0 job. Pure arithmetic on measured constants.
 * `exactSegmentSeconds` defaults to the measured 17f exact arm scaled
 * linearly by frames — an extrapolation, returned as a range with the
 * basis stated, because attention cost may grow faster than linear.
 */
export function estimateMacher2({ durationSeconds = 10, exactSegmentSeconds } = {}) {
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0 || durationSeconds > 20) {
    return { error: 'Grolo clips are limited to 20 seconds for now.' };
  }
  const segments = segmentsFor(durationSeconds);
  const framesPerSegment = Math.min(
    MACHER2_SEGMENT_FRAMES,
    Math.ceil((durationSeconds * MACHER2_FPS) / segments),
  );
  const frameScale = framesPerSegment / MACHER2_MEASURED.frames;
  // Anchor: live route runs ~35 min per 81f exact segment (Grolo panel);
  // pure linear frame scaling from 17f (29.1 min) underestimates it, so
  // take the larger of the two — never quote the rosier number.
  const exactSeg = exactSegmentSeconds ?? Math.max(
    MACHER2_MEASURED.exactSegmentSeconds * frameScale,
    2100 * (framesPerSegment / MACHER2_SEGMENT_FRAMES),
  );
  // Two T4s: segments run in parallel waves of 2.
  const waves = Math.ceil(segments / 2);
  const macher2Seg = exactSeg * MACHER2_MEASURED.ratio;
  const wallSeconds = MACHER2_SESSION_OVERHEAD_SECONDS + waves * macher2Seg;
  const exactWallSeconds = MACHER2_SESSION_OVERHEAD_SECONDS + waves * exactSeg;
  return {
    durationSeconds,
    segments,
    framesPerSegment,
    waves,
    estimateBasis:
      framesPerSegment === MACHER2_MEASURED.frames
        ? 'measured 17f segment'
        : `EXTRAPOLATION: measured 17f ratio ${MACHER2_MEASURED.ratio} applied to a ${framesPerSegment}f segment; 81f confirm burn pending`,
    macher2WallMinutes: Math.round((wallSeconds / 60) * 10) / 10,
    exactWallMinutes: Math.round((exactWallSeconds / 60) * 10) / 10,
    // Quota burn = session wall-clock (both GPUs reserved for the session).
    quotaBurnHours: Math.round((wallSeconds / 3600) * 1000) / 1000,
    speedupVsExact: MACHER2_MEASURED.speedup,
    target15sMinutes: 50,
    note: 'Estimate only — state the exact burn from live quota before any real run, watched, NaN guard armed.',
  };
}

/**
 * Full Macher 2.0 plan with approval + quota gates. Refuses (error) when
 * the stated quota cannot cover the estimate plus a reserve, so a burn
 * never starts that quota cannot finish.
 */
export function planMacher2({ durationSeconds = 10, quotaHoursLeft, reserveHours = 0.5 } = {}) {
  const est = estimateMacher2({ durationSeconds });
  if (est.error) return est;
  if (quotaHoursLeft !== undefined) {
    if (!Number.isFinite(quotaHoursLeft) || quotaHoursLeft < 0) {
      return { error: 'quotaHoursLeft must be a non-negative number (read it live, never guess).' };
    }
    if (quotaHoursLeft < est.quotaBurnHours + reserveHours) {
      return {
        error:
          `Quota guard: estimated burn ${est.quotaBurnHours}h + ${reserveHours}h reserve ` +
          `exceeds ${quotaHoursLeft}h left. Hold the burn; quota refreshes ${MACHER2_MEASURED.quotaRefresh}.`,
        estimate: est,
      };
    }
  }
  return {
    strategy: 'macher2',
    label: 'Grolo Macher 2.0 — grain, your approval, warm-start refine',
    wiredToSubmit: false,
    stages: [
      {
        stage: 'grain',
        label: '192x112 grain, 2 steps — smallest readable size, NOT final quality',
        width: 192, height: 112, steps: 2, approvalRequired: true,
        note: 'Stop after grain. Afraz approves the actual grain VIDEO (motion), not a still.',
      },
      { stage: 'approval', label: 'Your approval — refine does not start without it' },
      {
        stage: 'refine',
        label: 'Warm-start inject (sigma 0.75037, skip 2) + 2 refine steps at 832x480',
        width: 832, height: 480, steps: 2, injectSigma: MACHER2_MEASURED.injectSigma,
        note: 'Composition inherits the approved grain (measured PSNR 21.42dB grain->final).',
      },
      {
        stage: 'ab',
        label: 'Judge the finished VIDEO motion; SSIM-vs-exact is the wrong ruler here',
      },
    ],
    estimate: est,
    finiteChecks: [...FINITE_CHECKS],
    honestLimits: [
      '17f measured (203.7s vs 371.0s exact, 1.821x); longer segments are extrapolation until the 81f confirm burn.',
      'Not wired into submit yet — planning/estimate only, no burn from this module.',
      'Quality adoption = Afraz eyeball on actual video motion, never a montage still.',
    ],
  };
}

/** The approved 81-frame confirm burn, stated before it starts. */
export function macher2Confirm81Plan({ quotaHoursLeft } = {}) {
  const plan = planMacher2({ durationSeconds: 81 / MACHER2_FPS, quotaHoursLeft });
  if (plan.error) return plan;
  return {
    ...plan,
    confirm: {
      frames: 81,
      arms: ['grain 192x112 2 steps', 'Macher 2.0 warm refine 832x480 2 steps', 'exact arm 832x480 4 steps'],
      order: 'grain -> warm -> exact, so a bad warm arm aborts before the exact burn',
      watched: true,
      finiteChecks: [...FINITE_CHECKS],
      // Confirm session runs BOTH arms sequentially in one session:
      // overhead + Macher 2.0 segment + exact segment.
      burnStatement:
        `Estimated session burn ~${Math.round(((MACHER2_SESSION_OVERHEAD_SECONDS +
          plan.estimate.macher2WallMinutes * 60 - MACHER2_SESSION_OVERHEAD_SECONDS +
          (plan.estimate.exactWallMinutes * 60 - MACHER2_SESSION_OVERHEAD_SECONDS)) / 3600) * 100) / 100}h of quota ` +
        `(both arms + ~${Math.round(MACHER2_SESSION_OVERHEAD_SECONDS)}s session overhead), ` +
        'extrapolated from the measured 17f benchmark — read live quota first and ' +
        'state the exact figure before starting.',
    },
  };
}
