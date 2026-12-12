import * as THREE from "three";
import { MOUTH_MESH, runExpressionSelfTest } from "./expressions.js";
import { HEAD_MESH, runMappingSelfTest } from "./frame.js";
import { createStickFigure, runRigSelfTest } from "./figure.js";

// Settings used to be saved as stick-stage-*. Move them to yapper-* once, so
// the rename keeps the crop, background, voice, volume and toggles.
try {
  for (const name of ["share", "mic-mouth", "voice", "volume", "host"]) {
    const old = localStorage.getItem(`stick-stage-${name}`);
    if (old === null) continue;
    if (localStorage.getItem(`yapper-${name}`) === null) localStorage.setItem(`yapper-${name}`, old);
    localStorage.removeItem(`stick-stage-${name}`);
  }
} catch {
  // Storage blocked: nothing to move.
}

const EDGES = [
  [11, 12],
  [11, 13], [13, 15],
  [12, 14], [14, 16],
  [11, 23], [12, 24], [23, 24],
  [0, 7], [0, 8], [7, 8],
];
const HAND_EDGES = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [0, 9], [9, 10], [10, 11], [11, 12],
  [0, 13], [13, 14], [14, 15], [15, 16],
  [0, 17], [17, 18], [18, 19], [19, 20],
];
const DOTS = [0, 7, 8, 11, 12, 13, 14, 15, 16, 19, 20, 23, 24];

const video = document.querySelector("#cam");
const overlay = document.querySelector("#overlay");
const wrap = document.querySelector("#camera-wrap");
const startButton = document.querySelector("#start");
const mirrorInput = document.querySelector("#mirror");
const micMouthInput = document.querySelector("#mic-mouth");
try {
  micMouthInput.checked = localStorage.getItem("yapper-mic-mouth") !== "off";
} catch {
  // Storage can be blocked. The box still works for this visit.
}
micMouthInput.addEventListener("change", () => {
  try {
    localStorage.setItem("yapper-mic-mouth", micMouthInput.checked ? "on" : "off");
  } catch {
    // Ignore: the choice just isn't remembered.
  }
});
// Camera panel: "both" (camera + points), "points" (points only, with the
// face readout), or "none" (nothing drawn). Tracking runs in all three; "none"
// only saves the overlay drawing, mostly the face mesh's ~2,500 lines a frame.
const VIEW_KEY = "yapper-camera-view";
const cameraViewInput = document.querySelector("#camera-view");
let cameraView = "both";
try {
  const saved = localStorage.getItem(VIEW_KEY);
  // The old Points only checkbox, if this browser still has it.
  const legacy = localStorage.getItem("yapper-points-only") === "on" ? "points" : null;
  if (["both", "points", "none"].includes(saved)) cameraView = saved;
  else if (legacy) cameraView = legacy;
  localStorage.removeItem("yapper-points-only");
} catch {
  // Storage can be blocked. The choice still works for this visit.
}
function setCameraView(view) {
  cameraView = view;
  cameraViewInput.value = view;
  for (const name of ["both", "points", "none"]) wrap.classList.toggle(`view-${name}`, name === view);
  // getContext, not overlayCtx: this first runs before overlayCtx is declared.
  if (view === "none") overlay.getContext("2d").clearRect(0, 0, overlay.width, overlay.height);
}
setCameraView(cameraView);
cameraViewInput.addEventListener("change", () => {
  setCameraView(cameraViewInput.value);
  try {
    localStorage.setItem(VIEW_KEY, cameraView);
  } catch {
    // Ignore: the choice just isn't remembered.
  }
});
const rigInput = document.querySelector("#rig");
const smoothInput = document.querySelector("#smooth");
const statusEl = document.querySelector("#status");
const loadEl = document.querySelector("#model-load");
const loadBar = document.querySelector("#model-load-bar");
const talkEl = document.querySelector("#talk");
const selfTestEl = document.querySelector("#selftest");
const stageCanvas = document.querySelector("#stage");
const stagePane = document.querySelector("#stage-pane");
const stageView = document.querySelector("#stage-view");
const cropBox = document.querySelector("#crop-box");
const fullscreenButton = document.querySelector("#fullscreen");
const bgInput = document.querySelector("#bg");
const outlineInput = document.querySelector("#outline");

let cpuSwitchStarted = false;
let frameErrors = [];
try {
  frameErrors = [...runMappingSelfTest(), ...runExpressionSelfTest(), ...runRigSelfTest()];
} catch (error) {
  frameErrors = [error instanceof Error ? error.message : String(error)];
}
if (frameErrors.length === 0) {
  selfTestEl.textContent = "Frame check passed";
} else {
  selfTestEl.textContent = frameErrors.join(" ");
  selfTestEl.classList.add("fail");
  document.title = "SELFTEST_FAIL";
}

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x14120e);
scene.add(new THREE.HemisphereLight(0xfff4e5, 0x2a241c, 0.9));
const key = new THREE.DirectionalLight(0xfff7ee, 1.35);
key.position.set(1.5, 3.2, 2.2);
scene.add(key);
const fill = new THREE.DirectionalLight(0xc9d7ea, 0.35);
fill.position.set(-2.2, 1.4, -1.2);
scene.add(fill);

const ground = new THREE.Mesh(
  new THREE.CircleGeometry(0.55, 40),
  new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.28, depthWrite: false }),
);
ground.rotation.x = -Math.PI / 2;
ground.position.y = 0.001;
scene.add(ground);
const grid = new THREE.GridHelper(4, 8, 0x3a342c, 0x2a261f);
scene.add(grid);

const figure = createStickFigure();
scene.add(figure.root);

let bgCustom = false;
let crop = { x: 0.08, y: 0.06, w: 0.84, h: 0.88 };
let editorWidth = 1;
let editorHeight = 1;

function defaultBackground() {
  return rigInput.value === "debug" ? "#14120e" : "#f4efe4";
}

function applyBackground(hex) {
  scene.background.set(hex);
  stagePane.style.background = hex;
}

function clampCrop(next) {
  const w = Math.min(1, Math.max(0.12, next.w));
  const h = Math.min(1, Math.max(0.12, next.h));
  return {
    x: Math.min(Math.max(0, next.x), 1 - w),
    y: Math.min(Math.max(0, next.y), 1 - h),
    w,
    h,
  };
}

function paintCrop() {
  cropBox.style.left = `${crop.x * 100}%`;
  cropBox.style.top = `${crop.y * 100}%`;
  cropBox.style.width = `${crop.w * 100}%`;
  cropBox.style.height = `${crop.h * 100}%`;
}

function saveShare() {
  try {
    localStorage.setItem("yapper-share", JSON.stringify({
      bg: bgInput.value,
      bgCustom,
      crop,
      outline: outlineInput.checked,
    }));
  } catch {
    // Private mode can reject storage. The controls still work for this visit.
  }
}

