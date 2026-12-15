import * as THREE from "three";
import { DEFAULT_SIGNS, deriveSigns, faceAxes, mapToStage, meshAxes } from "./frame.js";
import { SURE_SCORE } from "./expressions.js";

// Upper body only. Hips are the bottom of the torso, not the start of a leg.
const USED = [0, 7, 8, 11, 12, 13, 14, 15, 16, 19, 20, 23, 24];

const IDLE = {
  0: [0, 0.57, 0.09],
  7: [-0.08, 0.6, 0],
  8: [0.08, 0.6, 0],
  11: [-0.2, 0.42, 0],
  12: [0.2, 0.42, 0],
  13: [-0.36, 0.2, 0.04],
  14: [0.36, 0.2, 0.04],
  15: [-0.42, 0.02, 0.08],
  16: [0.42, 0.02, 0.08],
  19: [-0.46, -0.02, 0.12],
  20: [0.46, -0.02, 0.12],
  23: [-0.12, 0, 0],
  24: [0.12, 0, 0],
};

// Cartoon line weight. Arms use the same thickness as the spine.
const STICK = 0.034;

const BONES = [
  { from: ["lm", 11], to: ["lm", 12], radius: 0.034, stick: STICK },
  { from: ["lm", 11], to: ["lm", 13], radius: 0.028, stick: STICK },
  { from: ["lm", 13], to: ["lm", 15], radius: 0.024, stick: STICK },
  { from: ["lm", 12], to: ["lm", 14], radius: 0.028, stick: STICK },
  { from: ["lm", 14], to: ["lm", 16], radius: 0.024, stick: STICK },
  { from: ["lm", 11], to: ["lm", 23], radius: 0.03, stick: STICK, debugOnly: true },
  { from: ["lm", 12], to: ["lm", 24], radius: 0.03, stick: STICK, debugOnly: true },
  { from: ["lm", 23], to: ["lm", 24], radius: 0.032, stick: STICK, debugOnly: true },
  { from: ["ex", "shoulder"], to: ["ex", "hip"], radius: 0.04, stick: STICK },
  { from: ["ex", "shoulder"], to: ["ex", "neck"], radius: 0.026, stick: STICK },
];

const JOINTS = [11, 12, 13, 14, 15, 16, 23, 24];

// MediaPipe hand order: wrist, thumb, index, middle, ring, pinky.
const HAND_LINKS = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [0, 9], [9, 10], [10, 11], [11, 12],
  [0, 13], [13, 14], [14, 15], [15, 16],
  [0, 17], [17, 18], [18, 19], [19, 20],
];
const HAND = 0.016;

// White rim around the cartoon ink, so a dark background does not swallow it.
// World units added to each stick's radius. Hands get a thinner one so the
// gaps between fingers stay open.
const OUTLINE = 0.011;
const HAND_OUTLINE = 0.007;
// Person's right hand, in stage space, relative to the wrist. Left mirrors X.
const HAND_REST = [
  [0, 0, 0],
  [0.02, -0.012, 0.012],
  [0.038, -0.02, 0.02],
  [0.052, -0.028, 0.026],
  [0.064, -0.034, 0.03],
  [0.016, -0.028, 0.01],
  [0.018, -0.05, 0.012],
  [0.018, -0.07, 0.014],
  [0.018, -0.088, 0.016],
  [0, -0.03, 0.01],
  [0, -0.054, 0.012],
  [0, -0.076, 0.014],
  [0, -0.096, 0.016],
  [-0.016, -0.028, 0.01],
  [-0.016, -0.048, 0.012],
  [-0.016, -0.066, 0.014],
  [-0.016, -0.082, 0.015],
  [-0.03, -0.022, 0.008],
  [-0.032, -0.04, 0.01],
  [-0.034, -0.056, 0.012],
  [-0.036, -0.07, 0.013],
];

// Headphones, in the cartoon head's local space: the face is a unit sphere,
// +X is the figure's right, +Y up, +Z the face. Layered like the head: light
// gray, a black ink outline, then the white outline outside that.
//
// The outlines are not the inside-faces trick the body uses: that copy sits
// behind the part, so wherever the headphones lie on the face it was buried in
// the head (the gray ran straight into the white, and white shells smeared
// over the face). Instead each outline is a fatter copy showing its front
// faces, drawn after the rest of the rig without writing depth, widest first:
// white, then black, then the gray on top. Only the margins around the gray
// stay visible, over the face too, and touching parts merge with no inner lines.
const PHONES_GRAY = 0xc2c2c2;
const PHONES_INK = 0.06; // local units; the head's own ink ring is 0.08
const PHONES_RIM = 0.08; // about OUTLINE at a typical head size
const BAND_RADIUS = 1.0; // on the scalp; see the note on HEAD_RING_ORDER
const BAND_TUBE = 0.075;
const CUP = { x: 1.06, radius: 0.34, depth: 0.3 };
// The band stops at the top of each cup rather than running into its middle.
const BAND_END_Y = 0.24;
const PHONES_RIM_ORDER = 1;
const PHONES_INK_ORDER = 2;
const PHONES_FILL_ORDER = 3;
// The band sits on the scalp, and the head's ink ring and white rim are drawn
// after the headphones, skipping every pixel the band marked in the stencil
// buffer. When the head turned, the band's far half slid behind the face and
// the ring at a shallow angle, which cut long thin streaks along it. On the
// scalp the face hides the same half of the tube all along it (a clean edge),
// and the ring no longer cuts in. The cups do not mark the stencil, so the
// ring still hides a far cup behind the head.
const HEAD_RING_ORDER = 4;
const PHONES_STENCIL = 1;

function markStencil(material) {
  material.stencilWrite = true;
  material.stencilRef = PHONES_STENCIL;
  material.stencilFunc = THREE.AlwaysStencilFunc;
  material.stencilZPass = THREE.ReplaceStencilOp;
  return material;
}

function skipStencil(material) {
  material.stencilWrite = true; // turns on the stencil test; nothing is written
  material.stencilRef = PHONES_STENCIL;
  material.stencilFunc = THREE.NotEqualStencilFunc;
  return material;
}

