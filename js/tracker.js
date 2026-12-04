import {
  FaceLandmarker,
  FilesetResolver,
  PoseLandmarker,
} from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21/vision_bundle.mjs";
import { blinkAmount, classifyExpression } from "./expressions.js";

const WASM = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21/wasm";
const POSE_MODEL =
  "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task";
const FACE_MODEL =
  "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task";

function poseOptions(delegate) {
  return {
    baseOptions: { modelAssetPath: POSE_MODEL, delegate },
    runningMode: "VIDEO",
    numPoses: 1,
    minPoseDetectionConfidence: 0.5,
    minPosePresenceConfidence: 0.5,
    minTrackingConfidence: 0.5,
  };
}

function faceOptions(delegate) {
  return {
    baseOptions: { modelAssetPath: FACE_MODEL, delegate },
    runningMode: "VIDEO",
    numFaces: 1,
    outputFaceBlendshapes: true,
    minFaceDetectionConfidence: 0.5,
    minFacePresenceConfidence: 0.5,
    minTrackingConfidence: 0.5,
  };
}

async function createLandmarker(create, options) {
  let lastError;
  for (const delegate of ["GPU", "CPU"]) {
    try {
      return { landmarker: await create(options(delegate)), delegate };
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

function blendMap(result) {
  const categories = result?.faceBlendshapes?.[0]?.categories;
  if (!categories) return null;
  const blend = {};
  for (const category of categories) blend[category.categoryName] = category.score;
  return blend;
}

export async function createTracker() {
  const vision = await FilesetResolver.forVisionTasks(WASM);
  const pose = await createLandmarker(
    (options) => PoseLandmarker.createFromOptions(vision, options),
    poseOptions,
  );
  let face = null;
  try {
    face = await createLandmarker(
      (options) => FaceLandmarker.createFromOptions(vision, options),
      faceOptions,
    );
  } catch (error) {
    console.error(error);
  }

  let lastPoseTimestamp = -1;
  let lastFaceTimestamp = -1;
  let expression = "neutral";
  return {
    model: "full",
    delegate: pose.delegate,
    face: face ? face.delegate : null,
    detect(video, now) {
      if (video.readyState < 2 || video.videoWidth === 0) return null;
      let poseTimestamp = Math.round(now);
      if (poseTimestamp <= lastPoseTimestamp) poseTimestamp = lastPoseTimestamp + 1;
      lastPoseTimestamp = poseTimestamp;
      const result = pose.landmarker.detectForVideo(video, poseTimestamp);
      let blend = null;
      if (face) {
        let faceTimestamp = poseTimestamp;
        if (faceTimestamp <= lastFaceTimestamp) faceTimestamp = lastFaceTimestamp + 1;
        lastFaceTimestamp = faceTimestamp;
        try {
          blend = blendMap(face.landmarker.detectForVideo(video, faceTimestamp));
        } catch (error) {
          console.error(error);
        }
      }
      if (blend) {
        expression = classifyExpression(blend, expression);
      } else {
        expression = "neutral";
      }
      return {
        landmarks: result.landmarks?.[0] ?? null,
        worldLandmarks: result.worldLandmarks?.[0] ?? null,
        expression,
        blink: blend ? blinkAmount(blend) : 0,
      };
    },
  };
}