function loadShare() {
  try {
    const saved = JSON.parse(localStorage.getItem("yapper-share") || "null");
    if (!saved) return;
    if (saved.crop) crop = clampCrop(saved.crop);
    if (typeof saved.bgCustom === "boolean") bgCustom = saved.bgCustom;
    if (typeof saved.bg === "string") bgInput.value = saved.bg;
    if (typeof saved.outline === "boolean") outlineInput.checked = saved.outline;
  } catch {
    // Ignore a broken saved value and keep the defaults.
  }
}

function applyRig() {
  const cartoon = rigInput.value !== "debug";
  figure.setStyle(cartoon ? "cartoon" : "debug");
  grid.visible = !cartoon;
  ground.visible = !cartoon;
  if (!bgCustom) bgInput.value = defaultBackground();
  applyBackground(bgInput.value);
}
if (new URLSearchParams(location.search).get("rig") === "debug") rigInput.value = "debug";
rigInput.addEventListener("change", () => {
  applyRig();
  saveShare();
});
loadShare();
applyRig();
figure.setOutline(outlineInput.checked);
paintCrop();

outlineInput.addEventListener("change", () => {
  figure.setOutline(outlineInput.checked);
  saveShare();
});

bgInput.addEventListener("input", () => {
  bgCustom = true;
  applyBackground(bgInput.value);
  saveShare();
});

let cropDrag = null;
cropBox.addEventListener("pointerdown", (event) => {
  const handle = event.target.dataset.handle
    || (event.target.classList.contains("crop-move") ? "move" : "");
  if (!handle) return;
  event.preventDefault();
  event.stopPropagation();
  cropBox.setPointerCapture(event.pointerId);
  cropDrag = {
    handle,
    px: event.clientX,
    py: event.clientY,
    rect: stageView.getBoundingClientRect(),
    start: { ...crop },
  };
});
cropBox.addEventListener("pointermove", (event) => {
  if (!cropDrag) return;
  const dx = (event.clientX - cropDrag.px) / cropDrag.rect.width;
  const dy = (event.clientY - cropDrag.py) / cropDrag.rect.height;
  const next = { ...cropDrag.start };
  const handle = cropDrag.handle;
  if (handle === "move") {
    next.x += dx;
    next.y += dy;
  } else {
    if (handle === "e" || handle === "ne" || handle === "se") next.w += dx;
    if (handle === "s" || handle === "se" || handle === "sw") next.h += dy;
    if (handle === "w" || handle === "nw" || handle === "sw") {
      next.x += dx;
      next.w -= dx;
    }
    if (handle === "n" || handle === "nw" || handle === "ne") {
      next.y += dy;
      next.h -= dy;
    }
  }
  crop = clampCrop(next);
  paintCrop();
});
function endCropDrag(event) {
  if (!cropDrag) return;
  cropDrag = null;
  if (cropBox.hasPointerCapture(event.pointerId)) cropBox.releasePointerCapture(event.pointerId);
  saveShare();
}
cropBox.addEventListener("pointerup", endCropDrag);
cropBox.addEventListener("pointercancel", endCropDrag);

// The crop is drawn as fractions of the editor view, so full screen must render
// with the editor's exact aspect. Window resize events fire during the
// transition, so capture the editor size before asking and keep it until exit.
let enteringFullscreen = false;
fullscreenButton.addEventListener("click", () => {
  if (document.fullscreenElement === stagePane) {
    document.exitFullscreen();
    return;
  }
  if (!enteringFullscreen) {
    resize();
    enteringFullscreen = true;
  }
  stagePane.requestFullscreen().catch((error) => {
    console.error(error);
    enteringFullscreen = false;
    resize();
  });
});
document.addEventListener("fullscreenchange", () => {
  const on = document.fullscreenElement === stagePane;
  fullscreenButton.textContent = on ? "Exit full screen" : "Full screen";
  enteringFullscreen = false;
  resize();
});

const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 20);
camera.position.set(0, 1.6, 1.85);
// Fixed camera looking straight ahead, with no tilt.
camera.lookAt(0, camera.position.y, 0);

// stencil: the head's outline uses it to stay under the headphones (figure.js).
const renderer = new THREE.WebGLRenderer({ canvas: stageCanvas, antialias: true, stencil: true });
renderer.outputColorSpace = THREE.SRGBColorSpace;
const PIXEL_RATIO = Math.min(window.devicePixelRatio || 1, 2);
// Full screen draws at most about a 1080p frame's worth of pixels.
const FULLSCREEN_MAX_PIXELS = 1920 * 1080;
renderer.setPixelRatio(PIXEL_RATIO);

function paintSize(width, height) {
  if (width < 2 || height < 2) return;
  camera.clearViewOffset();
  renderer.setPixelRatio(PIXEL_RATIO);
  renderer.setSize(width, height, false);
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
}

function resetStageView() {
  for (const el of [stageView, stageCanvas]) {
    el.style.left = "";
    el.style.top = "";
    el.style.width = "";
    el.style.height = "";
  }
}

// stageView keeps the whole editor view, scaled so the crop fills the screen
// (most of it hangs off screen). The canvas covers only the crop, and
// setViewOffset renders just that window of the editor's camera, so no pixels
// are drawn outside what is shown and the crop is drawn at screen sharpness.
function layoutFullscreen() {
  const screenW = stagePane.clientWidth;
  const screenH = stagePane.clientHeight;
  const editorW = Math.max(editorWidth, 1);
  const editorH = Math.max(editorHeight, 1);
  const scale = Math.min(screenW / (editorW * crop.w), screenH / (editorH * crop.h));
  const viewW = editorW * scale;
  const viewH = editorH * scale;
  const cropW = crop.w * viewW;
  const cropH = crop.h * viewH;
  if (cropW < 2 || cropH < 2) return;
  stageView.style.width = `${viewW}px`;
  stageView.style.height = `${viewH}px`;
  stageView.style.left = `${(screenW - cropW) / 2 - crop.x * viewW}px`;
  stageView.style.top = `${(screenH - cropH) / 2 - crop.y * viewH}px`;
  stageCanvas.style.left = `${crop.x * viewW}px`;
  stageCanvas.style.top = `${crop.y * viewH}px`;
  stageCanvas.style.width = `${cropW}px`;
  stageCanvas.style.height = `${cropH}px`;
  renderer.setPixelRatio(Math.min(PIXEL_RATIO, Math.sqrt(FULLSCREEN_MAX_PIXELS / (cropW * cropH))));
  renderer.setSize(cropW, cropH, false);
  camera.aspect = editorW / editorH;
  camera.setViewOffset(viewW, viewH, crop.x * viewW, crop.y * viewH, cropW, cropH);
}