// The white rim materials are passed in so the Outline toggle can hide them
// with the body's rim: cupRim for the cups, bandRim (marks the stencil) for the band.
function makeHeadphones(cupRim, bandRim) {
  const group = new THREE.Group();
  group.name = "headphones";
  const cupFill = new THREE.MeshBasicMaterial({ color: PHONES_GRAY });
  const cupInk = new THREE.MeshBasicMaterial({ color: 0x161616, depthWrite: false });
  const layersFor = (fill, ink, rim) => [
    { grow: 0, material: fill, order: PHONES_FILL_ORDER, suffix: "" },
    { grow: PHONES_INK, material: ink, order: PHONES_INK_ORDER, suffix: "-ink" },
    { grow: PHONES_INK + PHONES_RIM, material: rim, order: PHONES_RIM_ORDER, suffix: "-rim" },
  ];
  const bandLayers = layersFor(markStencil(cupFill.clone()), markStencil(cupInk.clone()), markStencil(bandRim));
  const cupLayers = layersFor(cupFill, cupInk, cupRim);
  const start = Math.asin(BAND_END_Y / BAND_RADIUS);
  for (const { grow, material, order, suffix } of bandLayers) {
    const band = new THREE.Mesh(
      new THREE.TorusGeometry(BAND_RADIUS, BAND_TUBE + grow, 12, 32, Math.PI - 2 * start),
      material,
    );
    band.name = `headphone-band${suffix}`;
    band.rotation.z = start;
    band.renderOrder = order;
    group.add(band);
  }
  // Cups: short cylinders on the X axis, partly buried in the head.
  for (const side of [-1, 1]) {
    for (const { grow, material, order, suffix } of cupLayers) {
      const cup = new THREE.Mesh(
        new THREE.CylinderGeometry(CUP.radius + grow, CUP.radius + grow, CUP.depth + grow * 2, 28),
        material,
      );
      cup.name = suffix ? `headphone-cup${suffix}` : (side < 0 ? "headphone-left" : "headphone-right");
      cup.rotation.z = Math.PI / 2;
      cup.position.x = side * CUP.x;
      cup.renderOrder = order;
      group.add(cup);
    }
  }
  return group;
}

function idleVector(index, time, target) {
  const base = IDLE[index];
  target.set(base[0], base[1], base[2]);
  // Vertical bob while nobody is tracked. Not a heading.
  if (index < 23) target.y += Math.sin(time * 1.5) * 0.012;
  return target;
}

