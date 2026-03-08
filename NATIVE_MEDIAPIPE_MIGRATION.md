# Native MediaPipe Migration (Vision Camera)

This project now includes `NativeLandmarkCamera` and uses it in `CameraFullScreen` with WebView fallback.

## 1. Install native camera stack

```bash
cd mobile-app
npm install react-native-vision-camera react-native-worklets-core
```

Then add a MediaPipe frame-processor plugin package (choose one and keep API names aligned with `NativeLandmarkCamera.tsx`):

```bash
npm install react-native-mediapipe-frame-processor
```

Important:
- `react-native-mediapipe` alone is not enough for this project's current model.
- Your model expects full hand landmarks: left 63 + right 63 + pose 99 (total 225 per frame).
- The installed `react-native-mediapipe` package exposes pose/face/object APIs and does not provide 21-point left/right hand arrays in the shape this model needs.
- Keep WebView fallback enabled until a Hands+Pose frame-processor plugin (or custom native module) is wired.

## 2. Rebuild native app

Frame processors require a development build (not Expo Go):

```bash
npx expo prebuild --clean
npx expo run:android
# or: npx expo run:ios
```

## 3. Frame processor contract

`NativeLandmarkCamera.tsx` expects the plugin detector to return:

```ts
{
  left: number[];        // 63
  right: number[];       // 63
  pose: number[];        // 99
  detectedHands: number;
  fps?: number;
  timestamp?: number;
  poseFrameAge?: number;
  poseVisible?: number;
}
```

If your plugin returns different keys, map them in `src/components/NativeLandmarkCamera.tsx`.

## 4. Remove WebView fallback after validation

Once native output is stable, remove fallback usage in `src/components/CameraFullScreen.tsx`:

```tsx
<NativeLandmarkCamera onLandmarks={onLandmarks} />
```

And then remove `HandLandmarkWebView.tsx` + `react-native-webview` dependency.

## 5. Validation checklist

- Callback FPS stable at 12-20.
- Pose frame age mostly <= 4.
- Pose visible landmarks consistently > 6.
- Sequence buffer reaches 30 quickly (about 2-3 seconds).
- Confidence for known static signs converges near desktop pipeline.

## 6. Performance defaults

- Camera format around 640x480 (or nearest supported low-latency format).
- Frame processor FPS: 12-15.
- Run pose every 2 frames if needed.
- Keep your TS normalization/scaler identical to Python.