function resize() {
  if (document.fullscreenElement === stagePane) {
    layoutFullscreen();
    return;
  }
  if (enteringFullscreen) return;
  resetStageView();
  editorWidth = stageView.clientWidth;
  editorHeight = stageView.clientHeight;
  paintSize(editorWidth, editorHeight);
}
resize();
window.addEventListener("resize", resize);
new ResizeObserver(() => resize()).observe(stagePane);

const overlayCtx = overlay.getContext("2d");

function drawHand(landmarks) {
  if (!landmarks) return;
  const width = overlay.width;
  const height = overlay.height;
  overlayCtx.lineWidth = 3;
  overlayCtx.strokeStyle = "#efe6d6";
  for (const [a, b] of HAND_EDGES) {
    const pa = landmarks[a];
    const pb = landmarks[b];
    if (!pa || !pb) continue;
    overlayCtx.beginPath();
    overlayCtx.moveTo(pa.x * width, pa.y * height);
    overlayCtx.lineTo(pb.x * width, pb.y * height);
    overlayCtx.stroke();
  }
}

// Faint face mesh with the head pose points on top: the eye corners and the
// chin-to-forehead line the head rotation is built from, and the nose tip.
function drawFace(landmarks) {
  if (!landmarks) return;
  const width = overlay.width;
  const height = overlay.height;
  const edges = tracker?.faceEdges;
  if (edges && edges.length) {
    overlayCtx.lineWidth = 1;
    overlayCtx.strokeStyle = "rgba(239, 230, 214, 0.35)";
    overlayCtx.beginPath();
    for (let i = 0; i < edges.length; i += 2) {
      const a = landmarks[edges[i]];
      const b = landmarks[edges[i + 1]];
      if (!a || !b) continue;
      overlayCtx.moveTo(a.x * width, a.y * height);
      overlayCtx.lineTo(b.x * width, b.y * height);
    }
    overlayCtx.stroke();
  } else {
    overlayCtx.fillStyle = "rgba(239, 230, 214, 0.5)";
    for (const p of landmarks) overlayCtx.fillRect(p.x * width - 0.75, p.y * height - 0.75, 1.5, 1.5);
  }

  const at = (index) => {
    const p = landmarks[index];
    return p ? [p.x * width, p.y * height] : null;
  };
  const line = (a, b) => {
    if (!a || !b) return;
    overlayCtx.beginPath();
    overlayCtx.moveTo(a[0], a[1]);
    overlayCtx.lineTo(b[0], b[1]);
    overlayCtx.stroke();
  };
  overlayCtx.lineWidth = 2;
  overlayCtx.strokeStyle = "#e24a2a";
  line(at(HEAD_MESH.left), at(HEAD_MESH.right));
  line(at(HEAD_MESH.chin), at(HEAD_MESH.forehead));
  overlayCtx.strokeStyle = "#f2b84b";
  line(at(MOUTH_MESH.upper), at(MOUTH_MESH.lower));
  line(at(MOUTH_MESH.left), at(MOUTH_MESH.right));
  overlayCtx.fillStyle = "#f2b84b";
  for (const index of Object.values(MOUTH_MESH)) {
    const p = at(index);
    if (!p) continue;
    overlayCtx.beginPath();
    overlayCtx.arc(p[0], p[1], 3, 0, Math.PI * 2);
    overlayCtx.fill();
  }
  overlayCtx.fillStyle = "#e24a2a";
  for (const index of Object.values(HEAD_MESH)) {
    const p = at(index);
    if (!p) continue;
    overlayCtx.beginPath();
    overlayCtx.arc(p[0], p[1], index === HEAD_MESH.nose ? 4.5 : 3.5, 0, Math.PI * 2);
    overlayCtx.fill();
  }
}

// Record: every tracked frame from Record to Stop, downloaded as JSON on Stop,
// so the classifier can be tuned against real faces. Turning the camera off
// also stops and saves.
const recordButton = document.querySelector("#record");
let recording = null;
const round = (n) => (typeof n === "number" ? Math.round(n * 1e4) / 1e4 : n);
const points = (list) => (list ? list.map((p) => [round(p.x), round(p.y), round(p.z), round(p.visibility)]) : null);
const roundAll = (object) => (object ? Object.fromEntries(Object.entries(object).map(([k, v]) => [k, round(v)])) : null);

function recordSample(sample, now) {
  if (!recording) return;
  recording.frames.push({
    t: Math.round(now - recording.started),
    expression: sample?.expression ?? null,
    expressionScore: round(sample?.expressionScore ?? null),
    mouthSource: figure.mouthSource,
    mouth: roundAll(sample?.mouth),
    readout: roundAll(sample?.readout),
    blink: round(sample?.blink ?? null),
    blend: roundAll(sample?.blend),
    aspect: round(sample?.aspect ?? null),
    face: points(sample?.faceImage),
    pose: points(sample?.landmarks),
    poseWorld: points(sample?.worldLandmarks),
  });
}

