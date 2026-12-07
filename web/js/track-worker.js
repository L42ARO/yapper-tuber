// Runs MediaPipe Holistic off the main thread so the rig can render at the
// display rate while a frame is being tracked. This is a classic worker: the
// module build of tasks-vision loads its WASM through document, which a worker
// does not have, while the IIFE build uses importScripts.
importScripts("https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.2.3/vision_bundle.js");

const { FilesetResolver, HolisticLandmarker } = self.Vision;
const WASM = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.2.3/wasm";

let vision = null;
let model = null; // Holistic .task bytes, downloaded by the page
let current = null;
let lastTimestamp = -1;

function holisticOptions(delegate) {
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

function landmarkList(value) {
  if (!Array.isArray(value) || value.length === 0) return null;
  let list = null;
  if (typeof value[0]?.x === "number") list = value;
  else if (Array.isArray(value[0]) && typeof value[0][0]?.x === "number") list = value[0];
  if (!list) return null;
  return list.map((p) => ({ x: p.x, y: p.y, z: p.z, visibility: p.visibility }));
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

async function create(delegates) {
  let lastError;
  for (const delegate of delegates) {
    try {
      const landmarker = await HolisticLandmarker.createFromOptions(vision, holisticOptions(delegate));
      current?.landmarker.close?.();
      current = { landmarker, delegate };
      lastTimestamp = -1;
      return;
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

self.onmessage = async ({ data }) => {
  if (data.type === "init") {
    try {
      model = data.model;
      vision = await FilesetResolver.forVisionTasks(WASM);
      await create(["GPU", "CPU"]);
      self.postMessage({ type: "ready", delegate: current.delegate });
    } catch (error) {
      self.postMessage({ type: "failed", message: String(error?.message || error) });
    }
    return;
  }

  if (data.type === "useCpu") {
    try {
      await create(["CPU"]);
      self.postMessage({ type: "ready", delegate: current.delegate });
    } catch (error) {
      self.postMessage({ type: "failed", message: String(error?.message || error) });
    }
    return;
  }

  if (data.type === "frame") {
    const { bitmap } = data;
    let timestamp = Math.round(data.timestamp);
    if (timestamp <= lastTimestamp) timestamp = lastTimestamp + 1;
    lastTimestamp = timestamp;
    const started = performance.now();
    try {
      const result = current.landmarker.detectForVideo(bitmap, timestamp);
      self.postMessage({
        type: "result",
        ms: performance.now() - started,
        sample: {
          landmarks: landmarkList(result.poseLandmarks),
          worldLandmarks: landmarkList(result.poseWorldLandmarks),
          leftHand: landmarkList(result.leftHandWorldLandmarks),
          rightHand: landmarkList(result.rightHandWorldLandmarks),
          leftHandImage: landmarkList(result.leftHandLandmarks),
          rightHandImage: landmarkList(result.rightHandLandmarks),
          // The full mesh, normalized to the image. The page picks the head
          // pose points from it and draws it on the camera overlay.
          faceImage: landmarkList(result.faceLandmarks),
          aspect: bitmap.width / bitmap.height,
          blend: blendMap(result),
        },
      });
    } catch (error) {
      // The GPU graph can build fine and then fail on the first frame.
      self.postMessage({
        type: current.delegate === "GPU" ? "gpuBlocked" : "frameError",
        message: String(error?.message || error),
      });
    } finally {
      bitmap.close();
    }
  }
};