export function createStickFigure() {
  const root = new THREE.Group();
  root.name = "stick-upper-body";
  // World landmarks are centered on the hips. Lift the waist to standing height.
  root.position.y = 0.95;

  const limbMaterial = new THREE.MeshStandardMaterial({ color: 0xf3ecdf, roughness: 0.55 });
  const jointMaterial = new THREE.MeshStandardMaterial({ color: 0xe24a2a, roughness: 0.45 });
  const inkMaterial = new THREE.MeshBasicMaterial({ color: 0x161616 });
  const faceMaterial = new THREE.MeshBasicMaterial({ color: 0xfffdf8 });
  const limbGeo = new THREE.CylinderGeometry(1, 1, 1, 8);
  const jointGeo = new THREE.SphereGeometry(1, 14, 10);
  // Inverted hull: a slightly larger copy that only shows its inside faces,
  // so it reads as a rim around the silhouette. It is a child of the stick,
  // so it follows its position, length and visibility for free. Only the
  // radius grows (by `extra` world units over `radius`); the length matches
  // and the caps' rims cover the ends.
  const outlineMaterial = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.BackSide });
  // The headphones' white rim is drawn differently (see makeHeadphones), so it
  // has its own material; the Outline toggle shows and hides both.
  const phonesRimMaterial = new THREE.MeshBasicMaterial({ color: 0xffffff, depthWrite: false });
  const bandRimMaterial = phonesRimMaterial.clone();
  // Open-ended: closed end discs are wider than the black caps and showed as
  // white seams across the joints. The caps' own rims close the ends.
  const outlineLimbGeo = new THREE.CylinderGeometry(1, 1, 1, 8, 1, true);
  let outlineOn = true;
  function addOutline(mesh, radius, extra, sphere = false) {
    const shell = new THREE.Mesh(sphere ? mesh.geometry : outlineLimbGeo, outlineMaterial);
    shell.name = "outline";
    const grow = (radius + extra) / radius;
    shell.scale.set(grow, sphere ? grow : 1, grow);
    mesh.add(shell);
    return shell;
  }

  const points = USED.map(() => new THREE.Vector3());
  const pointIndex = new Map(USED.map((id, i) => [id, i]));
  const targets = USED.map(() => new THREE.Vector3());
  const tracked = new Set();

  const extra = {
    shoulder: new THREE.Vector3(),
    hip: new THREE.Vector3(),
    ear: new THREE.Vector3(),
    neck: new THREE.Vector3(),
  };

  const endpoint = (ref) => (ref[0] === "lm" ? points[pointIndex.get(ref[1])] : extra[ref[1]]);

  const bones = BONES.map((bone) => {
    const mesh = new THREE.Mesh(limbGeo, limbMaterial);
    mesh.castShadow = false;
    addOutline(mesh, bone.stick, OUTLINE);
    root.add(mesh);
    return { ...bone, mesh };
  });

  const joints = JOINTS.map((id) => {
    const mesh = new THREE.Mesh(jointGeo, jointMaterial);
    const radius = id === 19 || id === 20 ? 0.02 : 0.032;
    mesh.scale.setScalar(radius);
    root.add(mesh);
    return { id, mesh };
  });

  // Same radius as the sticks, so a bend reads as one rounded line instead of two cut ends.
  const CAPS = [
    ["lm", 11], ["lm", 12], ["lm", 13], ["lm", 14],
    ["lm", 15], ["lm", 16],
    ["ex", "shoulder"], ["ex", "hip"],
  ];
  const capGeo = new THREE.SphereGeometry(1, 16, 12);
  const caps = CAPS.map((at) => {
    const mesh = new THREE.Mesh(capGeo, inkMaterial);
    mesh.visible = false;
    addOutline(mesh, STICK, OUTLINE, true);
    root.add(mesh);
    return { at, mesh };
  });

  const head = new THREE.Group();
  const headPivot = new THREE.Group();

  const debugHead = new THREE.Group();
  debugHead.name = "debug-head";
  const skull = new THREE.Mesh(
    new THREE.SphereGeometry(1, 20, 16),
    new THREE.MeshStandardMaterial({ color: 0xf7f1e5, roughness: 0.6 }),
  );
  // Local +Z is the face. faceAxes() is what turns that into stage space.
  const noseNub = new THREE.Mesh(
    new THREE.SphereGeometry(0.2, 12, 10),
    jointMaterial,
  );
  noseNub.name = "nose-nub";
  noseNub.position.set(0, -0.05, 1.15);
  debugHead.add(skull, noseNub);

  const cartoonHead = new THREE.Group();
  cartoonHead.name = "cartoon-head";
  // BackSide so the ink shell only shows as a rim. A front-facing shell
  // would sit closer to the camera than the white face and hide it.
  const outline = new THREE.Mesh(
    new THREE.SphereGeometry(1.08, 24, 18),
    skipStencil(new THREE.MeshBasicMaterial({ color: 0x161616, side: THREE.BackSide })),
  );
  outline.name = "head-ink-ring";
  outline.renderOrder = HEAD_RING_ORDER;
  const face = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 18), faceMaterial);
  const eyeGeo = new THREE.SphereGeometry(0.16, 20, 16);
  const eyeLeft = new THREE.Mesh(eyeGeo, inkMaterial);
  const eyeRight = new THREE.Mesh(eyeGeo, inkMaterial);
  eyeLeft.name = "eye-left";
  eyeRight.name = "eye-right";
  // Local +X is the figure's right, so the figure's left eye sits at −X.
  // Centers sit just outside the white sphere so the eyes are not buried in it.
  eyeLeft.position.set(-0.22, 0.22, 0.98);
  eyeRight.position.set(0.22, 0.22, 0.98);
  // Taller than wide. Local +Y is up on the face.
  eyeLeft.scale.set(0.62, 1.45, 0.75);
  eyeRight.scale.set(0.62, 1.45, 0.75);
  // A closed blink is this bar, the same width as the open eye. Squashing the
  // sphere any further sinks the ends into the face and the eye collapses.
  const blinkGeo = new THREE.BoxGeometry(0.2, 0.014, 0.04);
  function blinkLine(name) {
    const mesh = new THREE.Mesh(blinkGeo, inkMaterial);
    mesh.name = name;
    mesh.visible = false;
    mesh.position.z = 1.08;
    cartoonHead.add(mesh);
    return mesh;
  }
  const blinkLeft = blinkLine("blink-left");
  const blinkRight = blinkLine("blink-right");
  // White covers in the eye's own space. They sit in front of the oval and
  // match the face, so the black reads as cut. Blink scales them with the eye.
  const coverMat = new THREE.MeshBasicMaterial({ color: 0xfffdf8 });
  // Deep enough to start inside the face sphere and come out through the eye.
  // A thin plate at z 0.22 sat entirely in front of the sphere, so it never cut it.
  const browGeo = new THREE.BoxGeometry(0.46, 0.2, 0.48);
  const underGeo = new THREE.BoxGeometry(0.46, 0.16, 0.48);
  function cover(eye, geo, name, y, rotZ) {
    const mesh = new THREE.Mesh(geo, coverMat);
    mesh.name = name;
    mesh.position.set(0, y, -0.06);
    mesh.rotation.z = rotZ;
    mesh.visible = false;
    eye.add(mesh);
    return mesh;
  }
  const browLeft = cover(eyeLeft, browGeo, "brow-left", 0.155, -0.34);
  const browRight = cover(eyeRight, browGeo, "brow-right", 0.155, 0.34);
  const underLeft = cover(eyeLeft, underGeo, "under-left", -0.12, 0);
  const underRight = cover(eyeRight, underGeo, "under-right", -0.12, 0);
  // Shallow smile, centered on the mesh origin so a negative Y scale turns it into a frown.
  // The middle sits below the corners. The mesh itself is placed on the face.
  const smile = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.34, 0.06, 0.94),
    new THREE.Vector3(-0.16, -0.02, 0.98),
    new THREE.Vector3(0, -0.06, 1.02),
    new THREE.Vector3(0.16, -0.02, 0.98),
    new THREE.Vector3(0.34, 0.06, 0.94),
  ]);
  const mouth = new THREE.Mesh(new THREE.TubeGeometry(smile, 24, 0.04, 6, false), inkMaterial);
  mouth.name = "mouth";
  mouth.position.set(0, -0.32, 0);
  // Angry uses its own bar. Scaling the smile tube to a flat line also crushes
  // the stroke, so the mouth disappeared.
  const mouthLine = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.08, 0.06), inkMaterial);
  mouthLine.name = "mouth-line";
  mouthLine.position.set(0, -0.34, 1.02);
  mouthLine.visible = false;
  // A ring in the face plane (local XY). Its height grows while the mic hears speech.
  const openMouth = new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.038, 8, 28), inkMaterial);
  openMouth.name = "mouth-open";
  openMouth.position.set(0, -0.32, 1.02);
  openMouth.visible = false;
  // Fills the hole in the ring. The ring radius is 0.22 and the tube is 0.038 thick,
  // so a disc of radius 0.2 tucks under the outline.
  const mouthFill = new THREE.Mesh(new THREE.CircleGeometry(0.2, 28), inkMaterial);
  mouthFill.name = "mouth-fill";
  mouthFill.position.z = -0.01;
  openMouth.add(mouthFill);
  cartoonHead.add(outline, face, eyeLeft, eyeRight, mouth, mouthLine, openMouth);
  // White rim outside the ink ring. The head is scaled by headRadius, so its
  // size is set each frame to keep the rim as wide as the body's.
  // Its own copy of the body's rim material, so only the head skips the headphones.
  const headRimMaterial = skipStencil(outlineMaterial.clone());
  const headOutline = new THREE.Mesh(outline.geometry, headRimMaterial);
  headOutline.name = "head-outline";
  headOutline.renderOrder = HEAD_RING_ORDER;
  cartoonHead.add(headOutline);
  cartoonHead.add(makeHeadphones(phonesRimMaterial, bandRimMaterial));

  headPivot.add(debugHead, cartoonHead);
  head.add(headPivot);
  root.add(head);

  // Finger caps and their outline shells are much smaller than the body caps.
  const fingerCapGeo = new THREE.SphereGeometry(1, 8, 6);
  function makeHand(side) {
    const points = Array.from({ length: 21 }, () => new THREE.Vector3());
    const targets = Array.from({ length: 21 }, () => new THREE.Vector3());
    const bones = HAND_LINKS.map(([from, to]) => {
      const mesh = new THREE.Mesh(limbGeo, inkMaterial);
      mesh.castShadow = false;
      addOutline(mesh, HAND, HAND_OUTLINE);
      root.add(mesh);
      return { from, to, mesh };
    });
    const caps = [];
    for (let i = 1; i < 21; i += 1) {
      const mesh = new THREE.Mesh(fingerCapGeo, inkMaterial);
      mesh.visible = false;
      addOutline(mesh, HAND, HAND_OUTLINE, true);
      root.add(mesh);
      caps.push({ index: i, mesh });
    }
    return { side, points, targets, bones, caps };
  }
  const hands = { left: makeHand("left"), right: makeHand("right") };

  let style = "cartoon";

  function setStyle(next) {
    style = next === "debug" ? "debug" : "cartoon";
    const cartoon = style === "cartoon";
    for (const bone of bones) bone.mesh.material = cartoon ? inkMaterial : limbMaterial;
    for (const hand of Object.values(hands)) {
      for (const bone of hand.bones) bone.mesh.material = cartoon ? inkMaterial : limbMaterial;
    }
    debugHead.visible = !cartoon;
    cartoonHead.visible = cartoon;
    for (const joint of joints) joint.mesh.visible = !cartoon;
    for (const cap of caps) cap.mesh.visible = cartoon;
    outlineMaterial.visible = outlineOn && cartoon;
    phonesRimMaterial.visible = outlineMaterial.visible;
    bandRimMaterial.visible = outlineMaterial.visible;
    headRimMaterial.visible = outlineMaterial.visible;
  }

  function setOutline(on) {
    outlineOn = !!on;
    outlineMaterial.visible = outlineOn && style === "cartoon";
    phonesRimMaterial.visible = outlineMaterial.visible;
    bandRimMaterial.visible = outlineMaterial.visible;
    headRimMaterial.visible = outlineMaterial.visible;
  }

  const signs = { ...DEFAULT_SIGNS };
  const scratch = {
    delta: new THREE.Vector3(),
    up: new THREE.Vector3(0, 1, 0),
    idle: new THREE.Vector3(),
    hand: new THREE.Vector3(),
    x: new THREE.Vector3(),
    y: new THREE.Vector3(),
    z: new THREE.Vector3(),
    basis: new THREE.Matrix4(),
    aim: new THREE.Quaternion(),
  };
  let headRadius = 0.11;
  let flap = 0;
  // The mouth the camera sees, eased so single noisy frames do not twitch it.
  let meshOpen = 0;
  let meshWide = 1;
  let mouthSource = "rest";
  // mouthStretch above this draws the closed mouth flat (rest reads 0.00-0.08).
  const STRETCH_FLAT = 0.2;

  // Eyes stay upright ovals. Blink multiplies eyeY. Angry and happy do not
  // rotate the oval: a white brow or a white piece under the eye covers it.
  const LOOKS = {
    neutral: { eyeX: 0.62, eyeY: 1.45, tilt: 0, eyeLift: 0.22, mouthX: 1, mouthY: 1, open: 0, brows: false, unders: false },
    happy: { eyeX: 0.62, eyeY: 1.45, tilt: 0, eyeLift: 0.23, mouthX: 1.12, mouthY: 1.75, open: 0, brows: false, unders: true },
    sad: { eyeX: 0.62, eyeY: 1.45, tilt: 0, eyeLift: 0.23, mouthX: 0.95, mouthY: -1.15, open: 0, brows: false, unders: true },
    angry: { eyeX: 0.62, eyeY: 1.45, tilt: 0, eyeLift: 0.22, mouthX: 1, mouthY: 1, open: 0, brows: true, unders: false, line: true },
    surprised: { eyeX: 0.68, eyeY: 2.05, tilt: 0, eyeLift: 0.28, mouthX: 1, mouthY: 1, open: 0.36, brows: false, unders: false },
  };

  function updateFace(state) {
    const dt = Math.min(Math.max(state.dt ?? 0.016, 0), 0.05);
    const look = LOOKS[state.expression] || LOOKS.neutral;
    const alpha = state.snap ? 1 : 1 - Math.exp(-12 * dt);
    const damp = (current, target) => current + (target - current) * alpha;
    const blink = Math.min(Math.max(state.blink ?? 0, 0), 1);
    // Width stays. Height eases down, then the line takes over before the oval can collapse.
    const eyeY = look.eyeY * (1 - blink) + 0.28 * blink;
    const shut = blink > 0.72;
    eyeLeft.visible = !shut;
    eyeRight.visible = !shut;
    eyeLeft.scale.x = damp(eyeLeft.scale.x, look.eyeX);
    eyeRight.scale.x = damp(eyeRight.scale.x, look.eyeX);
    eyeLeft.scale.y = damp(eyeLeft.scale.y, eyeY);
    eyeRight.scale.y = damp(eyeRight.scale.y, eyeY);
    eyeLeft.scale.z = 0.75;
    eyeRight.scale.z = 0.75;
    eyeLeft.rotation.z = damp(eyeLeft.rotation.z, look.tilt);
    eyeRight.rotation.z = damp(eyeRight.rotation.z, -look.tilt);
    eyeLeft.position.y = damp(eyeLeft.position.y, look.eyeLift);
    eyeRight.position.y = damp(eyeRight.position.y, look.eyeLift);
    const lineScale = look.eyeX / 0.62;
    blinkLeft.visible = blink > 0.35;
    blinkRight.visible = blink > 0.35;
    blinkLeft.position.x = eyeLeft.position.x;
    blinkRight.position.x = eyeRight.position.x;
    blinkLeft.position.y = eyeLeft.position.y;
    blinkRight.position.y = eyeRight.position.y;
    blinkLeft.scale.set(lineScale, blink, 1);
    blinkRight.scale.set(lineScale, blink, 1);
    browLeft.visible = look.brows && blink < 0.45;
    browRight.visible = look.brows && blink < 0.45;
    underLeft.visible = look.unders && blink < 0.45;
    underRight.visible = look.unders && blink < 0.45;

    if (state.talking) flap = Math.abs(Math.sin((state.time ?? 0) * 12));
    else if (state.snap) flap = 0;
    else flap += (0 - flap) * (1 - Math.exp(-18 * dt));

    const mesh = state.mouth;
    if (mesh) {
      const quick = state.snap ? 1 : 1 - Math.exp(-25 * dt);
      meshOpen += (mesh.open - meshOpen) * quick;
      meshWide += (mesh.wide - meshWide) * quick;
    } else {
      meshOpen = 0;
      meshWide = 1;
    }

    // Who owns the mouth, highest first:
    //   1. speech (text-to-speech, a clip, or the mic) flaps it
    //   2. a sure expression shapes it (surprise holds it open, and so on)
    //   3. a neutral or unsure expression lets the camera's mouth through
    //   4. no face in view: the expression's shape, as before
    const sure = state.expression && state.expression !== "neutral" && (state.expressionScore ?? 1) >= SURE_SCORE;
    if (flap > 0.08) mouthSource = "speech";
    else if (sure) mouthSource = "expression";
    else if (mesh) mouthSource = "camera";
    else mouthSource = "rest";

    if (mouthSource === "speech") {
      mouth.visible = false;
      mouthLine.visible = false;
      openMouth.visible = true;
      openMouth.scale.set(1.15, 0.22 + flap * 0.5, 1);
    } else if (mouthSource === "camera" && meshOpen > 0.08) {
      // Height follows the lip gap; width follows the corners, so an "oo"
      // narrows to a small round ring.
      mouth.visible = false;
      mouthLine.visible = false;
      openMouth.visible = true;
      openMouth.scale.set(THREE.MathUtils.clamp(meshWide * 1.1, 0.6, 1.4), 0.18 + meshOpen * 0.62, 1);
    } else if (mouthSource === "camera" && (look.line || (mesh.stretch ?? 0) > STRETCH_FLAT)) {
      // Lips together under an unsure angry, or pulled straight out: flat.
      openMouth.visible = false;
      mouth.visible = false;
      mouthLine.visible = true;
    } else if (mouthSource === "camera") {
      // Lips together: the label's own line (neutral, a smile, a frown), as
      // wide as the real mouth. The camera only decides open or closed.
      openMouth.visible = false;
      mouthLine.visible = false;
      mouth.visible = true;
      mouth.scale.x = damp(mouth.scale.x, look.mouthX * THREE.MathUtils.clamp(meshWide, 0.7, 1.3));
      mouth.scale.y = damp(mouth.scale.y, look.mouthY);
    } else if (look.open > 0) {
      mouth.visible = false;
      mouthLine.visible = false;
      openMouth.visible = true;
      openMouth.scale.set(1.05, look.open, 1);
    } else if (look.line) {
      openMouth.visible = false;
      mouth.visible = false;
      mouthLine.visible = true;
    } else {
      openMouth.visible = false;
      mouthLine.visible = false;
      mouth.visible = true;
      mouth.scale.x = damp(mouth.scale.x, look.mouthX);
      mouth.scale.y = damp(mouth.scale.y, look.mouthY);
    }
  }

  function point(id) {
    return points[pointIndex.get(id)];
  }

  function placeBone(bone) {
    // Cartoon keeps one spine. Side lines and the hip bar stay on the debug rig.
    if (style === "cartoon" && bone.debugOnly) {
      bone.mesh.visible = false;
      return;
    }
    const a = endpoint(bone.from);
    const b = endpoint(bone.to);
    const delta = scratch.delta.subVectors(b, a);
    const len = delta.length();
    if (len < 0.02 || len > 2.2) {
      bone.mesh.visible = false;
      return;
    }
    bone.mesh.visible = true;
    bone.mesh.position.copy(a).add(b).multiplyScalar(0.5);
    const radius = style === "cartoon" ? bone.stick : bone.radius;
    bone.mesh.scale.set(radius, len, radius);
    delta.multiplyScalar(1 / len);
    if (scratch.up.dot(delta) < -0.999) bone.mesh.quaternion.set(1, 0, 0, 0);
    else bone.mesh.quaternion.setFromUnitVectors(scratch.up, delta);
  }

  function update(state) {
    const dt = Math.min(Math.max(state.dt ?? 0.016, 0), 0.05);
    const follow = 1 - Math.exp(-THREE.MathUtils.lerp(18, 4, state.smoothing ?? 0.35) * dt);
    const world = state.worldLandmarks;
    tracked.clear();

    if (world && world.length >= 25) {
      const nextSigns = deriveSigns(world, signs);
      signs.xSign = nextSigns.xSign;
      signs.ySign = nextSigns.ySign;
      signs.zSign = nextSigns.zSign;
      signs.locked = nextSigns.locked;
    }

    for (let i = 0; i < USED.length; i += 1) {
      const id = USED[i];
      const landmark = world && world[id];
      const target = targets[i];
      if (landmark && (landmark.visibility ?? 1) > 0.45 && signs.locked) {
        const stage = mapToStage(landmark, signs, state.mirror !== false);
        target.set(stage.x, stage.y, stage.z);
        tracked.add(id);
      } else {
        idleVector(id, state.time ?? 0, target);
      }
      points[i].lerp(target, state.snap ? 1 : follow);
    }

    extra.shoulder.copy(point(11)).add(point(12)).multiplyScalar(0.5);
    extra.hip.copy(point(23)).add(point(24)).multiplyScalar(0.5);
    extra.ear.copy(point(7)).add(point(8)).multiplyScalar(0.5);

    const earSpan = point(7).distanceTo(point(8));
    const radius = THREE.MathUtils.clamp(earSpan * 0.95, 0.11, 0.175);
    headRadius = THREE.MathUtils.lerp(headRadius, radius, state.snap ? 1 : follow);
    headPivot.scale.setScalar(headRadius);
    headOutline.scale.setScalar((1.08 + OUTLINE / headRadius) / 1.08);

    // The neck runs from the shoulders to the underside of the head. If the
    // head would cover that gap, lift it along the shoulder-to-ear line.
    const away = scratch.delta.subVectors(extra.ear, extra.shoulder);
    const neckSpan = away.length();
    const neckGap = 0.1;
    if (neckSpan > 1e-4) {
      away.multiplyScalar(1 / neckSpan);
      const centerDist = Math.max(neckSpan, headRadius + neckGap);
      head.position.copy(extra.shoulder).addScaledVector(away, centerDist);
      extra.neck.copy(head.position).addScaledVector(away, -headRadius);
    } else {
      head.position.copy(extra.ear);
      extra.neck.copy(extra.shoulder);
    }

    for (const bone of bones) placeBone(bone);
    placeHands(state, follow);
    for (const joint of joints) {
      joint.mesh.position.copy(point(joint.id));
      joint.mesh.visible = style === "debug";
    }
    for (const cap of caps) {
      cap.mesh.visible = style === "cartoon";
      cap.mesh.position.copy(endpoint(cap.at));
      cap.mesh.scale.setScalar(STICK);
    }
    debugHead.visible = style === "debug";
    cartoonHead.visible = style === "cartoon";

    // The face mesh gives the steadiest head pose, so the head can follow it
    // faster than the body. Without a face, fall back to the ears and nose.
    let axes = null;
    let headFollow = follow;
    const face = state.face;
    if (face && signs.locked) {
      const mirror = state.mirror !== false;
      const at = (p) => {
        const stage = mapToStage(p, signs, mirror);
        return [stage.x, stage.y, stage.z];
      };
      axes = meshAxes(at(face.left), at(face.right), at(face.chin), at(face.forehead), at(face.nose));
      if (axes) headFollow = 1 - Math.exp(-THREE.MathUtils.lerp(30, 9, state.smoothing ?? 0.35) * dt);
    }
    if (!axes) {
      axes = faceAxes(
        [point(7).x, point(7).y, point(7).z],
        [point(8).x, point(8).y, point(8).z],
        [point(0).x, point(0).y, point(0).z],
      );
    }
    if (axes) {
      scratch.x.set(axes.right[0], axes.right[1], axes.right[2]);
      scratch.y.set(axes.up[0], axes.up[1], axes.up[2]);
      scratch.z.set(axes.face[0], axes.face[1], axes.face[2]);
      scratch.basis.makeBasis(scratch.x, scratch.y, scratch.z);
      scratch.aim.setFromRotationMatrix(scratch.basis);
      if (state.snap) head.quaternion.copy(scratch.aim);
      else head.quaternion.slerp(scratch.aim, headFollow);
    }

    updateFace(state);
    root.updateMatrixWorld(true);
  }

  function placeHands(state, follow) {
    const mirror = state.mirror !== false;
    for (const hand of Object.values(hands)) {
      const wristId = hand.side === "left" ? 15 : 16;
      const wrist = point(wristId);
      const raw = hand.side === "left" ? state.leftHand : state.rightHand;
      const live = raw && raw.length >= 21 && signs.locked && tracked.has(wristId);
      const xFlip = hand.side === "left" ? -1 : 1;
      if (live) {
        const origin = raw[0];
        for (let i = 0; i < 21; i += 1) {
          const landmark = raw[i];
          const stage = mapToStage({
            x: landmark.x - origin.x,
            y: landmark.y - origin.y,
            z: landmark.z - origin.z,
          }, signs, mirror);
          hand.targets[i].set(wrist.x + stage.x, wrist.y + stage.y, wrist.z + stage.z);
        }
      } else {
        for (let i = 0; i < 21; i += 1) {
          const rest = HAND_REST[i];
          hand.targets[i].set(wrist.x + rest[0] * xFlip, wrist.y + rest[1], wrist.z + rest[2]);
        }
      }
      for (let i = 0; i < 21; i += 1) {
        hand.points[i].lerp(hand.targets[i], state.snap ? 1 : follow);
      }
      const radius = style === "cartoon" ? HAND : 0.012;
      for (const bone of hand.bones) {
        const a = hand.points[bone.from];
        const b = hand.points[bone.to];
        const delta = scratch.delta.subVectors(b, a);
        const len = delta.length();
        if (len < 0.008 || len > 0.35) {
          bone.mesh.visible = false;
          continue;
        }
        bone.mesh.visible = true;
        bone.mesh.position.copy(a).add(b).multiplyScalar(0.5);
        bone.mesh.scale.set(radius, len, radius);
        delta.multiplyScalar(1 / len);
        if (scratch.up.dot(delta) < -0.999) bone.mesh.quaternion.set(1, 0, 0, 0);
        else bone.mesh.quaternion.setFromUnitVectors(scratch.up, delta);
      }
      for (const cap of hand.caps) {
        cap.mesh.visible = style === "cartoon";
        cap.mesh.position.copy(hand.points[cap.index]);
        cap.mesh.scale.setScalar(HAND);
      }
    }
  }

  setStyle("cartoon");
  // Seed the rest pose so the first painted frame is a person, not a dot.
  update({ worldLandmarks: null, mirror: true, smoothing: 0, time: 0, dt: 1, snap: true });

  return { root, update, get mouthSource() { return mouthSource; }, setStyle, setOutline, outlineMaterial, bones, joints, caps, points, pointIndex, head, noseNub, extra, hands };
}

