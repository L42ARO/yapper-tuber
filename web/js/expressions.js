// Five labels from MediaPipe face blendshapes. Scores are 0 to 1.
// A label has to clear 0.35, and it has to beat the current label by a margin,
// so a resting face does not flicker.

const MIN_SCORE = 0.35;
const SWITCH_MARGIN = 0.08;
const HOLD_SCORE = 0.28;

function value(blend, name) {
  const score = blend?.[name];
  return typeof score === "number" ? score : 0;
}

function average(blend, names) {
  let sum = 0;
  for (const name of names) sum += value(blend, name);
  return sum / names.length;
}

// With the jaw dropped, the cheeks stretch and the model scores a smile even
// on a yawn. What tells them apart is where the mouth corners sit in the
// opening (mouthShape's lift: 0 at the lower lip, 1 at the upper). A laugh is
// a "D": the corners ride up near the upper lip. A yawn is an oval: the
// corners sit halfway or lower. So once the jaw opens, the smile counts only
// as far as the corners are lifted: not at all at LIFT_NONE, fully at
// LIFT_FULL. This is a ratio inside the mouth, so face shape and distance do
// not move it. Without a face mesh, a wide-open jaw alone fades the smile out.
// A stretched mouth (corners pulled straight out) also scores as a smile. Two
// checks, both measured on a recording: the model's own mouthStretch (rest and
// smiles 0.00-0.08, stretches 0.15-0.45), and how high the corners sit above
// the middle of the lips, as a share of the face height (rest about -1%,
// smiles +1% to +3%, stretches -1% to +0.7%). The smile keeps the smaller of
// the two shares.
const STRETCH_NONE = 0.12;
const STRETCH_ALL = 0.3;
const CORNER_NONE = 0.002;
const CORNER_FULL = 0.01;
const JAW_START = 0.2;
const JAW_FULL = 0.4;
const LIFT_NONE = 0.55;
const LIFT_FULL = 0.75;

function clamp01(x) {
  return Math.min(Math.max(x, 0), 1);
}

export function smileScore(blend, mouth = null) {
  const raw = average(blend, ["mouthSmileLeft", "mouthSmileRight"]);
  const stretch = average(blend, ["mouthStretchLeft", "mouthStretchRight"]);
  let real = 1 - clamp01((stretch - STRETCH_NONE) / (STRETCH_ALL - STRETCH_NONE));
  const jaw = value(blend, "jawOpen");
  const open = clamp01((jaw - JAW_START) / (JAW_FULL - JAW_START));
  // Corner height applies with the jaw closed and fades out as it opens,
  // where the lift check below takes over.
  if (mouth && typeof mouth.cornerUp === "number") {
    const raised = clamp01((mouth.cornerUp - CORNER_NONE) / (CORNER_FULL - CORNER_NONE));
    real = Math.min(real, raised + (1 - raised) * open);
  }
  const smile = raw * real;
  if (open === 0) return smile;
  let spread;
  if (!mouth) spread = clamp01(1 - (jaw - JAW_FULL) / 0.3);
  else if (mouth.lift === null) spread = 1; // lips together: not a yawn
  else spread = clamp01((mouth.lift - LIFT_NONE) / (LIFT_FULL - LIFT_NONE));
  return smile * (1 - open + open * spread);
}

// The numbers behind the smile call, for the camera panel's readout.
export function smileReadout(blend, mouth = null) {
  return {
    smile: average(blend, ["mouthSmileLeft", "mouthSmileRight"]),
    jaw: value(blend, "jawOpen"),
    lift: mouth?.lift ?? null,
    stretch: average(blend, ["mouthStretchLeft", "mouthStretchRight"]),
    cornerUp: typeof mouth?.cornerUp === "number" ? mouth.cornerUp * 100 : null,
    happy: smileScore(blend, mouth),
  };
}

