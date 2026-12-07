import {
  FaceLandmarker,
  FilesetResolver,
  HolisticLandmarker,
} from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.2.3/vision_bundle.mjs";
import { blinkAmount, classifyExpression, expressionConfidence, mouthShape, smileReadout } from "./expressions.js";
import { headPoints } from "./frame.js";

// Face mesh triangle edges as flat index pairs, for drawing the overlay.
export const FACE_EDGES = Uint16Array.from(
  (FaceLandmarker.FACE_LANDMARKS_TESSELATION ?? []).flatMap((edge) => [edge.start, edge.end]),
);

// 1.2.0 and later keep pose, face, and hands on the GPU. Only the blendshape
// scores run on the CPU. 0.10.x aborted the whole Holistic graph instead.
const WASM = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.2.3/wasm";
const HOLISTIC_MODEL =
  "https://storage.googleapis.com/mediapipe-models/holistic_landmarker/holistic_landmarker/float16/1/holistic_landmarker.task";

// Both trackers share one interface:
//   submit(video, now)  start tracking the current camera frame; false if busy
//   take()              undefined if nothing new, else the latest sample or null
//   delegate, gpuBlocked, useCpu(), mode

// Rough sizes, used for the progress bar when a server sends no Content-Length
// (or sends the compressed length).
const SIZE_GUESS = { wasm: 11e6, model: 14e6 };

// Width of the frame handed to the tracker. Pose runs at 256 px inside the
// model; hands and face crop from this image, so too small hurts the fingers.
// Try 320 if tracking is still the bottleneck and hands hold up.
const TRACK_WIDTH = 480;

// Streams a URL into memory and reports bytes as they arrive.
async function download(url, onBytes) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  const header = Number(response.headers.get("content-length")) || 0;
  const encoded = response.headers.get("content-encoding");
  const total = header && !encoded ? header : 0;
  if (!response.body) {
    const buffer = new Uint8Array(await response.arrayBuffer());
    onBytes(buffer.length, buffer.length);
    return buffer;
  }
  const reader = response.body.getReader();
  const chunks = [];
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.length;
    onBytes(loaded, total);
  }
  const buffer = new Uint8Array(loaded);
  let offset = 0;
  for (const chunk of chunks) {
    buffer.set(chunk, offset);
    offset += chunk.length;
  }
  onBytes(loaded, loaded);
  return buffer;
}

// Downloads the WASM runtime and the Holistic model with progress. The WASM
// fetch only warms the HTTP cache, so the library's own fetch of the same URL
// is instant. The model bytes are handed to MediaPipe directly.
async function downloadAssets(onProgress) {
  const fileset = await FilesetResolver.forVisionTasks(WASM);
  const parts = {
    wasm: { loaded: 0, total: 0 },
    model: { loaded: 0, total: 0 },
  };
  const report = () => {
    let loaded = 0;
    let total = 0;
    for (const [key, part] of Object.entries(parts)) {
      const size = part.total || Math.max(SIZE_GUESS[key], part.loaded);
      loaded += Math.min(part.loaded, size);
      total += size;
    }
    onProgress?.({ stage: "download", loaded, total, fraction: total ? loaded / total : 0 });
  };
  const track = (key) => (loaded, total) => {
    parts[key].loaded = loaded;
    parts[key].total = total;
    report();
  };
  report();
  const [, model] = await Promise.all([
    download(fileset.wasmBinaryPath, track("wasm")),
    download(HOLISTIC_MODEL, track("model")),
  ]);
  return { fileset, model };
}

