import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { runExpressionSelfTest } from "./expressions.js";
import { runMappingSelfTest } from "./frame.js";
import { createStickFigure, runRigSelfTest } from "./figure.js";
import { createTracker } from "./tracker.js";

const EDGES = [
  [11, 12],
  [11, 13], [13, 15], [15, 19],
  [12, 14], [14, 16], [16, 20],
  [11, 23], [12, 24], [23, 24],
  [0, 7], [0, 8], [7, 8],
];
const DOTS = [0, 7, 8, 11, 12, 13, 14, 15, 16, 19, 20, 23, 24];

const video = document.querySelector("#cam");
const overlay = document.querySelector("#overlay");
const wrap = document.querySelector("#camera-wrap");
const startButton = document.querySelector("#start");
const mirrorInput = document.querySelector("#mirror");
const rigInput = document.querySelector("#rig");
const smoothInput = document.querySelector("#smooth");
const statusEl = document.querySelector("#status");
const talkEl = document.querySelector("#talk");
const selfTestEl = document.querySelector("#selftest");
const stageCanvas = document.querySelector("#stage");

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
key.position.set(1.6, 3.2, 2.2);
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

function applyRig() {
  const cartoon = rigInput.value !== "debug";
  figure.setStyle(cartoon ? "cartoon" : "debug");
  scene.background.set(cartoon ? 0xf4efe4 : 0x14120e);
  grid.visible = !cartoon;
  ground.visible = !cartoon;
}
if (new URLSearchParams(location.search).get("rig") === "debug") rigInput.value = "debug";
rigInput.addEventListener("change", applyRig);
applyRig();

const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 20);
camera.position.set(0, 1.42, 1.85);
const controls = new OrbitControls(camera, stageCanvas);
controls.target.set(0, 1.28, 0);
controls.enableDamping = true;
controls.enablePan = false;
controls.minDistance = 1;
controls.maxDistance = 4;
controls.minPolarAngle = 0.35;
controls.maxPolarAngle = Math.PI / 2;
controls.update();

const renderer = new THREE.WebGLRenderer({ canvas: stageCanvas, antialias: true });
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));

function resize() {
  const width = stageCanvas.clientWidth;
  const height = stageCanvas.clientHeight;
  if (width === 0 || height === 0) return;
  renderer.setSize(width, height, false);
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
}
resize();
window.addEventListener("resize", resize);

const overlayCtx = overlay.getContext("2d");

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

function speakingNow(time) {
  if (!mic) return false;
  mic.analyser.getByteTimeDomainData(mic.bins);
  let sum = 0;
  for (let i = 0; i < mic.bins.length; i += 1) {
    const sample = (mic.bins[i] - 128) / 128;
    sum += sample * sample;
  }
  const level = Math.sqrt(sum / mic.bins.length);
  if (level > 0.03) {
    mic.speaking = true;
    mic.quietAt = time;
  } else if (time - mic.quietAt > 0.2) {
    mic.speaking = false;
  }
  return mic.speaking;
}

function smoothing() {
  return Number(smoothInput.value) / 100;
}

function setStatus(text) {
  statusEl.textContent = text;
}

async function boot() {
  try {
    tracker = await createTracker();
    startButton.disabled = false;
    const faceNote = tracker.face ? `face ${tracker.face}` : "face model failed";
    setStatus(`Pose model ready (${tracker.model}, ${tracker.delegate}, ${faceNote}). Start the camera.`);
  } catch (error) {
    console.error(error);
    setStatus("Could not load the pose model. Check the network and refresh.");
  }
}

startButton.addEventListener("click", async () => {
  if (cameraOn) {
    for (const track of stream.getTracks()) track.stop();
    video.srcObject = null;
    stream = null;
    cameraOn = false;
    stopMic();
    wrap.classList.remove("live");
    overlayCtx.clearRect(0, 0, overlay.width, overlay.height);
    startButton.textContent = "Start camera";
    setStatus("Camera off. Showing the rest pose.");
    return;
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
  wrap.classList.add("live");
  startButton.textContent = "Stop camera";
  setStatus("Looking for a person…");
});

mirrorInput.addEventListener("change", () => {
  wrap.classList.toggle("mirrored", mirrorInput.checked);
});
wrap.classList.toggle("mirrored", mirrorInput.checked);

function frame(now) {
  const dt = Math.min((now - last) / 1000, 0.05);
  last = now;
  let world = null;
  let expression = "neutral";
  let blink = 0;

  if (cameraOn && tracker) {
    syncOverlaySize();
    let sample = null;
    try {
      sample = tracker.detect(video, now);
    } catch (error) {
      console.error(error);
      setStatus("Pose detection failed on this frame.");
    }
    drawPose(sample?.landmarks ?? null);
    world = sample?.worldLandmarks ?? null;
    expression = sample?.expression ?? "neutral";
    blink = sample?.blink ?? 0;
    if (sample) setStatus(world ? "Tracking the upper body." : "No person in frame.");
  }

  const talking = speakingNow(now / 1000);
  if (cameraOn) {
    const faceLine = `Expression: ${expression}.`;
    if (!mic) talkEl.textContent = `No microphone. ${faceLine}`;
    else if (talking) talkEl.textContent = `Speaking. Eyes stay on ${expression}.`;
    else talkEl.textContent = faceLine;
  }

  figure.update({
    worldLandmarks: world,
    mirror: mirrorInput.checked,
    smoothing: smoothing(),
    time: now / 1000,
    dt,
    talking,
    expression,
    blink,
  });
  controls.update();
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
boot();
