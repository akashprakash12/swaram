export type HandLandmarkMessage = {
  left: number[];
  right: number[];
  pose: number[];
  detectedHands: number;
  fps?: number;
  timestamp?: number;
  poseFrameAge?: number;
  poseVisible?: number;
};