function finishRecording() {
  if (!recording) return;
  const done = recording;
  recording = null;
  clearInterval(done.timer);
  recordButton.textContent = "Record";
  const stamp = new Date(done.wall).toISOString().slice(0, 19).replace(/[-:]/g, "").replace("T", "-");
  const file = {
    app: "yapper",
    recorded: new Date(done.wall).toISOString(),
    seconds: Math.round((performance.now() - done.started) / 100) / 10,
    mirror: mirrorInput.checked,
    tracker: tracker ? { delegate: tracker.delegate, mode: tracker.mode } : null,
    video: { width: video.videoWidth, height: video.videoHeight },
    notes: "face/pose: [x, y, z, visibility] per landmark, normalized to the image. poseWorld in meters. t in ms.",
    frames: done.frames,
  };
  const url = URL.createObjectURL(new Blob([JSON.stringify(file)], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `yapper-tracking-${stamp}.json`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  // The status line is rewritten every frame, so confirm on the button.
  recordButton.textContent = `Saved ${done.frames.length} frames`;
  setTimeout(() => {
    if (!recording) recordButton.textContent = "Record";
  }, 2500);
}

recordButton.addEventListener("click", () => {
  if (recording) {
    finishRecording();
    return;
  }
  if (!cameraOn) return;
  const started = performance.now();
  recording = { started, wall: Date.now(), frames: [], timer: null };
  const tick = () => {
    const seconds = Math.floor((performance.now() - started) / 1000);
    const clock = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
    recordButton.textContent = `Stop recording ${clock}`;
  };
  tick();
  recording.timer = setInterval(tick, 250);
});

const faceReadout = document.querySelector("#face-readout");
const fixed = (n) => (n === null || n === undefined ? "  —  " : n.toFixed(2));
function showReadout(sample) {
  if (cameraView !== "points") return;
  const r = sample?.readout;
  const text = r
    ? `smile ${fixed(r.smile)} → happy ${fixed(r.happy)}
stretch ${fixed(r.stretch)}  corner ${fixed(r.cornerUp)}%
jaw   ${fixed(r.jaw)}  lift ${fixed(r.lift)}
${sample.expression} (${fixed(sample.expressionScore)})`
    : "no face";
  if (faceReadout.textContent !== text) faceReadout.textContent = text;
}

function drawPose(landmarks) {
  const width = overlay.width;
  const height = overlay.height;
  overlayCtx.clearRect(0, 0, width, height);
  if (!landmarks) return;

  const at = (index) => {
    const landmark = landmarks[index];
    if (!landmark || (landmark.visibility ?? 1) < 0.4) return null;
    return [landmark.x * width, landmark.y * height];
  };

  overlayCtx.lineWidth = 4;
  overlayCtx.lineCap = "round";
  overlayCtx.strokeStyle = "#e24a2a";
  overlayCtx.fillStyle = "#efe6d6";

  for (const [a, b] of EDGES) {
    const pa = at(a);
    const pb = at(b);
    if (!pa || !pb) continue;
    overlayCtx.beginPath();
    overlayCtx.moveTo(pa[0], pa[1]);
    overlayCtx.lineTo(pb[0], pb[1]);
    overlayCtx.stroke();
  }

  const nose = at(0);
  const leftShoulder = at(11);
  const rightShoulder = at(12);
  if (nose && leftShoulder && rightShoulder) {
    overlayCtx.beginPath();
    overlayCtx.moveTo(nose[0], nose[1]);
    overlayCtx.lineTo((leftShoulder[0] + rightShoulder[0]) * 0.5, (leftShoulder[1] + rightShoulder[1]) * 0.5);
    overlayCtx.stroke();
  }

  for (const index of DOTS) {
    const p = at(index);
    if (!p) continue;
    overlayCtx.beginPath();
    overlayCtx.arc(p[0], p[1], index === 0 ? 6 : 5, 0, Math.PI * 2);
    overlayCtx.fill();
  }
}

function syncOverlaySize() {
  const width = video.videoWidth || 640;
  const height = video.videoHeight || 480;
  if (overlay.width !== width) overlay.width = width;
  if (overlay.height !== height) overlay.height = height;
}

let tracker = null;
let stream = null;
let cameraOn = false;
let last = performance.now();
let mic = null;

function stopMic() {
  if (!mic) return;
  mic.ctx.close();
  mic = null;
  talkEl.textContent = "";
}

function startMic(mediaStream) {
  stopMic();
  const audioTracks = mediaStream.getAudioTracks();
  if (audioTracks.length === 0) {
    talkEl.textContent = "No microphone, so the mouth stays closed.";
    return;
  }
  const ctx = new AudioContext();
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 1024;
  const source = ctx.createMediaStreamSource(mediaStream);
  source.connect(analyser);
  mic = { ctx, analyser, bins: new Uint8Array(analyser.fftSize), speaking: false, quietAt: 0 };
  ctx.resume();
  talkEl.textContent = "Mic on. The mouth stays shut until you speak.";
}

function sourceSpeaking(source, time) {
  source.analyser.getByteTimeDomainData(source.bins);
  let sum = 0;
  for (let i = 0; i < source.bins.length; i += 1) {
    const sample = (source.bins[i] - 128) / 128;
    sum += sample * sample;
  }
  const level = Math.sqrt(sum / source.bins.length);
  if (level > 0.03) {
    source.speaking = true;
    source.quietAt = time;
  } else if (time - source.quietAt > 0.2) {
    source.speaking = false;
  }
  return source.speaking;
}

function speakingNow(time) {
  const micTalking = mic && micMouthInput.checked ? sourceSpeaking(mic, time) : false;
  const clipTalking = clip && !audioPlayer.paused ? sourceSpeaking(clip, time) : false;
  const ttsTalking = speechTalking();
  return micTalking || clipTalking || ttsTalking;
}

// Full screen audio bar: type a URL or pick a file, press Enter to play it.
// The clip also drives the mouth, like the microphone does. That needs to read
// the audio samples, which a URL from another site only allows if it sends
// CORS headers. Without them the clip still plays, but the mouth stays still.
const audioBar = document.querySelector("#audio-bar");
const audioSrc = document.querySelector("#audio-src");
const audioPick = document.querySelector("#audio-pick");
const audioFile = document.querySelector("#audio-file");
let audioPlayer = document.querySelector("#audio-player");
let clip = null;
let clipCtx = null;
let pickedUrl = null;
let pickedName = "";

// Each clip gets a new player element: an element routed into Web Audio stays
// routed, and would play a non-CORS clip as silence.
function freshPlayer(sampled) {
  const player = document.createElement("audio");
  player.id = "audio-player";
  player.controls = true;
  if (sampled) player.crossOrigin = "anonymous";
  audioPlayer.pause();
  if ("speechSynthesis" in window) speechSynthesis.cancel();
  audioPlayer.replaceWith(player);
  audioPlayer = player;
  clip = null;
  if (!sampled) return player;
  try {
    clipCtx ??= new AudioContext();
    const analyser = clipCtx.createAnalyser();
    analyser.fftSize = 1024;
    const source = clipCtx.createMediaElementSource(player);
    source.connect(analyser);
    analyser.connect(clipCtx.destination);
    clip = { analyser, bins: new Uint8Array(analyser.fftSize), speaking: false, quietAt: 0 };
  } catch (error) {
    console.warn("Clip lip sync unavailable.", error);
  }
  return player;
}

function playClip(url, sampled = true) {
  audioSrc.classList.remove("bad");
  const player = freshPlayer(sampled);
  player.addEventListener("error", () => {
    if (player !== audioPlayer) return;
    // A URL without CORS fails to load in sampled mode. Play it unsampled.
    if (sampled && !url.startsWith("blob:")) playClip(url, false);
    else audioSrc.classList.add("bad");
  }, { once: true });
  player.src = url;
  player.volume = volume();
  clipCtx?.resume();
  player.play().catch((error) => {
    if (error.name !== "AbortError") console.warn(error);
  });
}

// Anything that is not a link or a picked file is read out with the browser's
// text-to-speech. Its sound cannot be sampled, so the mouth flaps for as long
// as the voice is speaking.
function looksLikeAudioUrl(text) {
  if (/\s/.test(text)) return false;
  if (/^(https?:|blob:|data:)/i.test(text)) return true;
  return /\.(mp3|wav|ogg|oga|m4a|aac|flac|webm|opus)(\?.*)?$/i.test(text);
}

const speech = { active: false };

// Voice picker. Chrome lists voices late (voiceschanged), and the list differs
// per machine and per Chrome profile, so the choice is remembered by name and
// falls back to the default when that voice isn't there.
const voiceSelect = document.querySelector("#voice");
const voiceTest = document.querySelector("#voice-test");
const VOICE_KEY = "yapper-voice";
let savedVoice = "";
try {
  savedVoice = localStorage.getItem(VOICE_KEY) || "";
} catch {
  // Storage blocked: the picker still works for this visit.
}

function listVoices() {
  if (!("speechSynthesis" in window)) {
    voiceSelect.disabled = true;
    voiceTest.disabled = true;
    return;
  }
  const voices = speechSynthesis.getVoices()
    .slice()
    .sort((a, b) => a.lang.localeCompare(b.lang) || a.name.localeCompare(b.name));
  const wanted = voiceSelect.value || savedVoice;
  voiceSelect.replaceChildren(new Option("Default", ""));
  for (const voice of voices) {
    const label = `${voice.name} (${voice.lang})${voice.localService ? "" : " · online"}`;
    voiceSelect.add(new Option(label, voice.voiceURI));
  }
  if (voices.some((voice) => voice.voiceURI === wanted)) voiceSelect.value = wanted;
}

function chosenVoice() {
  if (!voiceSelect.value || !("speechSynthesis" in window)) return null;
  return speechSynthesis.getVoices().find((voice) => voice.voiceURI === voiceSelect.value) ?? null;
}

if ("speechSynthesis" in window) speechSynthesis.addEventListener("voiceschanged", listVoices);
listVoices();
voiceSelect.addEventListener("change", () => {
  savedVoice = voiceSelect.value;
  try {
    localStorage.setItem(VOICE_KEY, savedVoice);
  } catch {
    // Ignore: the choice just isn't remembered.
  }
});
voiceTest.addEventListener("click", () => speak("Hi! This is my voice."));

// One volume for the typed-text voice and for audio clips, remembered.
const volumeInput = document.querySelector("#volume");
const volumeValue = document.querySelector("#volume-value");
const VOLUME_KEY = "yapper-volume";
try {
  const saved = localStorage.getItem(VOLUME_KEY);
  if (saved !== null && Number.isFinite(Number(saved))) volumeInput.value = saved;
} catch {
  // Storage blocked: the slider still works for this visit.
}
function volume() {
  return Number(volumeInput.value) / 100;
}
function showVolume() {
  volumeValue.textContent = `${volumeInput.value}%`;
  audioPlayer.volume = volume();
}
showVolume();
volumeInput.addEventListener("input", showVolume);
volumeInput.addEventListener("change", () => {
  try {
    localStorage.setItem(VOLUME_KEY, volumeInput.value);
  } catch {
    // Ignore: the choice just isn't remembered.
  }
});
function speechTalking() {
  if (!speech.active || !("speechSynthesis" in window)) return false;
  if (!speechSynthesis.speaking || speechSynthesis.paused) return false;
  return true;
}

// Speech bubble over the head, sized to stay inside the crop. Long lines roll
// up like captions: a few lines show at a time, words appear as the voice
// reaches them, and finished lines scroll out the top. Voices that don't report
// word boundaries show the whole text and roll at an estimated reading pace.
const bubble = document.querySelector("#bubble");
const bubbleText = bubble.querySelector(".bubble-text");
const bubbleSaid = bubble.querySelector(".said");
const bubbleMark = bubble.querySelector(".mark");
const bubbleRest = bubble.querySelector(".rest");
const bubbleAnchor = new THREE.Vector3();
const BUBBLE_LINES = 3;
const LINE_HEIGHT = 1.12; // matches .bubble-body line-height
const caption = { startedAt: 0, estimateMs: 1, words: false, done: false };
let bubbleHideTimer = 0;
let bubbleRevealTimer = 0;

function bubbleShow(text) {
  clearTimeout(bubbleHideTimer);
  clearTimeout(bubbleRevealTimer);
  bubbleSaid.textContent = "";
  bubbleRest.textContent = text;
  bubbleText.scrollTop = 0;
  Object.assign(caption, {
    startedAt: performance.now(),
    estimateMs: Math.max(800, (text.length / 15) * 1000),
    words: false,
    done: false,
  });
  // Restart the pop for every new line, even if a bubble is already up.
  bubble.classList.remove("show", "talking");
  void bubble.offsetWidth;
  bubble.classList.add("show", "talking");
}

function bubbleReveal(text, upTo) {
  bubbleSaid.textContent = text.slice(0, upTo);
  bubbleRest.textContent = text.slice(upTo);
}

function bubbleHide(delay) {
  bubble.classList.remove("talking");
  caption.done = true;
  clearTimeout(bubbleHideTimer);
  bubbleHideTimer = setTimeout(() => bubble.classList.remove("show"), delay);
}

// The crop box on screen, clipped to the pane. In full screen the crop fills
// the screen, so the same math gives the visible area there too.
function cropRect() {
  const left = stageView.offsetLeft + crop.x * stageView.offsetWidth;
  const top = stageView.offsetTop + crop.y * stageView.offsetHeight;
  return {
    left: Math.max(0, left),
    top: Math.max(0, top),
    right: Math.min(stagePane.clientWidth, left + crop.w * stageView.offsetWidth),
    bottom: Math.min(stagePane.clientHeight, top + crop.h * stageView.offsetHeight),
  };
}

function scrollCaption(fontPx) {
  const lineH = fontPx * LINE_HEIGHT;
  const visible = Math.max(1, Math.round(bubbleText.clientHeight / lineH));
  const total = Math.max(1, Math.round(bubbleText.scrollHeight / lineH));
  const maxScroll = bubbleText.scrollHeight - bubbleText.clientHeight;
  if (maxScroll <= 1) {
    bubbleText.scrollTop = 0;
    return;
  }
  // The line being spoken sits on the bottom row once the box is full.
  let line;
  if (caption.done) line = total - 1;
  else if (caption.words) line = Math.floor((bubbleMark.offsetTop + 1) / lineH);
  else line = Math.floor(Math.min(1, (performance.now() - caption.startedAt) / caption.estimateMs) * total);
  const target = Math.min(maxScroll, Math.max(0, (line - visible + 1) * lineH));
  const now = bubbleText.scrollTop;
  bubbleText.scrollTop = Math.abs(target - now) < 0.5 ? target : now + (target - now) * 0.2;
}

function placeBubble() {
  if (!bubble.classList.contains("show")) return;
  const area = cropRect();
  const areaW = Math.max(1, area.right - area.left);
  const areaH = Math.max(1, area.bottom - area.top);
  const fontPx = Math.max(16, Math.min(64, areaH * 0.05));
  const lineH = fontPx * LINE_HEIGHT;
  const tail = fontPx * 1.05;
  const chrome = fontPx * 1.05 + 8; // body padding plus border, top and bottom

  figure.head.getWorldPosition(bubbleAnchor);
  bubbleAnchor.y += 0.2;
  // Projected coordinates are relative to what the canvas shows: the whole
  // view normally, only the crop in full screen (setViewOffset).
  bubbleAnchor.project(camera);
  let x = stageView.offsetLeft + stageCanvas.offsetLeft + ((bubbleAnchor.x + 1) / 2) * stageCanvas.offsetWidth;
  let y = stageView.offsetTop + stageCanvas.offsetTop + ((1 - bubbleAnchor.y) / 2) * stageCanvas.offsetHeight;

  // Largest bubble that fits in the crop: up to BUBBLE_LINES lines tall, never
  // wider than most of the crop, and shorter if the head is near the top.
  const roomAbove = y - area.top - tail - chrome - 6;
  const lines = Math.max(1, Math.min(BUBBLE_LINES, Math.floor(roomAbove / lineH), Math.floor((areaH - tail - chrome) / lineH)));
  bubble.style.fontSize = `${fontPx}px`;
  bubble.style.maxWidth = `${Math.min(areaW * 0.8, fontPx * 14)}px`;
  bubbleText.style.maxHeight = `${lines * lineH}px`;
  scrollCaption(fontPx);

  const w = bubble.offsetWidth;
  const h = bubble.offsetHeight;
  x = Math.min(Math.max(x, area.left + w / 2 + 6), area.right - w / 2 - 6);
  y = Math.min(Math.max(y, area.top + h + tail + 6), area.bottom - 6);
  bubble.style.transform = `translate(${x - w / 2}px, ${y - h}px)`;
}

// Both input bars use the same speech queue on this page.
const speechQueue = [];
let currentSpeech = null;

function speak(text, onEvent = () => {}, interrupt = false) {
  const message = { text, onEvent };
  if (interrupt) {
    stopSpeech();
    startSpeech(message);
  } else if (currentSpeech) {
    speechQueue.push(message);
    onEvent("queued");
  } else {
    startSpeech(message);
  }
}

function stopSpeech() {
  if (!currentSpeech) return;
  const { onEvent } = currentSpeech;
  currentSpeech = null;
  speech.active = false;
  speechSynthesis.cancel();
  bubbleHide(0);
  onEvent("interrupted");
}

function cancelMessage() {
  const queued = speechQueue.pop();
  if (queued) queued.onEvent("removed");
  else stopSpeech();
}

function startSpeech(message) {
  const { text, onEvent } = message;
  if (!("speechSynthesis" in window)) {
    audioSrc.classList.add("bad");
    console.warn("This browser has no text-to-speech.");
    onEvent("failed");
    return;
  }
  audioSrc.classList.remove("bad");
  audioPlayer.pause();
  currentSpeech = message;
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.volume = volume();
  const voice = chosenVoice();
  if (voice) {
    utterance.voice = voice;
    utterance.lang = voice.lang;
  }
  const finish = (type) => {
    currentSpeech = null;
    onEvent(type);
    const next = speechQueue.shift();
    if (next) startSpeech(next);
  };
  let sawBoundary = false;
  utterance.onstart = () => {
    if (currentSpeech !== message) return;
    speech.active = true;
    bubbleShow(text);
    bubbleRevealTimer = setTimeout(() => {
      if (!sawBoundary) bubbleReveal(text, text.length);
    }, 700);
    onEvent("started");
  };
  utterance.onboundary = (event) => {
    if (currentSpeech !== message) return;
    if (event.name && event.name !== "word") return;
    sawBoundary = true;
    caption.words = true;
    let end = event.charIndex + (event.charLength || 0);
    if (!event.charLength) {
      const gap = text.slice(event.charIndex).search(/\s/);
      end = gap === -1 ? text.length : event.charIndex + gap;
    }
    bubbleReveal(text, end);
  };
  utterance.onend = () => {
    if (currentSpeech !== message) return;
    speech.active = false;
    bubbleReveal(text, text.length);
    bubbleHide(1800);
    finish("ended");
  };
  utterance.onerror = (event) => {
    if (currentSpeech !== message) return;
    speech.active = false;
    if (event.error === "canceled" || event.error === "interrupted") {
      finish("ended");
      return;
    }
    console.warn("Speech failed:", event.error);
    audioSrc.classList.add("bad");
    bubbleHide(0);
    finish("failed");
  };
  speechSynthesis.speak(utterance);
}

// Link to yapper.exe: it sends lines typed in its overlay, and hears back when
// the voice starts and stops. Retries quietly, so the page also works when
// opened without yapper.exe, which is what serves /ws.
// The button turns the link off and on. Off is remembered, so a page that
// should ignore the overlay stays off after a refresh.
const hostButton = document.querySelector("#host-toggle");
const hostState = document.querySelector("#host-state");
const HOST_KEY = "yapper-host";
let hostWanted = true;
try {
  hostWanted = localStorage.getItem(HOST_KEY) !== "off";
} catch {
  // Storage blocked: connect, and the button still works for this visit.
}
let hostSocket = null;
let hostRetry = 0;

// Without yapper.exe (for example the hosted browser demo) the link never
// opens: say so once, point to the download, and retry less often.
const demoNote = document.querySelector("#demo-note");
let hostEverConnected = false;
let hostFailures = 0;

function showHost(state) {
  const text = {
    connected: "Overlay connected",
    connecting: hostFailures > 0 && !hostEverConnected ? "No yapper.exe (browser demo)" : "Looking for yapper.exe…",
    off: "Overlay disconnected",
  }[state];
  demoNote.hidden = hostEverConnected || hostFailures === 0;
  hostState.textContent = text;
  hostState.dataset.state = state;
  hostButton.textContent = hostWanted ? "Disconnect" : "Connect";
}

function connectStageHost() {
  clearTimeout(hostRetry);
  if (!hostWanted || hostSocket || location.protocol === "file:") return;
  const scheme = location.protocol === "https:" ? "wss:" : "ws:";
  showHost("connecting");
  let socket;
  try {
    socket = new WebSocket(`${scheme}//${location.host}/ws`);
  } catch {
    hostRetry = setTimeout(connectStageHost, 3000);
    return;
  }
  hostSocket = socket;
  const reply = (type, id) => {
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type, id }));
  };
  socket.addEventListener("open", () => {
    hostEverConnected = true;
    hostFailures = 0;
    showHost("connected");
  });
  socket.addEventListener("message", (event) => {
    let message;
    try {
      message = JSON.parse(event.data);
    } catch {
      return;
    }
    if (message.type === "say" && typeof message.text === "string" && message.text.trim()) {
      speak(message.text, (type) => reply(type, message.id), message.interrupt === true);
    } else if (message.type === "cancel") {
      cancelMessage();
    }
  });
  socket.addEventListener("close", () => {
    if (hostSocket === socket) hostSocket = null;
    if (!hostWanted) return;
    hostFailures += 1;
    showHost("connecting");
    // Every 3 s, slowing to 30 s only if yapper.exe has never been seen.
    const delay = hostEverConnected ? 3000 : Math.min(30000, 3000 * hostFailures);
    hostRetry = setTimeout(connectStageHost, delay);
  });
}