export function expressionScores(blend, mouth = null) {
  return {
    happy: smileScore(blend, mouth),
    sad: average(blend, ["mouthFrownLeft", "mouthFrownRight"]) * 0.7 + value(blend, "browInnerUp") * 0.3,
    // Lowered brows alone are enough: the model reads frown and sneer near 0
    // on a real angry face (brows 0.45-0.65 at angry, 0.1-0.2 at rest).
    angry: Math.max(
      average(blend, ["browDownLeft", "browDownRight"]) * 0.9,
      average(blend, ["browDownLeft", "browDownRight"]) * 0.6
        + average(blend, ["mouthFrownLeft", "mouthFrownRight"]) * 0.25
        + average(blend, ["noseSneerLeft", "noseSneerRight"]) * 0.15,
    ),
    surprised: average(blend, ["eyeWideLeft", "eyeWideRight"]) * 0.45
      + average(blend, ["browOuterUpLeft", "browOuterUpRight"]) * 0.25
      + value(blend, "jawOpen") * 0.3,
  };
}

export function classifyExpression(blend, previous = "neutral", mouth = null) {
  const scores = expressionScores(blend, mouth);
  let best = "neutral";
  let bestScore = MIN_SCORE;
  for (const name of ["happy", "sad", "angry", "surprised"]) {
    if (scores[name] > bestScore) {
      best = name;
      bestScore = scores[name];
    }
  }
  if (previous !== "neutral" && previous !== best) {
    const previousScore = scores[previous] ?? 0;
    if (best === "neutral" && previousScore > HOLD_SCORE) return previous;
    if (best !== "neutral" && bestScore < previousScore + SWITCH_MARGIN) return previous;
  }
  return best;
}

export function blinkAmount(blend) {
  return average(blend, ["eyeBlinkLeft", "eyeBlinkRight"]);
}

// A label owns the mouth only when its score clears this. Below it, the label
// can still hold (HOLD_SCORE keeps it from flickering) and keep the eyes, but
// it is not sure enough to override the mouth the camera sees.
export const SURE_SCORE = 0.45;

// How sure the current label is: its own score, 0 for neutral.
export function expressionConfidence(blend, label, mouth = null) {
  if (!blend || label === "neutral") return 0;
  return expressionScores(blend, mouth)[label] ?? 0;
}

// Face mesh points for the mouth: inner lips and the corners, plus the
// forehead, chin, and eye corners to measure them against.
export const MOUTH_MESH = Object.freeze({ upper: 13, lower: 14, left: 291, right: 61 });
const FACE_TOP = 10;
const FACE_BOTTOM = 152;
const EYE_RIGHT = 33;
const EYE_LEFT = 263;

// Where the lip gap reads as closed, and as fully open, as a share of the
// forehead-to-chin height. Mouth width at rest, as a share of the eye span.
const GAP_CLOSED = 0.02;
const GAP_OPEN = 0.16;
const WIDTH_REST = 0.62;

// Lips closer than this share of the face height leave lift unmeasured.
const LIFT_MIN_GAP = 0.04;

// From the face mesh: open is 0 (lips together) to 1 (wide open), wide is
// about 1 at rest, below for an "oo", above for a stretched mouth. lift is
// where the corners sit between the lower lip (0) and the upper lip (1),
// measured along the face's chin-to-forehead line so a rolled head does not
// skew it; null while the lips are too close to tell. Measured in the image
// plane with the aspect undone, against the face's own size, so the distance
// to the camera does not matter.
export function mouthShape(mesh, aspect = 1) {
  if (!mesh || mesh.length < 292) return null;
  const gap = (a, b) => {
    const p = mesh[a];
    const q = mesh[b];
    if (!p || !q) return NaN;
    return Math.hypot((p.x - q.x) * aspect, p.y - q.y);
  };
  const height = gap(FACE_TOP, FACE_BOTTOM);
  const span = gap(EYE_RIGHT, EYE_LEFT);
  const lips = gap(MOUTH_MESH.upper, MOUTH_MESH.lower);
  const width = gap(MOUTH_MESH.left, MOUTH_MESH.right);
  if (!(height > 1e-4) || !(span > 1e-4) || Number.isNaN(lips) || Number.isNaN(width)) return null;
  const open = Math.min(Math.max((lips / height - GAP_CLOSED) / (GAP_OPEN - GAP_CLOSED), 0), 1);
  const wide = Math.min(Math.max(width / span / WIDTH_REST, 0.5), 1.4);

  const top = mesh[FACE_TOP];
  const bottom = mesh[FACE_BOTTOM];
  const ux = (top.x - bottom.x) * aspect / height;
  const uy = (top.y - bottom.y) / height;
  const along = (index) => mesh[index].x * aspect * ux + mesh[index].y * uy;
  const upper = along(MOUTH_MESH.upper);
  const lower = along(MOUTH_MESH.lower);
  const corners = (along(MOUTH_MESH.left) + along(MOUTH_MESH.right)) * 0.5;
  // How far the corners sit above the middle of the lips, as a share of the face height.
  const cornerUp = (corners - (upper + lower) * 0.5) / height;
  let lift = null;
  if (lips / height >= LIFT_MIN_GAP && upper - lower > 1e-6) lift = (corners - lower) / (upper - lower);
  return { open, wide, lift, cornerUp };
}