function finishSample(raw, state) {
  if (!raw) return null;
  const blend = raw.blend;
  // The mouth's shape tells a laugh from a yawn, so measure it first.
  const mouth = raw.faceImage ? mouthShape(raw.faceImage, raw.aspect || 1) : null;
  // The rig draws a stretched mouth flat.
  if (mouth && blend) mouth.stretch = ((blend.mouthStretchLeft ?? 0) + (blend.mouthStretchRight ?? 0)) / 2;
  state.expression = blend ? classifyExpression(blend, state.expression, mouth) : "neutral";
  return {
    landmarks: raw.landmarks,
    worldLandmarks: raw.worldLandmarks,
    leftHand: raw.leftHand,
    rightHand: raw.rightHand,
    leftHandImage: raw.leftHandImage,
    rightHandImage: raw.rightHandImage,
    faceImage: raw.faceImage,
    face: raw.faceImage ? headPoints(raw.faceImage, raw.aspect || 1) : null,
    expression: state.expression,
    expressionScore: expressionConfidence(blend, state.expression, mouth),
    mouth,
    readout: blend ? smileReadout(blend, mouth) : null,
    blend: blend ?? null,
    aspect: raw.aspect || 1,
    blink: blend ? blinkAmount(blend) : 0,
  };
}

function createWorkerTracker(model) {
  const worker = new Worker(new URL("./track-worker.js", import.meta.url));
  const state = { expression: "neutral" };
  let delegate = "GPU";
  let busy = false;
  let pending;
  let pendingMs = 0;
  let switching = null;
  let settle = null;

  const tracker = {
    mode: "worker",
    faceEdges: FACE_EDGES,
    get delegate() {
      return delegate;
    },
    get busy() {
      return busy;
    },
    gpuBlocked: false,
    lastMs: 0,
    submit(video, now) {
      if (busy || switching || tracker.gpuBlocked) return false;
      if (video.readyState < 2 || video.videoWidth === 0) return false;
      busy = true;
      // Shrink on the way out: less to copy into the worker and upload to the
      // GPU. Normalized landmarks are fractions of the image and world
      // landmarks are in meters, so neither depends on this size.
      const scale = Math.min(1, TRACK_WIDTH / video.videoWidth);
      createImageBitmap(video, {
        resizeWidth: Math.round(video.videoWidth * scale),
        resizeHeight: Math.round(video.videoHeight * scale),
        resizeQuality: "medium",
      }).then((bitmap) => {
        worker.postMessage({ type: "frame", bitmap, timestamp: now }, [bitmap]);
      }).catch((error) => {
        busy = false;
        console.warn(error);
      });
      return true;
    },
    take() {
      const value = pending;
      pending = undefined;
      if (value !== undefined) tracker.lastMs = pendingMs;
      return value;
    },
    useCpu() {
      if (delegate === "CPU") return Promise.resolve();
      if (switching) return switching;
      switching = new Promise((resolve, reject) => {
        settle = { resolve, reject };
        worker.postMessage({ type: "useCpu" });
      }).finally(() => {
        switching = null;
      });
      return switching;
    },
  };

  const ready = new Promise((resolve, reject) => {
    settle = { resolve, reject };
  });

  worker.onmessage = ({ data }) => {
    if (data.type === "ready") {
      delegate = data.delegate;
      tracker.gpuBlocked = false;
      busy = false;
      settle?.resolve(tracker);
      settle = null;
    } else if (data.type === "failed") {
      settle?.reject(new Error(data.message));
      settle = null;
    } else if (data.type === "result") {
      busy = false;
      pendingMs = data.ms;
      pending = finishSample(data.sample, state);
    } else if (data.type === "gpuBlocked") {
      console.warn(data.message);
      tracker.gpuBlocked = true;
      busy = false;
    } else if (data.type === "frameError") {
      console.error(data.message);
      busy = false;
      pending = null;
    }
  };
  worker.onerror = (event) => {
    event.preventDefault();
    settle?.reject(new Error(event.message || "Tracking worker failed to load."));
    settle = null;
  };

  // Copied, not transferred, so the main-thread fallback can still use it.
  worker.postMessage({ type: "init", model });
  return ready.catch((error) => {
    worker.terminate();
    throw error;
  });
}