function disconnectStageHost() {
  clearTimeout(hostRetry);
  const socket = hostSocket;
  hostSocket = null;
  socket?.close();
  showHost("off");
}

hostButton.addEventListener("click", () => {
  hostWanted = !hostWanted;
  try {
    localStorage.setItem(HOST_KEY, hostWanted ? "on" : "off");
  } catch {
    // Ignore: the choice just isn't remembered.
  }
  if (hostWanted) connectStageHost();
  else disconnectStageHost();
});

if (hostWanted) connectStageHost();
else showHost("off");

audioPick.addEventListener("click", () => audioFile.click());
audioFile.addEventListener("change", () => {
  const file = audioFile.files?.[0];
  if (!file) return;
  if (pickedUrl) URL.revokeObjectURL(pickedUrl);
  pickedUrl = URL.createObjectURL(file);
  pickedName = file.name;
  audioSrc.value = file.name;
  audioFile.value = "";
  audioSrc.focus();
});

audioBar.addEventListener("submit", (event) => {
  event.preventDefault();
  submitAudio();
});

document.addEventListener("keydown", (event) => {
  if (event.defaultPrevented || event.isComposing) return;
  if (event.key === "Escape" && (audioBar.contains(event.target) || document.fullscreenElement === stagePane)) {
    event.preventDefault();
    if (!event.repeat) cancelMessage();
  } else if (event.target === audioSrc && event.key === "Enter" && event.ctrlKey) {
    event.preventDefault();
    if (!event.repeat) submitAudio(true);
  }
});

