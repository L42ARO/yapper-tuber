// Stage frame — the only coordinate frame the rig uses.
//
//   +Y is up.
//   +X is the figure's right.
//   +Z is toward the default camera (the figure faces the viewer).
//
// The default camera sits on +Z and looks toward −Z, so the figure's right
// is on the right of the screen until the view is orbited.
//
// MediaPipe world landmarks are not in this frame. deriveSigns() picks one
// sign per axis from the shoulders and the nose, then mapToStage() applies
// those signs. Mirror on keeps the person's left shoulder (landmark 11) on
// stage −X, which matches a mirrored camera preview.

export const DEFAULT_SIGNS = Object.freeze({
  xSign: 1,
  ySign: -1,
  zSign: -1,
  locked: false,
});

const NOSE = 0;
const LEFT_SHOULDER = 11;
const RIGHT_SHOULDER = 12;

function visible(landmark) {
  return !!landmark && (landmark.visibility ?? 1) > 0.5;
}

// Lock once, on the first frame where the nose is clearly above the
// shoulders in the raw data and clearly in front of them. Later profile
// frames must not flip a sign the rig has already committed to.
export function deriveSigns(landmarks, previous = DEFAULT_SIGNS) {
  if (previous.locked) return previous;
  const nose = landmarks[NOSE];
  const leftShoulder = landmarks[LEFT_SHOULDER];
  const rightShoulder = landmarks[RIGHT_SHOULDER];
  if (!visible(nose) || !visible(leftShoulder) || !visible(rightShoulder)) return previous;

  const shoulderY = (leftShoulder.y + rightShoulder.y) * 0.5;
  const shoulderZ = (leftShoulder.z + rightShoulder.z) * 0.5;
  if (Math.abs(nose.y - shoulderY) < 0.02) return previous;
  if (Math.abs(nose.z - shoulderZ) < 0.02) return previous;

  return {
    // Person's left shoulder (11) should end up with a smaller stage X than the right (12).
    xSign: leftShoulder.x < rightShoulder.x ? 1 : -1,
    // Nose should end up above the shoulders.
    ySign: nose.y > shoulderY ? 1 : -1,
    // Nose should end up at a larger stage Z than the shoulders (toward the camera).
    zSign: nose.z > shoulderZ ? 1 : -1,
    locked: true,
  };
}

export function mapToStage(landmark, signs, mirror) {
  const anatomicalX = landmark.x * signs.xSign;
  return {
    x: mirror ? anatomicalX : -anatomicalX,
    y: landmark.y * signs.ySign,
    z: landmark.z * signs.zSign,
  };
}