export function runRigSelfTest() {
  const errors = [];
  const check = (ok, message) => {
    if (!ok) errors.push(message);
  };

  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 20);
  camera.position.set(0, 1.2, 2);
  camera.lookAt(0, 1.2, 0);
  camera.updateMatrixWorld(true);
  const forward = new THREE.Vector3();
  camera.getWorldDirection(forward);
  const screenRight = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
  check(forward.z < -0.9, `default camera does not look toward −Z (${forward.z.toFixed(2)})`);
  check(screenRight.x > 0.9, `screen right is not +X with the camera on +Z (${screenRight.x.toFixed(2)})`);

  const figure = createStickFigure();
  const lm = (x, y, z) => ({ x, y, z, visibility: 1 });
  const hidden = () => ({ x: 0, y: 0, z: 0, visibility: 0 });
  const world = Array.from({ length: 33 }, hidden);
  // Nose is mostly to the figure's right, slightly toward the camera,
  // so a head stuck on identity (+Z) fails the nub check below.
  world[0] = lm(0.12, 0.6, 0.04);
  world[7] = lm(-0.0253, 0.6, 0.0759);
  world[8] = lm(0.0253, 0.6, -0.0759);
  world[11] = lm(-0.2, 0.4, 0);
  world[12] = lm(0.2, 0.4, 0);
  world[13] = lm(-0.35, 0.2, 0);
  world[14] = lm(0.35, 0.2, 0);
  world[15] = lm(-0.42, 0.05, 0);
  world[16] = lm(0.42, 0.05, 0);
  world[23] = lm(-0.1, 0, 0);
  world[24] = lm(0.1, 0, 0);

  for (let i = 0; i < 50; i += 1) {
    figure.update({ worldLandmarks: world, mirror: true, smoothing: 0, time: 0, dt: 0.05, snap: true });
  }

  const at = (id) => figure.points[figure.pointIndex.get(id)];
  check(at(11).x < at(12).x, "rig placed the person's left shoulder on the right");
  check(at(0).y > at(11).y, "rig placed the nose below the shoulders");
  check(at(0).z > at(11).z, "rig placed the nose behind the shoulders");

  const upperArm = figure.bones.find((bone) => bone.from[1] === 11 && bone.to[1] === 13);
  const boneDir = new THREE.Vector3(0, 1, 0).applyQuaternion(upperArm.mesh.quaternion);
  const expected = at(13).clone().sub(at(11)).normalize();
  check(boneDir.dot(expected) > 0.99, `upper arm cylinder does not follow the joints (${boneDir.dot(expected).toFixed(2)})`);

  const earMid = at(7).clone().add(at(8)).multiplyScalar(0.5);
  const oracle = at(0).clone().sub(earMid).normalize();
  const nubWorld = new THREE.Vector3();
  const headWorld = new THREE.Vector3();
  figure.noseNub.getWorldPosition(nubWorld);
  figure.head.getWorldPosition(headWorld);
  const nubDir = nubWorld.sub(headWorld).normalize();
  const facing = nubDir.dot(oracle);
  check(facing > 0.75, `nose nub does not point at the nose landmark (${facing.toFixed(2)})`);

  // A face mesh overrides the ears. This world is already in stage axes, so
  // the signs are all +1. The face turns 45° toward −X, the other way from the
  // ears above, so a rig still steering by the ears fails.
  const meshFace = {
    left: { x: -0.707, y: 0, z: -0.707 },
    right: { x: 0.707, y: 0, z: 0.707 },
    chin: { x: 0, y: -1, z: 0 },
    forehead: { x: 0, y: 1, z: 0 },
    nose: { x: -0.707, y: 0, z: 0.707 },
  };
  figure.update({ worldLandmarks: world, face: meshFace, mirror: true, smoothing: 0, time: 0, dt: 0.05, snap: true });
  figure.noseNub.getWorldPosition(nubWorld);
  figure.head.getWorldPosition(headWorld);
  const meshFacing = nubWorld.sub(headWorld).normalize().dot(new THREE.Vector3(-0.707, 0, 0.707));
  check(meshFacing > 0.75, `nose nub does not follow the face mesh (${meshFacing.toFixed(2)})`);

  const eye = figure.head.getObjectByName("eye-left");
  const mouthMesh = figure.head.getObjectByName("mouth");
  check(eye && eye.position.z > 0.8 && eye.position.x < 0, "cartoon eye is not on the left of the face");
  check(eye.scale.y > eye.scale.x * 1.5, "eyes are not vertical ovals");
  const mouthPos = mouthMesh.geometry.attributes.position;
  let centerY = Infinity;
  let cornerY = -Infinity;
  for (let i = 0; i < mouthPos.count; i += 1) {
    const x = mouthPos.getX(i);
    const y = mouthPos.getY(i);
    if (Math.abs(x) < 0.08) centerY = Math.min(centerY, y);
    if (Math.abs(x) > 0.28) cornerY = Math.max(cornerY, y);
  }
  check(centerY < cornerY - 0.08, `mouth is not a smile (center ${centerY.toFixed(2)}, corners ${cornerY.toFixed(2)})`);
  figure.update({ worldLandmarks: null, mirror: true, smoothing: 0, time: 0, dt: 0.05, snap: true, talking: false });
  check(figure.head.getObjectByName("mouth").visible === true, "rest mouth is hidden");
  // sin(12 * π/24) = sin(π/2) = 1, so this frame is fully open.
  figure.update({ worldLandmarks: null, mirror: true, smoothing: 0, time: Math.PI / 24, dt: 0.05, snap: true, talking: true });
  const openMouth = figure.head.getObjectByName("mouth-open");
  check(openMouth && openMouth.visible && openMouth.scale.y > 0.55 && openMouth.scale.y < 0.95, "speaking mouth opens the wrong amount");
  check(openMouth.getObjectByName("mouth-fill") instanceof THREE.Mesh, "open mouth has no black fill");
  figure.update({ worldLandmarks: null, mirror: true, smoothing: 0, time: 0, dt: 1, snap: true, talking: false });
  figure.update({ worldLandmarks: null, mirror: true, smoothing: 0, time: 0, dt: 1, snap: true, talking: false, expression: "sad" });
  check(Math.abs(eye.rotation.z) < 0.08, "sad eyes are tilted");
  check(eye.scale.y > eye.scale.x, "sad eyes are not still vertical ovals");
  check(mouthMesh.visible === true && mouthMesh.scale.y < 0, "sad mouth is not a frown");
  check(figure.head.getObjectByName("brow-left").visible === false, "sad is drawing angry brows");
  check(figure.head.getObjectByName("under-left").visible === true, "sad eyes are not the happy cut");
  figure.update({ worldLandmarks: null, mirror: true, smoothing: 0, time: 0, dt: 1, snap: true, talking: false, expression: "angry" });
  check(eye.scale.y > eye.scale.x * 1.5, "angry eyes lost the vertical oval");
  check(Math.abs(eye.rotation.z) < 0.08, "angry eyes are rotated instead of cut");
  check(figure.head.getObjectByName("brow-left").visible === true, "angry brows are missing");
  check(figure.head.getObjectByName("under-left").visible === false, "angry is covering the bottom of the eyes");
  const mouthLine = figure.head.getObjectByName("mouth-line");
  const brow = figure.head.getObjectByName("brow-left");
  const browDepth = brow.geometry.parameters.depth;
  check(brow.position.z - browDepth / 2 < -0.2, "angry brow does not reach into the face");
  check(brow.position.z + browDepth / 2 > 0.15, "angry brow does not cover the front of the eye");
  check(mouthLine.visible === true && mouthMesh.visible === false, "angry mouth is not the straight bar");
  check(mouthLine.geometry.parameters.width > 0.6, "angry mouth shrank");
  figure.update({ worldLandmarks: null, mirror: true, smoothing: 0, time: 0, dt: 1, snap: true, talking: false, expression: "happy" });
  check(eye.scale.y > eye.scale.x * 1.5, "happy eyes are not vertical ovals");
  check(figure.head.getObjectByName("under-left").visible === true, "happy eyes are not cut from below");
  check(figure.head.getObjectByName("brow-left").visible === false, "happy is drawing angry brows");
  figure.update({ worldLandmarks: null, mirror: true, smoothing: 0, time: 0, dt: 1, snap: true, talking: false, expression: "surprised" });
  check(eye.scale.y > 1.8 && eye.scale.x < 0.9, "surprised eyes did not get taller");
  check(figure.head.getObjectByName("brow-left").visible === false, "surprised eyes are still cut");
  figure.update({ worldLandmarks: null, mirror: true, smoothing: 0, time: 0, dt: 1, snap: true, talking: false, expression: "neutral", blink: 1 });
  check(eye.scale.x > 0.5, "closed eyes lost their width");
  const blinkLineMesh = figure.head.getObjectByName("blink-left");
  check(blinkLineMesh.visible === true && blinkLineMesh.scale.y > 0.9, "closed eyes are not a line");
  figure.update({ worldLandmarks: null, mirror: true, smoothing: 0, time: 0, dt: 1, snap: true, talking: false, expression: "surprised" });
  check(openMouth.visible && openMouth.scale.y < 0.55, "surprise does not hold a small open mouth");
  figure.update({ worldLandmarks: null, mirror: true, smoothing: 0, time: Math.PI / 24, dt: 1, snap: true, talking: true, expression: "surprised" });
  check(openMouth.scale.y > 0.55, "speech did not take the mouth back from surprise");
  // Mouth priority: speech, then a sure expression, then the camera's mouth.
  const wideOpen = { open: 0.8, wide: 1 };
  const base = { worldLandmarks: null, mirror: true, smoothing: 0, dt: 1, snap: true };
  figure.update({ ...base, time: 0, talking: false, expression: "neutral", mouth: wideOpen });
  check(figure.mouthSource === "camera" && openMouth.visible && openMouth.scale.y > 0.6,
    "a neutral face does not open the mouth the camera sees");
  figure.update({ ...base, time: 0, talking: false, expression: "neutral", mouth: { open: 0, wide: 1 } });
  check(figure.mouthSource === "camera" && !openMouth.visible && mouthMesh.visible, "closed lips on camera did not close the mouth");
  figure.update({ ...base, time: 0, talking: false, expression: "happy", expressionScore: 0.38, mouth: wideOpen });
  check(figure.mouthSource === "camera" && openMouth.visible, "an unsure smile took the mouth from the camera");
  figure.update({ ...base, time: 0, talking: false, expression: "happy", expressionScore: 0.7, mouth: wideOpen });
  check(figure.mouthSource === "expression" && !openMouth.visible && mouthMesh.scale.y > 1.5,
    "a sure smile did not take the mouth from the camera");
  figure.update({ ...base, time: Math.PI / 24, talking: true, expression: "happy", expressionScore: 0.7, mouth: wideOpen });
  check(figure.mouthSource === "speech", "speech did not take the mouth from a sure expression");
  figure.update({ ...base, time: 0, talking: false, expression: "angry", expressionScore: 0.4, mouth: { open: 0, wide: 1 } });
  check(figure.mouthSource === "camera" && mouthLine.visible && !mouthMesh.visible, "an unsure angry with lips together is not flat");
  figure.update({ ...base, time: 0, talking: false, expression: "angry", expressionScore: 0.4, mouth: wideOpen });
  check(openMouth.visible && !mouthLine.visible, "an unsure angry hid the open mouth the camera sees");
  figure.update({ ...base, time: 0, talking: false, expression: "neutral", mouth: { open: 0, wide: 1.2, stretch: 0.4 } });
  check(mouthLine.visible && !mouthMesh.visible, "a stretched mouth is not flat");
  figure.update({ ...base, time: 0, talking: false, expression: "angry", mouth: null });
  check(figure.mouthSource === "expression" && mouthLine.visible, "an expression with no score lost the mouth");
  figure.update({ ...base, time: 0, talking: false, expression: "neutral", mouth: null });
  check(figure.mouthSource === "rest" && mouthMesh.visible, "no face did not fall back to the rest mouth");

  figure.update({ worldLandmarks: null, mirror: true, smoothing: 0, time: 0, dt: 1, snap: true, talking: false, expression: "neutral" });
  const side =figure.bones.find((bone) => bone.from[1] === 11 && bone.to[1] === 23);
  const hipBar = figure.bones.find((bone) => bone.from[1] === 23 && bone.to[1] === 24);
  const spine = figure.bones.find((bone) => bone.to[1] === "hip");
  check(side && side.mesh.visible === false, "cartoon rig is still drawing the side torso");
  check(hipBar && hipBar.mesh.visible === false, "cartoon rig is still drawing the hip bar");
  check(figure.hands.right.points[12].y < at(16).y - 0.05, "rest pose is missing the right hand");
  check(figure.hands.right.bones.some((bone) => bone.mesh.visible), "hand sticks are hidden");
  const trackedHand = Array.from({ length: 21 }, () => ({ x: 0, y: 0, z: 0, visibility: 1 }));
  trackedHand[12] = { x: 0, y: -0.12, z: 0, visibility: 1 };
  figure.update({ worldLandmarks: world, mirror: true, smoothing: 0, time: 0, dt: 1, snap: true, talking: false, leftHand: trackedHand });
  check(figure.hands.left.points[12].y < at(15).y - 0.08, "tracked hand did not follow the wrist");
  check(upperArm.stick === spine.stick, "cartoon arm thickness does not match the body");
  check(figure.extra.neck.distanceTo(figure.extra.shoulder) > 0.08, "neck collapsed into the head");
  const elbowCap = figure.caps.find((cap) => cap.at[1] === 13);
  check(elbowCap && elbowCap.mesh.visible && Math.abs(elbowCap.mesh.scale.x - upperArm.stick) < 1e-4, "cartoon bends are not capped");
  check(figure.joints[0].mesh.visible === false, "cartoon rig is showing debug joints");
  check(Math.abs(upperArm.mesh.scale.x - upperArm.stick) < 1e-4, "cartoon arm is not using the stick thickness");
  const phones = figure.head.getObjectByName("headphones");
  const band = figure.head.getObjectByName("headphone-band");
  const cupLeft = figure.head.getObjectByName("headphone-left");
  const cupRight = figure.head.getObjectByName("headphone-right");
  check(phones && band && cupLeft && cupRight, "headphones are missing");
  check(cupLeft.position.x < -0.9 && cupRight.position.x > 0.9, "headphone cups are not on the sides of the head");
  check(band.geometry.parameters.radius >= 0.95 && band.geometry.parameters.radius <= 1.05, "headphone band does not sit on the scalp");
  const headRing = figure.head.getObjectByName("head-ink-ring");
  check(band.material.stencilWrite && band.material.stencilZPass === THREE.ReplaceStencilOp
    && headRing.material.stencilFunc === THREE.NotEqualStencilFunc && headRing.renderOrder > band.renderOrder,
    "head ink ring can draw over the headphones (streaks on a turned head)");
  check(!cupLeft.material.stencilWrite, "headphone cups mark the stencil, so a far cup shows past the head");
  const cupInk = figure.head.getObjectByName("headphone-cup-ink");
  check(cupInk && cupInk.material.depthWrite === false && cupInk.material.side === THREE.FrontSide
    && cupInk.renderOrder < cupLeft.renderOrder, "headphone ink is not drawn under the gray, so it cannot outline it over the face");
  const cupRim = figure.head.getObjectByName("headphone-cup-rim");
  check(cupRim && cupRim.material.depthWrite === false && cupRim.renderOrder < cupInk.renderOrder
    && cupRim.geometry.parameters.radiusTop > cupInk.geometry.parameters.radiusTop, "headphone white rim is not drawn outside the ink");
  const armRim = upperArm.mesh.getObjectByName("outline");
  check(armRim && armRim.material.side === THREE.BackSide && armRim.scale.x > 1 && armRim.scale.y === 1, "cartoon arm has no outline rim");
  check(elbowCap.mesh.getObjectByName("outline")?.scale.y > 1, "cartoon bends have no outline rim");
  check(figure.outlineMaterial.visible === true, "cartoon outline is hidden");
  figure.setOutline(false);
  check(figure.outlineMaterial.visible === false, "outline did not turn off");
  check(figure.head.getObjectByName("headphone-cup-rim").material.visible === false, "headphone white rim ignores the Outline toggle");
  figure.setOutline(true);

  figure.setStyle("debug");
  figure.update({ worldLandmarks: world, mirror: true, smoothing: 0, time: 0, dt: 0.05, snap: true });
  check(side.mesh.visible === true, "debug rig lost the side torso");
  check(hipBar.mesh.visible === true, "debug rig lost the hip bar");
  check(elbowCap.mesh.visible === false, "debug rig is showing the cartoon joint caps");
  check(figure.joints[0].mesh.visible === true, "debug rig hid the joints");
  check(figure.head.getObjectByName("debug-head").visible === true, "debug rig hid the joint head");
  check(figure.head.getObjectByName("cartoon-head").visible === false, "debug rig is still showing the cartoon face");
  check(Math.abs(upperArm.mesh.scale.x - upperArm.radius) < 1e-4, "debug arm lost its thickness");
  check(figure.outlineMaterial.visible === false, "debug rig is drawing the cartoon outline");

  return errors;
}