function submitAudio(interrupt = false) {
  const text = audioSrc.value.trim();
  if (!text) return;
  if (pickedUrl && text === pickedName) {
    playClip(pickedUrl);
  } else if (looksLikeAudioUrl(text)) {
    playClip(new URL(text, location.href).href);
  } else {
    speak(text, undefined, interrupt);
    audioSrc.value = "";
    return;
  }
  audioSrc.blur();
}

let idleTimer = 0;
function wake() {
  stagePane.classList.remove("idle");
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    if (document.fullscreenElement === stagePane && !audioBar.contains(document.activeElement)) {
      stagePane.classList.add("idle");
    }
  }, 2500);
}
stagePane.addEventListener("pointermove", wake);
stagePane.addEventListener("pointerdown", wake);
audioBar.addEventListener("focusout", wake);
document.addEventListener("fullscreenchange", () => {
  wake();
  if (document.fullscreenElement === stagePane) {
    audioSrc.focus();
    // Let the stage handle a tap of Escape before the browser exits fullscreen.
    navigator.keyboard?.lock?.(["Escape"]).catch(() => {});
  } else {
    navigator.keyboard?.unlock?.();
  }
});

function smoothing() {
  return Number(smoothInput.value) / 100;
}

function setStatus(text) {
  if (statusEl.textContent !== text) statusEl.textContent = text;
}

