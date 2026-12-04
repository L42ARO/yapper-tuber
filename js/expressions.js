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

export function expressionScores(blend) {
  return {
    happy: average(blend, ["mouthSmileLeft", "mouthSmileRight"]),
    sad: average(blend, ["mouthFrownLeft", "mouthFrownRight"]) * 0.7 + value(blend, "browInnerUp") * 0.3,
    angry: average(blend, ["browDownLeft", "browDownRight"]) * 0.6
      + average(blend, ["mouthFrownLeft", "mouthFrownRight"]) * 0.25
      + average(blend, ["noseSneerLeft", "noseSneerRight"]) * 0.15,
    surprised: average(blend, ["eyeWideLeft", "eyeWideRight"]) * 0.45
      + average(blend, ["browOuterUpLeft", "browOuterUpRight"]) * 0.25
      + value(blend, "jawOpen") * 0.3,
  };
}

export function classifyExpression(blend, previous = "neutral") {
  const scores = expressionScores(blend);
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

  return errors;
}