function sub(a, b) {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function add(a, b) {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

function scale(a, s) {
  return [a[0] * s, a[1] * s, a[2] * s];
}

function dot(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function length(a) {
  return Math.hypot(a[0], a[1], a[2]);
}

function cross(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

// Head axes in stage space, built only from the two ears and the nose.
// `right` points from the person's left ear to their right ear.
// `face` points from the ear midpoint toward the nose.
// `up` = face × right. Canonical check written next to the test:
// face (0,0,1) × right (1,0,0) = up (0,1,0).
export function faceAxes(earLeft, earRight, nose) {
  const earLine = sub(earRight, earLeft);
  const earSpan = length(earLine);
  if (earSpan < 1e-5) return null;
  const right = scale(earLine, 1 / earSpan);
  const mid = scale(add(earLeft, earRight), 0.5);
  const towardNose = sub(nose, mid);
  const alongEars = dot(towardNose, right);
  const faceRaw = sub(towardNose, scale(right, alongEars));
  const faceSpan = length(faceRaw);
  if (faceSpan < 1e-5) return null;
  const face = scale(faceRaw, 1 / faceSpan);
  const upRaw = cross(face, right);
  const upSpan = length(upRaw);
  if (upSpan < 1e-5) return null;
  const up = scale(upRaw, 1 / upSpan);
  const rightOrtho = cross(up, face);
  const rightSpan = length(rightOrtho);
  if (rightSpan < 1e-5) return null;
  return {
    right: scale(rightOrtho, 1 / rightSpan),
    up,
    face,
  };
}

// Face mesh points that carry the head pose. "left" and "right" are the
// person's own eye outer corners, as with the ears in the pose model.
export const HEAD_MESH = Object.freeze({ right: 33, left: 263, chin: 152, forehead: 10, nose: 1 });

// Face mesh landmarks are fractions of the image: x of its width, y of its
// height, and z on roughly the same scale as x. Undo the aspect so the axes are
// square. The axes keep the world landmarks' directions (Y down, a smaller Z is
// closer), so the signs deriveSigns() locked from the pose apply as they are.
export function headPoints(mesh, aspect) {
  if (!mesh || mesh.length < 264) return null;
  const out = {};
  for (const [name, index] of Object.entries(HEAD_MESH)) {
    const p = mesh[index];
    if (!p) return null;
    out[name] = { x: p.x * aspect, y: p.y, z: (p.z ?? 0) * aspect };
  }
  return out;
}

// Head axes in stage space from the face mesh, with the same contract as
// faceAxes(). `up` runs chin to forehead, so roll and nod come from the whole
// face, not from the nose's few pixels above the ears. `face` is
// perpendicular to the eye line and to `up`, turned toward the nose tip
// (a cross product alone points backward once mirror off reflects the points).
export function meshAxes(left, right, chin, forehead, nose) {
  const across = sub(right, left);
  const upRaw = sub(forehead, chin);
  if (length(across) < 1e-5 || length(upRaw) < 1e-5) return null;
  let face = cross(across, upRaw);
  const faceSpan = length(face);
  if (faceSpan < 1e-9) return null;
  face = scale(face, 1 / faceSpan);
  const center = scale(add(add(left, right), add(chin, forehead)), 0.25);
  if (dot(face, sub(nose, center)) < 0) face = scale(face, -1);
  const upFlat = sub(upRaw, scale(face, dot(upRaw, face)));
  const upSpan = length(upFlat);
  if (upSpan < 1e-5) return null;
  const up = scale(upFlat, 1 / upSpan);
  return { right: cross(up, face), up, face };
}

export function runMappingSelfTest() {
  const errors = [];
  const check = (ok, message) => {
    if (!ok) errors.push(message);
  };

  // Raw world landmarks in the common Tasks-vision layout: Y grows downward,
  // a smaller Z is closer to the camera, and the person's left shoulder
  // (index 11) sits at +X. Hand-computed result:
  //   signs (−1, −1, −1), mirror on
  //   left shoulder → (−0.2, 0.2, 0), right shoulder → (0.2, 0.2, 0), nose → (0, 0.6, 0.3)
  const yDown = [];
  yDown[0] = { x: 0, y: -0.6, z: -0.3, visibility: 1 };
  yDown[11] = { x: 0.2, y: -0.2, z: 0, visibility: 1 };
  yDown[12] = { x: -0.2, y: -0.2, z: 0, visibility: 1 };
  const yDownSigns = deriveSigns(yDown);
  const noseA = mapToStage(yDown[0], yDownSigns, true);
  const leftA = mapToStage(yDown[11], yDownSigns, true);
  const rightA = mapToStage(yDown[12], yDownSigns, true);
  check(yDownSigns.xSign === -1 && yDownSigns.ySign === -1 && yDownSigns.zSign === -1, "Y-down frame picked the wrong signs");
  check(leftA.x < rightA.x, "person's left shoulder is not on stage −X");
  check(noseA.y > leftA.y, "nose is not above the shoulders");
  check(noseA.z > leftA.z, "nose is not in front of the shoulders");

  // The same body already expressed in the stage frame must keep its signs.
  const stageLike = [];
  stageLike[0] = { x: 0, y: 0.6, z: 0.3, visibility: 1 };
  stageLike[11] = { x: -0.2, y: 0.2, z: 0, visibility: 1 };
  stageLike[12] = { x: 0.2, y: 0.2, z: 0, visibility: 1 };
  const stageSigns = deriveSigns(stageLike);
  const leftB = mapToStage(stageLike[11], stageSigns, true);
  const rightB = mapToStage(stageLike[12], stageSigns, false);
  check(stageSigns.xSign === 1 && stageSigns.ySign === 1 && stageSigns.zSign === 1, "stage-like frame picked the wrong signs");
  check(leftB.x < 0 && mapToStage(stageLike[12], stageSigns, true).x > 0, "mirror on did not keep left on −X");
  check(rightB.x < leftB.x === false && mapToStage(stageLike[11], stageSigns, false).x > 0, "mirror off did not swap left and right");

  // face (0,0,1) × right (1,0,0) = (0,1,0). A swapped cross product fails up[1].
  const level = faceAxes([-1, 0, 0], [1, 0, 0], [0, 0, 1]);
  check(level && level.up[1] > 0.99 && level.face[2] > 0.99 && level.right[0] > 0.99, "level head axes are not stage axes");

  // Head yawed so the nose points between +X and +Z.
  // Ears and nose are a rigid turn of the level head; expected axes were
  // computed by hand, not by calling faceAxes:
  //   right ≈ (0.707, 0, −0.707), face ≈ (0.707, 0, 0.707), up = (0, 1, 0)
  const yawed = faceAxes([-0.707, 0, 0.707], [0.707, 0, -0.707], [0.707, 0, 0.707]);
  check(yawed && yawed.up[1] > 0.99, "yawed head up is not +Y");
  check(yawed && yawed.face[0] > 0.6 && yawed.face[2] > 0.6, "yawed head does not face between +X and +Z");
  check(yawed && yawed.right[0] > 0.6 && yawed.right[2] < -0.6, "yawed head right does not follow the ears");

  // Face mesh, level, in stage space: eyes on ±X, chin below, nose forward.
  const meshLevel = meshAxes([-1, 0, 0], [1, 0, 0], [0, -1, 0], [0, 1, 0], [0, 0, 0.5]);
  check(meshLevel && meshLevel.right[0] > 0.99 && meshLevel.up[1] > 0.99 && meshLevel.face[2] > 0.99,
    "level face mesh axes are not stage axes");
  // Mirror off reflects X, so the eyes swap sides. The face must still look
  // forward and stay upright; only the right axis may follow the reflection.
  const meshReflected = meshAxes([1, 0, 0], [-1, 0, 0], [0, -1, 0], [0, 1, 0], [0, 0, 0.5]);
  check(meshReflected && meshReflected.up[1] > 0.99 && meshReflected.face[2] > 0.99,
    "reflected face mesh turned the head backward or upside down");
  // Rolled 90° toward the figure's right: forehead on +X, chin on −X.
  // By hand: up = (1,0,0), face = (0,0,1), right = up × face = (0,−1,0).
  const meshRolled = meshAxes([0, 1, 0], [0, -1, 0], [-1, 0, 0], [1, 0, 0], [0, 0, 0.5]);
  check(meshRolled && meshRolled.up[0] > 0.99 && meshRolled.right[1] < -0.99, "rolled face mesh lost the roll");
  // Image layout (Y down, smaller Z closer) at 4:3: x is stretched by the aspect.
  const mesh = [];
  mesh[33] = { x: 0.4, y: 0.5, z: 0 };
  mesh[263] = { x: 0.6, y: 0.5, z: 0 };
  mesh[152] = { x: 0.5, y: 0.7, z: 0 };
  mesh[10] = { x: 0.5, y: 0.3, z: 0 };
  mesh[1] = { x: 0.5, y: 0.55, z: -0.05 };
  const head = headPoints(mesh, 4 / 3);
  check(head && Math.abs(head.left.x - 0.8) < 1e-9 && Math.abs(head.nose.z + 0.0667) < 1e-3, "head points ignore the aspect");

  return errors;
}