export function runExpressionSelfTest() {
  const errors = [];
  const check = (ok, message) => {
    if (!ok) errors.push(message);
  };

  check(classifyExpression({}) === "neutral", "an empty face is not neutral");
  check(classifyExpression({ mouthSmileLeft: 0.8, mouthSmileRight: 0.8 }) === "happy", "a smile is not happy");
  check(classifyExpression({
    mouthFrownLeft: 0.8,
    mouthFrownRight: 0.8,
    browInnerUp: 0.7,
    browDownLeft: 0.1,
    browDownRight: 0.1,
  }) === "sad", "a frown with raised inner brows is not sad");
  check(classifyExpression({
    browDownLeft: 0.8,
    browDownRight: 0.8,
    mouthFrownLeft: 0.5,
    mouthFrownRight: 0.5,
    noseSneerLeft: 0.3,
    noseSneerRight: 0.3,
  }) === "angry", "lowered brows are not angry");
  check(classifyExpression({
    eyeWideLeft: 0.8,
    eyeWideRight: 0.8,
    browOuterUpLeft: 0.6,
    browOuterUpRight: 0.6,
    jawOpen: 0.5,
  }) === "surprised", "wide eyes and an open jaw are not surprised");

  // Happy is 0.5. Sad is 0.77 * 0.7 = 0.539, enough to win, but not by the 0.08 margin.
  const sticky = { mouthSmileLeft: 0.5, mouthSmileRight: 0.5, mouthFrownLeft: 0.77, mouthFrownRight: 0.77 };
  check(classifyExpression(sticky, "happy") === "happy", "a close score kicked the face off happy");
  check(classifyExpression({ mouthFrownLeft: 0.9, mouthFrownRight: 0.9, browInnerUp: 0.8 }, "happy") === "sad", "a clear frown stayed happy");
  check(blinkAmount({ eyeBlinkLeft: 1, eyeBlinkRight: 0.4 }) === 0.7, "blink is not the average of the two eyes");

  // A yawn: the model reads a smile, the jaw is wide open, the corners sit
  // halfway down the opening.
  const yawn = { mouthSmileLeft: 0.7, mouthSmileRight: 0.7, jawOpen: 0.9 };
  const oval = { open: 1, wide: 1.2, lift: 0.5 };
  check(classifyExpression(yawn, "neutral", oval) === "neutral", "a yawn reads as happy");
  check(classifyExpression(yawn, "neutral") === "neutral", "a yawn reads as happy without a face mesh");
  check(classifyExpression(yawn, "happy", oval) === "neutral", "a smile that turns into a yawn stays happy");
  // A laugh: same smile and jaw, corners up by the upper lip. Width does not matter.
  check(classifyExpression(yawn, "neutral", { open: 0.8, wide: 0.9, lift: 0.85 }) === "happy", "an open-mouth laugh is not happy");
  // A closed-mouth smile is untouched.
  check(smileScore({ mouthSmileLeft: 0.6, mouthSmileRight: 0.6, jawOpen: 0.1 }, { open: 0, wide: 0.8, lift: null }) === 0.6,
    "a closed smile was damped");
  check(smileScore({ mouthSmileLeft: 0.6, mouthSmileRight: 0.6, jawOpen: 0.5 }, { open: 0.1, wide: 1, lift: null }) === 0.6,
    "lips together with the jaw open were taken for a yawn");

  // From a recording. A stretch: the model reads a smile, but mouthStretch is
  // up and the corners sit at their resting height.
  check(classifyExpression({ mouthSmileLeft: 0.45, mouthSmileRight: 0.27, mouthStretchLeft: 0.14, mouthStretchRight: 0.41, browDownLeft: 0.31, browDownRight: 0.19 },
    "neutral", { open: 0, wide: 1.15, lift: null, cornerUp: -0.0046 }) === "neutral", "a stretched mouth reads as happy");
  // The same smile score with the corners raised is a smile.
  check(classifyExpression({ mouthSmileLeft: 0.71, mouthSmileRight: 0.56, browDownLeft: 0.3, browDownRight: 0.3 },
    "neutral", { open: 0, wide: 1.05, lift: null, cornerUp: 0.0176 }) === "happy", "a smile with raised corners is not happy");
  // Lowered brows alone, frown and sneer at 0, as the model reads a real angry face.
  const brows = { browDownLeft: 0.6, browDownRight: 0.56, mouthFrownLeft: 0.01, mouthFrownRight: 0.01 };
  check(classifyExpression(brows) === "angry" && expressionConfidence(brows, "angry") >= SURE_SCORE, "lowered brows are not a sure angry");
  check(classifyExpression({ browDownLeft: 0.14, browDownRight: 0.09 }) === "neutral", "resting brows read as angry");

  check(expressionConfidence({ mouthSmileLeft: 0.9, mouthSmileRight: 0.9 }, "neutral") === 0, "neutral claims confidence");
  check(expressionConfidence({ mouthSmileLeft: 0.4, mouthSmileRight: 0.4 }, "happy") < SURE_SCORE, "a faint smile counts as sure");
  check(expressionConfidence({ mouthSmileLeft: 0.8, mouthSmileRight: 0.8 }, "happy") >= SURE_SCORE, "a broad smile is not sure");

  // A face 0.4 tall with eyes 0.2 apart, at aspect 1. By hand:
  //   lips 0.04 apart → 0.1 of the height → open (0.1 − 0.02) / 0.14 ≈ 0.571
  //   corners 0.124 apart → 0.62 of the eye span → wide 1
  const face = [];
  face[10] = { x: 0.5, y: 0.3 };
  face[152] = { x: 0.5, y: 0.7 };
  face[33] = { x: 0.4, y: 0.45 };
  face[263] = { x: 0.6, y: 0.45 };
  face[13] = { x: 0.5, y: 0.6 };
  face[14] = { x: 0.5, y: 0.64 };
  face[61] = { x: 0.438, y: 0.62 };
  face[291] = { x: 0.562, y: 0.62 };
  const shape = mouthShape(face);
  check(shape && Math.abs(shape.open - 0.571) < 0.01 && Math.abs(shape.wide - 1) < 0.01, "mouth shape misreads an open mouth");
  // Corners at y 0.62, lips at 0.60 and 0.64: halfway, so lift 0.5.
  check(Math.abs(shape.lift - 0.5) < 1e-6, `corners halfway down read lift ${shape.lift}`);
  // Raise the corners to the upper lip: lift 1. Roll the whole face 90° and it must not change.
  face[61] = { x: 0.438, y: 0.6 };
  face[291] = { x: 0.562, y: 0.6 };
  check(Math.abs(mouthShape(face).lift - 1) < 1e-6, "corners at the upper lip are not lift 1");
  const rolled = face.map((p) => p && { x: 0.5 + (p.y - 0.5), y: 0.5 - (p.x - 0.5) });
  check(Math.abs(mouthShape(rolled).lift - 1) < 1e-6, "a rolled head changed the lift");
  face[14] = { x: 0.5, y: 0.602 };
  check(mouthShape(face).lift === null, "lift was guessed with the lips together");
  check(mouthShape(face).open === 0, "closed lips read as open");
  check(mouthShape([]) === null, "an empty mesh gave a mouth shape");

  return errors;
}