function setTalk(text) {
  if (talkEl.textContent !== text) talkEl.textContent = text;
}

// Holistic is the expensive part, so only run it when the camera has delivered
// a new frame. The display refreshes at 60 Hz or more and the camera at about
// 30, so most render frames reuse the last result.
let lastSample = null;
let lastVideoTime = -1;

// Tracking rate: 0 tracks every new camera frame, otherwise at most this many
// a second. Tracking is the expensive part, so this is the setting that saves
// processing. The rig keeps rendering and smoothing between tracked frames.
const RATE_KEY = "yapper-track-rate";
const trackRateInput = document.querySelector("#track-rate");
let trackRate = 0;
let trackDue = 0;
try {
  const saved = Number(localStorage.getItem(RATE_KEY));
  if ([0, 20, 15, 10].includes(saved)) trackRate = saved;
} catch {
  // Storage can be blocked. The choice still works for this visit.
}
trackRateInput.value = String(trackRate);
trackRateInput.addEventListener("change", () => {
  trackRate = Number(trackRateInput.value) || 0;
  trackDue = 0;
  try {
    localStorage.setItem(RATE_KEY, String(trackRate));
  } catch {
    // Ignore: the choice just isn't remembered.
  }
});
// Camera frames land every ~33 ms, so a fixed gap would round 20 fps down to
// 15. Schedule from the last due time instead: the average comes out right.
// 4 ms of slack absorbs frame timing jitter.
function trackingDue(now) {
  if (!trackRate) return true;
  return now >= trackDue - 4;
}
function trackingSubmitted(now) {
  if (!trackRate) return;
  const interval = 1000 / trackRate;
  trackDue = Math.max(trackDue + interval, now - interval);
}
const perf = { detectMs: 0, detects: 0, renders: 0, since: performance.now(), line: "" };
function notePerf(now) {
  perf.renders += 1;
  const span = now - perf.since;
  if (span < 1000) return;
  const trackFps = Math.round((perf.detects * 1000) / span);
  const renderFps = Math.round((perf.renders * 1000) / span);
  const ms = perf.detects ? Math.round(perf.detectMs / perf.detects) : 0;
  perf.line = tracker && cameraOn
    ? ` ${tracker.delegate} (${tracker.mode}) · tracking ${trackFps} fps (${ms} ms each) · render ${renderFps} fps`
    : "";
  perf.detects = 0;
  perf.detectMs = 0;
  perf.renders = 0;
  perf.since = now;
}

// The tracker (MediaPipe, its WASM, and the Holistic model, together tens of
// MB) is only fetched on the first Start camera click, so opening the page
// costs nothing on devices that only show the rig.
let trackerLoad = null;
function showLoad(fraction) {
  loadEl.hidden = false;
  if (fraction === null) {
    loadEl.classList.add("indeterminate");
    loadEl.removeAttribute("aria-valuenow");
  } else {
    loadEl.classList.remove("indeterminate");
    const percent = Math.round(fraction * 100);
    loadBar.style.width = `${percent}%`;
    loadEl.setAttribute("aria-valuenow", String(percent));
  }
}
function loadTracker() {
  if (tracker) return Promise.resolve(tracker);
  if (!trackerLoad) {
    trackerLoad = (async () => {
      showLoad(0);
      setStatus("Loading the pose model…");
      const { createTracker } = await import("./tracker.js");
      const loaded = await createTracker((progress) => {
        if (progress.stage === "download") {
          showLoad(progress.fraction);
          const mb = (n) => (n / 1e6).toFixed(1);
          setStatus(`Downloading the pose model… ${mb(progress.loaded)} / ${mb(progress.total)} MB`);
        } else {
          showLoad(null);
          setStatus("Starting the pose model…");
        }
      });
      tracker = loaded;
      return loaded;
    })().finally(() => {
      loadEl.hidden = true;
      trackerLoad = null;
    });
  }
  return trackerLoad;
}

