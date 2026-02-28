# Offline Sign -> Malayalam Speech (Expo)

This is an offline-first mobile app MVP for your sign-language project.

## What this app does now

- Opens front camera on mobile
- Loads labels from your dataset config (`src/constants/datasetConfig.ts`)
- Lets you build a sign sequence in-app (mock mode)
- Converts signs to Malayalam text locally
- Speaks Malayalam using offline TTS (`expo-speech`)
- Uses no Gemini, no cloud translation, no API key

## Run

1. Install Node.js 20+ and Android Studio / Xcode tools
2. From this folder:

```bash
npm install
npx expo start
```

3. Press `a` (Android) or `i` (iOS simulator/mac)

## Files

- `App.tsx` -> app UI, camera preview, controls
- `src/constants/datasetConfig.ts` -> dataset label + inference mode config
- `src/constants/malayalamMap.ts` -> sign-to-Malayalam mapping
- `src/services/speech.ts` -> offline TTS
- `src/services/signRecognizer.ts` -> native inference adapter hooks

## Important

This app is now dataset-integrated for labels, but recognition is still in mock mode.
Set `INFERENCE_MODE = 'native'` in `src/constants/datasetConfig.ts` after wiring on-device inference.

## Next integration path

1. Export trained model to TensorFlow Lite/ONNX
2. Build custom dev client (`npx expo prebuild` + `npx expo run:android` / `run:ios`)
3. Implement `initializeNativeInference` and `runNativeInference` in `src/services/signRecognizer.ts`
4. Add frame preprocessing to match your model input (`30 x 225` for upper-body model)
5. Set `INFERENCE_MODE` to `native`