function holisticOptions(model, delegate) {
  return {
    baseOptions: { modelAssetBuffer: model, delegate },
    runningMode: "VIDEO",
    minFaceDetectionConfidence: 0.5,
    minFacePresenceConfidence: 0.5,
    minPoseDetectionConfidence: 0.5,
    minPosePresenceConfidence: 0.5,
    minHandLandmarksConfidence: 0.5,
    outputFaceBlendshapes: true,
  };
}

function asLandmarkList(value) {
  if (!Array.isArray(value) || value.length === 0) return null;
  if (typeof value[0]?.x === "number") return value;
  if (Array.isArray(value[0]) && typeof value[0][0]?.x === "number") return value[0];
  return null;
}

function blendMap(result) {
  const raw = result?.faceBlendshapes;
  const categories = raw?.categories
    || raw?.[0]?.categories
    || (Array.isArray(raw) && raw[0]?.categoryName ? raw : null);
  if (!categories) return null;
  const blend = {};
  for (const category of categories) blend[category.categoryName] = category.score;
  return blend;
}

// Fallback when the worker cannot start: tracking blocks the main thread.
async function createMainThreadTracker(vision, model) {
  let current = null;
  let lastError;
  for (const delegate of ["GPU", "CPU"]) {
    try {
      current = { landmarker: await HolisticLandmarker.createFromOptions(vision, holisticOptions(model, delegate)), delegate };
      break;
    } catch (error) {
      lastError = error;
    }
  }
  if (!current) throw lastError;

  const state = { expression: "neutral" };
  let lastTimestamp = -1;
  let switching = null;
  let pending;

  const tracker = {
    mode: "main thread",
    faceEdges: FACE_EDGES,
    get delegate() {
      return current.delegate;
    },
    busy: false,
    gpuBlocked: false,
    lastMs: 0,
    submit(video, now) {
      if (tracker.gpuBlocked || switching) return false;
      if (video.readyState < 2 || video.videoWidth === 0) return false;
      let timestamp = Math.round(now);
      if (timestamp <= lastTimestamp) timestamp = lastTimestamp + 1;
      lastTimestamp = timestamp;
      const started = performance.now();
      let result;
      try {
        result = current.landmarker.detectForVideo(video, timestamp);
      } catch (error) {
        if (current.delegate !== "GPU") throw error;
        tracker.gpuBlocked = true;
        console.warn(error);
        return false;
      }
      tracker.lastMs = performance.now() - started;
      pending = finishSample({
        landmarks: asLandmarkList(result.poseLandmarks),
        worldLandmarks: asLandmarkList(result.poseWorldLandmarks),
        leftHand: asLandmarkList(result.leftHandWorldLandmarks),
        rightHand: asLandmarkList(result.rightHandWorldLandmarks),
        leftHandImage: asLandmarkList(result.leftHandLandmarks),
        rightHandImage: asLandmarkList(result.rightHandLandmarks),
        faceImage: asLandmarkList(result.faceLandmarks),
        aspect: video.videoWidth / video.videoHeight,
        blend: blendMap(result),
      }, state);
      return true;
    },
    take() {
      const value = pending;
      pending = undefined;
      return value;
    },
    useCpu() {
      if (current.delegate === "CPU") return Promise.resolve();
      if (switching) return switching;
      switching = (async () => {
        const landmarker = await HolisticLandmarker.createFromOptions(vision, holisticOptions(model, "CPU"));
        current.landmarker.close?.();
        current = { landmarker, delegate: "CPU" };
        lastTimestamp = -1;
        tracker.gpuBlocked = false;
        switching = null;
      })();
      return switching;
    },
  };
  return tracker;
}

// onProgress gets { stage: "download", loaded, total, fraction } while the
// files arrive, then { stage: "init" } while the graph is built on the GPU.
export async function createTracker(onProgress) {
  const { fileset, model } = await downloadAssets(onProgress);
  onProgress?.({ stage: "init" });
  try {
    return await createWorkerTracker(model);
  } catch (error) {
    console.warn("Tracking worker unavailable, tracking on the main thread instead.", error);
    return createMainThreadTracker(fileset, model);
  }
}
