// Shared procedural character animation curves.
//
// These helpers are intentionally pure so the runtime adapter (`.glb` rigs)
// and the procedural `WizardModel` can drive the same locomotion, attack and
// broom-flight interpretation without duplicating tuning numbers.

export const CAST_DURATION = 0.26; // seconds, snappier than the old 0.35-0.38s
const CAST_ANTICIPATION = 0.18;   // wind-up share of the clip
const CAST_IMPACT = 0.62;         // extension share of the clip

/**
 * Feminine walk/run gait.
 *
 * Compared to a masculine default it narrows the stride, shortens the arm
 * swing, adds lateral hip sway and torso counter-shift, and lifts the knees
 * a little instead of driving with a wide pedal.
 *
 * @param {number} p     animation phase (already advanced by dt * strideRate)
 * @param {number} s     0..1 speed/sprint amount
 */
export function walkGait(p, s) {
  const sp = Math.max(0, Math.min(1, s));
  const swing = Math.sin(p) * (0.16 + sp * 0.46);
  const liftPhase = Math.sin(p + 0.25);
  const armSwing = swing * 0.52; // arms stay closer to the body

  return {
    swing,
    armSwing,
    liftPhase,
    // Two bounces per cycle, like real weight transfer.
    bounce: Math.abs(Math.cos(p)) * (0.03 + sp * 0.028),
    hipSway: Math.sin(p + 0.45) * (0.035 + sp * 0.075),
    hipYaw: Math.cos(p) * (0.025 + sp * 0.045),
    hipPitch: sp * 0.05,
    torsoPitch: 0.035 + sp * 0.045,
    torsoTilt: -Math.sin(p + 0.35) * (0.025 + sp * 0.06),
    armL: -armSwing - 0.05,
    armR: armSwing - 0.05,
    // Narrower, softer leg swing; hips do the side-to-side work instead.
    legL: -swing - 0.05,
    legR: swing - 0.05,
    elbowL: -0.26 - sp * 0.16 + Math.max(0, liftPhase) * 0.08,
    elbowR: -0.26 - sp * 0.16 + Math.max(0, -liftPhase) * 0.08,
    kneeL: Math.max(0, -Math.sin(p + 0.12)) * (0.5 + sp * 0.5) + 0.04,
    kneeR: Math.max(0, Math.sin(p + 0.12)) * (0.5 + sp * 0.5) + 0.04,
    // Feet turn slightly inward, a common feminine read.
    footL: -0.06 - sp * 0.04,
    footR: 0.06 + sp * 0.04,
  };
}

/**
 * Reactive attack/cast curve.
 *
 * 0..CAST_ANTICIPATION pulls back, then the extension snaps out and slightly
 * overshoots before settling. Returns an additive amount where positive is
 * "wand forward".
 *
 * @param {number} t normalized 0..1 attack time
 */
export function castCurve(t) {
  if (t <= 0) return { windup: 0, thrust: 0, out: 0 };
  if (t >= 1) return { windup: 0, thrust: 0, out: 0 };

  if (t < CAST_ANTICIPATION) {
    // Short, readable recoil just before the release.
    const u = t / CAST_ANTICIPATION;
    return { windup: Math.sin(u * Math.PI) * 0.32, thrust: -0.12, out: 0 };
  }

  if (t < CAST_IMPACT) {
    const u = (t - CAST_ANTICIPATION) / (CAST_IMPACT - CAST_ANTICIPATION);
    const ease = u * u * (3 - 2 * u);
    const snap = Math.sin(u * Math.PI * 0.5);
    return {
      windup: 0,
      thrust: Math.max(snap, ease * 0.85) + (1 - u) * 0.12,
      out: 1 - u * 0.35,
    };
  }

  const u = (t - CAST_IMPACT) / (1 - CAST_IMPACT);
  const settle = 1 - u * 0.55;
  return { windup: 0, thrust: settle, out: 1 - u * 0.2 };
}

/**
 * Broom flight interpretation.
 *
 * `airV` uses the same units as the player controller velocity (positive when
 * climbing) so the pose can pitch between climbs and dives.
 */
export function broomFlight(phase, speed01 = 0, airV = 0) {
  const s = Math.max(0, Math.min(1, speed01));
  const up = Math.max(-1, Math.min(1, airV / 8));
  const lean = 0.16 + s * 0.3;

  return {
    s,
    up,
    lean,
    // Seated astride: drop low, hips close to the shaft.
    hipY: -0.15 - s * 0.03,
    hipPitch: lean - up * 0.05,
    // Knees fold back under the rider, thighs open across the broom.
    thighL: -0.85 - s * 0.12,
    thighR: -0.8 - s * 0.12,
    kneeL: 1.42 + up * 0.1,
    kneeR: 1.32 - up * 0.1,
    thighOutL: -0.3,
    thighOutR: 0.3,
    // Hands forward on the handle, elbows softly bent.
    armL: -1.05 - s * 0.12 - up * 0.06,
    armR: -1.02 - s * 0.12 - up * 0.06,
    elbowL: -0.32 + up * 0.05,
    elbowR: -0.28 + up * 0.05,
    armOutL: -0.16,
    armOutR: 0.16,
    neckPitch: -0.22 - lean * 0.42,
    // Subtle life in flight; not a constant static pose.
    hover: Math.sin(phase * 0.7) * 0.02,
    broomPitch: -lean * 0.32 - up * 0.12,
    broomLift: -0.02 + up * 0.03,
  };
}