startButton.addEventListener("click", async () => {
  if (cameraOn) {
    for (const track of stream.getTracks()) track.stop();
    video.srcObject = null;
    stream = null;
    cameraOn = false;
    finishRecording();
    recordButton.disabled = true;
    lastSample = null;
    lastVideoTime = -1;
    stopMic();
    wrap.classList.remove("live");
    overlayCtx.clearRect(0, 0, overlay.width, overlay.height);
    startButton.textContent = "Start camera";
    setStatus("Camera off. Showing the rest pose.");
    return;
  }

  if (!tracker) {
    startButton.disabled = true;
    try {
      await loadTracker();
    } catch (error) {
      console.error(error);
      setStatus("Could not load the pose model. Check the network and press Start camera to retry.");
      return;
    } finally {
      startButton.disabled = false;
    }
  }

  const videoConstraints = { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 } };
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: videoConstraints,
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
  } catch (error) {
    if (error.name === "NotAllowedError") {
      setStatus("Camera or microphone permission was blocked.");
      return;
    }
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: videoConstraints, audio: false });
    } catch (videoError) {
      setStatus(videoError.name === "NotAllowedError" ? "Camera permission was blocked." : "No camera available.");
      return;
    }
  }

  video.srcObject = stream;
  startMic(stream);
  await video.play();
  cameraOn = true;
  recordButton.disabled = false;
  wrap.classList.add("live");
  startButton.textContent = "Stop camera";
  setStatus(`Pose model ready (${tracker.delegate}). Looking for a person…`);
});

mirrorInput.addEventListener("change", () => {
  wrap.classList.toggle("mirrored", mirrorInput.checked);
});
wrap.classList.toggle("mirrored", mirrorInput.checked);

function frame(now) {
  const dt = Math.min((now - last) / 1000, 0.05);
  last = now;
  let world = null;
  let leftHand = null;
  let rightHand = null;
  let face = null;
  let mouth = null;
  let expressionScore = 0;
  let expression = "neutral";
  let blink = 0;

  if (cameraOn && tracker) {
    if (tracker.gpuBlocked && !cpuSwitchStarted) {
      cpuSwitchStarted = true;
      setStatus("This GPU can't run Holistic. Switching to CPU…");
      tracker.useCpu().then(() => {
        if (cameraOn) setStatus("Holistic model ready (CPU). Looking for a person…");
      }).catch((error) => {
        console.error(error);
        setStatus("Holistic failed on CPU too. Refresh and try again.");
      });
    }
    // The worker tracks one frame at a time. While it is busy the rig keeps
    // rendering with the last result, and the newest camera frame goes next.
    if (video.readyState >= 2 && video.currentTime !== lastVideoTime && !tracker.busy && trackingDue(now)) {
      try {
        if (tracker.submit(video, now)) {
          lastVideoTime = video.currentTime;
          trackingSubmitted(now);
        }
      } catch (error) {
        console.error(error);
        setStatus("Pose detection failed on this frame.");
      }
    }
    const fresh = tracker.take();
    if (fresh !== undefined) {
      lastSample = fresh;
      perf.detectMs += tracker.lastMs;
      perf.detects += 1;
      syncOverlaySize();
      if (cameraView !== "none") {
        drawPose(fresh?.landmarks ?? null);
        drawHand(fresh?.leftHandImage);
        drawHand(fresh?.rightHandImage);
        drawFace(fresh?.faceImage);
        showReadout(fresh);
      }
      recordSample(fresh, now);
    }
    const sample = lastSample;
    world = sample?.worldLandmarks ?? null;
    leftHand = sample?.leftHand ?? null;
    rightHand = sample?.rightHand ?? null;
    face = sample?.face ?? null;
    mouth = sample?.mouth ?? null;
    expressionScore = sample?.expressionScore ?? 0;
    expression = sample?.expression ?? "neutral";
    blink = sample?.blink ?? 0;
    if (sample) setStatus((world ? "Tracking the upper body." : "No person in frame.") + perf.line);
  }

  const talking = speakingNow(now / 1000);
  if (cameraOn) {
    // Last frame's mouth owner: the rig updates below, a frame behind is fine for text.
    const owner = { speech: "speech", expression: expression, camera: "camera", rest: expression }[figure.mouthSource] ?? expression;
    const faceLine = `Expression: ${expression}. Mouth: ${owner}.`;
    if (!mic) setTalk(`No microphone. ${faceLine}`);
    else if (!micMouthInput.checked && !talking) setTalk(`Mic ignored for the mouth. ${faceLine}`);
    else if (talking) setTalk(`Speaking. Eyes stay on ${expression}.`);
    else setTalk(faceLine);
  }

  figure.update({
    worldLandmarks: world,
    leftHand,
    rightHand,
    face,
    mouth,
    expressionScore,
    mirror: mirrorInput.checked,
    smoothing: smoothing(),
    time: now / 1000,
    dt,
    talking,
    expression,
    blink,
  });
  renderer.render(scene, camera);
  placeBubble();
}

// Chrome pauses requestAnimationFrame when the tab is hidden or the window is
// minimized or covered, and throttles main-thread timers to about once a second.
// Timers inside a worker are not throttled, so a worker tick keeps the tracker
// and the rig running whenever animation frames stop arriving.
const BACKGROUND_FPS = 30;
// Tracking updates about 30 times a second, so drawing faster than 60 on a
// 120/144 Hz screen only takes GPU time away from the tracker.
const MAX_FPS = 60;
const FRAME_MS = 1000 / MAX_FPS;
let lastFrameAt = 0;
let nextFrameAt = 0;
function runFrame(now) {
  lastFrameAt = now;
  frame(now);
  notePerf(now);
}
function animationLoop(now) {
  requestAnimationFrame(animationLoop);
  // 1 ms of slack so a 60 Hz screen, whose frames jitter, never drops one.
  if (now < nextFrameAt - 1) return;
  nextFrameAt = Math.max(nextFrameAt + FRAME_MS, now);
  runFrame(now);
}
requestAnimationFrame(animationLoop);

const tickWorker = new Worker(URL.createObjectURL(new Blob(
  [`setInterval(() => postMessage(0), ${Math.round(1000 / BACKGROUND_FPS)});`],
  { type: "text/javascript" },
)));
tickWorker.onmessage = () => {
  const now = performance.now();
  if (now - lastFrameAt > 1500 / BACKGROUND_FPS) runFrame(now);
};

