import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SafeAreaView, StatusBar, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import Constants from 'expo-constants';

import colors from '../constants/colors';
import { DATASET_LABELS, N_FEATURES, SEQUENCE_LENGTH } from '../constants/datasetConfig';
import { signsToMalayalam } from '../constants/malayalamMap';
import { initializeNativeInference, runNativeInference } from '../utils/nativeInference';
import { normalizeHand, normalizePose } from '../utils/inferenceHelper';
import CameraFullScreen from '../components/CameraFullScreen';
import { HandLandmarkMessage } from '../types/landmarks';
import scalerJson from '../../assets/model/scaler.json';

const IS_EXPO_GO = Constants.appOwnership === 'expo' || Constants.executionEnvironment === 'storeClient';
const LOW_FPS_HINT = 12;
const MOTION_THRESHOLD_HIGH_FPS = 0.35;
const MOTION_THRESHOLD_LOW_FPS = 0.2;
const STILLNESS_SECONDS = 0.55;
const MIN_CAPTURE_SECONDS = 1.2;
const MAX_CAPTURE_SECONDS = 3.2;
const MIN_CAPTURE_FRAMES = 12;
const COOLDOWN_MS = 450;
const ACCEPT_CONFIDENCE = 0.72;
const ACCEPT_CONFIDENCE_LOW_FPS = 0.62;
const SWAP_RETRY_CONFIDENCE_THRESHOLD = 0.7;
const DEBUG_PREDICTION = true;
const SWAP_RETRY_MIN_CONFIDENCE = 0.45;
const USE_SLIDING_WINDOW_INFERENCE = true;
const SLIDING_STRIDE_FRAMES = 3;
const MIN_POSE_NON_ZERO = 12;
const MAX_POSE_FRAME_AGE = 8;

const HAND_FEATURES = 63;
const POSE_FEATURES = 99;
const FRAME_FEATURES = HAND_FEATURES * 2 + POSE_FEATURES;

type SignLabel = string;
type LandmarkStats = {
  detectedHands: number;
  leftNonZero: number;
  rightNonZero: number;
  poseNonZero: number;
};

type CaptureState = 'IDLE' | 'CAPTURING' | 'PREDICTING' | 'COOLDOWN';

type HomeScreenProps = {
  navigation: any;
};

export default function HomeScreen({ navigation }: HomeScreenProps) {
  const [showCameraFullScreen, setShowCameraFullScreen] = useState(false);
  const [sessionSigns, setSessionSigns] = useState<SignLabel[]>([]);
  const [liveLabel, setLiveLabel] = useState('Tap camera to start');
  const [modelReady, setModelReady] = useState<boolean>(false);
  const [modelError, setModelError] = useState('');
  const [stats, setStats] = useState<LandmarkStats | null>(null);
  const [sequenceFill, setSequenceFill] = useState(0);
  const [lastConfidence, setLastConfidence] = useState<number | null>(null);
  const [inferenceError, setInferenceError] = useState('');
  const [webviewFps, setWebviewFps] = useState<number | null>(null);
  const [callbackFps, setCallbackFps] = useState<number | null>(null);
  const [poseFrameAge, setPoseFrameAge] = useState<number | null>(null);
  const [poseVisibleCount, setPoseVisibleCount] = useState<number | null>(null);

  const frameBufferRef = useRef<number[][]>([]);
  const prevFrameRef = useRef<number[] | null>(null);
  const nativeBusyRef = useRef<boolean>(false);
  const stillnessCounterRef = useRef<number>(0);
  const captureStartedAtRef = useRef<number>(0);
  const captureStateRef = useRef<CaptureState>('IDLE');
  const cooldownUntilRef = useRef<number>(0);
  const callbackPerfRef = useRef<{ lastTs: number; ewmaFps: number }>({ lastTs: 0, ewmaFps: 0 });
  const predictionHistoryRef = useRef<Array<{ label: string; confidence: number; timestamp: number }>>([]);
  const inputBufferRef = useRef<Float32Array>(new Float32Array(SEQUENCE_LENGTH * FRAME_FEATURES));
  const swappedInputBufferRef = useRef<Float32Array>(new Float32Array(SEQUENCE_LENGTH * FRAME_FEATURES));

  const sentenceMalayalam = useMemo(() => signsToMalayalam(sessionSigns), [sessionSigns]);
  const canUseNativeInference = modelReady && !IS_EXPO_GO;
  const loadedLabelsText = useMemo(() => DATASET_LABELS.join(', '), []);
  const scalerFeatures = useMemo(() => {
    const scaler = scalerJson as { n_features?: number };
    return scaler.n_features ?? N_FEATURES;
  }, []);

  const openSettings = () => {
    // Placeholder for settings
  };

  const debugLog = (...parts: Array<string | number>) => {
    if (!DEBUG_PREDICTION) {
      return;
    }
    console.log('[PREDICT]', ...parts);
  };

  useEffect(() => {
    let cancelled = false;

    const init = async () => {
      if (IS_EXPO_GO) {
        setModelReady(false);
        setModelError('');
        return;
      }

      try {
        const isReady = await initializeNativeInference(DATASET_LABELS);
        if (!cancelled) {
          setModelReady(isReady);
          setModelError('');
        }
      } catch {
        if (!cancelled) {
          setModelReady(false);
          setModelError('');
        }
      }
    };

    init();
    return () => {
      cancelled = true;
    };
  }, []);

  const pushRecognizedSign = (prev: SignLabel[], newSign: SignLabel): SignLabel[] => {
    // Simple implementation - just add the sign
    return [...prev, newSign];
  };

  const computeMotion = (prevFrame: number[] | null, currFrame: number[]) => {
    if (!prevFrame || prevFrame.length < 126 || currFrame.length < 126) {
      return 0;
    }

    let sum = 0;
    for (let i = 0; i < 126; i += 1) {
      const delta = currFrame[i] - prevFrame[i];
      sum += delta * delta;
    }
    return Math.sqrt(sum);
  };

  const resolveEffectiveFps = (incomingTimestamp?: number, incomingWebviewFps?: number) => {
    const nowTs = typeof incomingTimestamp === 'number' ? incomingTimestamp : Date.now();
    const perf = callbackPerfRef.current;

    if (perf.lastTs > 0) {
      const dt = Math.max(1, nowTs - perf.lastTs);
      const instant = 1000 / dt;
      perf.ewmaFps = perf.ewmaFps === 0 ? instant : perf.ewmaFps * 0.85 + instant * 0.15;
    }
    perf.lastTs = nowTs;

    const candidates: number[] = [];
    if (typeof incomingWebviewFps === 'number' && Number.isFinite(incomingWebviewFps)) {
      candidates.push(incomingWebviewFps);
    }
    if (perf.ewmaFps > 0 && Number.isFinite(perf.ewmaFps)) {
      candidates.push(perf.ewmaFps);
    }

    if (candidates.length === 0) {
      return null;
    }

    return candidates.reduce((sum, value) => sum + value, 0) / candidates.length;
  };

  const getMotionThreshold = (effectiveFps: number | null) => {
    if (effectiveFps !== null && effectiveFps < LOW_FPS_HINT) {
      return MOTION_THRESHOLD_LOW_FPS;
    }
    return MOTION_THRESHOLD_HIGH_FPS;
  };

  const getAcceptConfidence = (effectiveFps: number | null) => {
    if (effectiveFps !== null && effectiveFps < LOW_FPS_HINT) {
      return ACCEPT_CONFIDENCE_LOW_FPS;
    }
    return ACCEPT_CONFIDENCE;
  };

  const hasUsablePose = (poseNonZero: number, reportedPoseVisible?: number, reportedPoseAge?: number) => {
    if (poseNonZero < MIN_POSE_NON_ZERO) {
      return false;
    }
    if (typeof reportedPoseVisible === 'number' && reportedPoseVisible <= 2) {
      return false;
    }
    if (typeof reportedPoseAge === 'number' && reportedPoseAge > MAX_POSE_FRAME_AGE) {
      return false;
    }
    return true;
  };

  const updatePredictionHistory = (label: string, confidence: number) => {
    const now = Date.now();
    const recent = predictionHistoryRef.current.filter((item) => now - item.timestamp <= 1200);
    recent.push({ label, confidence, timestamp: now });
    predictionHistoryRef.current = recent;
    return recent;
  };

  const chooseStablePrediction = (history: Array<{ label: string; confidence: number }>) => {
    if (history.length === 0) {
      return null;
    }

    const labelScores = new Map<string, number>();
    for (const item of history) {
      const prev = labelScores.get(item.label) ?? 0;
      labelScores.set(item.label, prev + item.confidence);
    }

    let bestLabel = history[history.length - 1].label;
    let bestScore = -1;
    for (const [label, score] of labelScores.entries()) {
      if (score > bestScore) {
        bestScore = score;
        bestLabel = label;
      }
    }

    let bestConfidence = 0;
    for (const item of history) {
      if (item.label === bestLabel) {
        bestConfidence = Math.max(bestConfidence, item.confidence);
      }
    }

    return {
      label: bestLabel,
      confidence: bestConfidence,
    };
  };

  const countNonZero = (values: number[]) => {
    let count = 0;
    for (let index = 0; index < values.length; index += 1) {
      if (values[index] !== 0) {
        count += 1;
      }
    }
    return count;
  };

  const toFixedLengthFloat32 = (values: number[], targetLength: number): Float32Array => {
    const out = new Float32Array(targetLength);
    const limit = Math.min(values.length, targetLength);
    for (let index = 0; index < limit; index += 1) {
      const num = Number(values[index]);
      out[index] = Number.isFinite(num) ? num : 0;
    }
    return out;
  };

  const fillInputFromBuffer = (buffer: number[][], out: Float32Array, swapHands: boolean) => {
    const frameCount = Math.min(buffer.length, SEQUENCE_LENGTH);
    const start = buffer.length - frameCount;
    const framesToPad = SEQUENCE_LENGTH - frameCount;
    const sourceForPadding = frameCount > 0 ? buffer[buffer.length - 1] : null;

    let outOffset = 0;
    for (let padIndex = 0; padIndex < framesToPad; padIndex += 1) {
      const source = sourceForPadding;
      for (let feat = 0; feat < FRAME_FEATURES; feat += 1) {
        const sourceFeat = swapHands
          ? (feat < HAND_FEATURES ? feat + HAND_FEATURES : feat < HAND_FEATURES * 2 ? feat - HAND_FEATURES : feat)
          : feat;
        out[outOffset + feat] = source ? source[sourceFeat] ?? 0 : 0;
      }
      outOffset += FRAME_FEATURES;
    }

    for (let frameIndex = start; frameIndex < buffer.length; frameIndex += 1) {
      const frame = buffer[frameIndex];
      for (let feat = 0; feat < FRAME_FEATURES; feat += 1) {
        const sourceFeat = swapHands
          ? (feat < HAND_FEATURES ? feat + HAND_FEATURES : feat < HAND_FEATURES * 2 ? feat - HAND_FEATURES : feat)
          : feat;
        out[outOffset + feat] = frame[sourceFeat] ?? 0;
      }
      outOffset += FRAME_FEATURES;
    }

    return out;
  };

  const runPrediction = async (buffer: number[][], shouldTrySwap: boolean) => {
    if (buffer.length === 0) {
      return null;
    }

    const input = fillInputFromBuffer(buffer, inputBufferRef.current, false);
    debugLog('runPrediction inputLen=', input.length, 'frames=', Math.min(buffer.length, SEQUENCE_LENGTH), 'swap=', shouldTrySwap ? 'yes' : 'no');
    const normalResult = await runNativeInference(input);

    let result = normalResult;
    if (shouldTrySwap && (!result || (result.confidence < SWAP_RETRY_CONFIDENCE_THRESHOLD && result.confidence <= SWAP_RETRY_MIN_CONFIDENCE))) {
      const swappedInput = fillInputFromBuffer(buffer, swappedInputBufferRef.current, true);
      const swappedResult = await runNativeInference(swappedInput);

      if (swappedResult && (!result || swappedResult.confidence > result.confidence)) {
        result = swappedResult;
      }
    }

    return result;
  };

  const onLandmarks = async ({
    left,
    right,
    pose: poseLandmarks,
    detectedHands,
    fps,
    timestamp,
    poseFrameAge: reportedPoseAge,
    poseVisible,
  }: HandLandmarkMessage) => {
    if (!showCameraFullScreen) {
      return;
    }

    const now = typeof timestamp === 'number' ? timestamp : Date.now();
    const effectiveFps = resolveEffectiveFps(timestamp, fps);

    if (typeof fps === 'number' && Number.isFinite(fps)) {
      setWebviewFps(fps);
    }
    if (effectiveFps !== null && Number.isFinite(effectiveFps)) {
      setCallbackFps(effectiveFps);
    }
    if (typeof reportedPoseAge === 'number') {
      setPoseFrameAge(reportedPoseAge);
    }
    if (typeof poseVisible === 'number') {
      setPoseVisibleCount(poseVisible);
    }

    const leftNonZero = countNonZero(left);
    const rightNonZero = countNonZero(right);
    const poseNonZero = countNonZero(poseLandmarks || []);
    const poseUsable = hasUsablePose(poseNonZero, poseVisible, reportedPoseAge);
    setStats({
      detectedHands,
      leftNonZero,
      rightNonZero,
      poseNonZero,
    });

    if (!canUseNativeInference) {
      setLiveLabel(detectedHands > 0 ? 'Hand detected' : 'Show your hand');
      debugLog('native inference unavailable', 'hands=', detectedHands);
      return;
    }

    const leftHandRaw = toFixedLengthFloat32(left, HAND_FEATURES);
    const rightHandRaw = toFixedLengthFloat32(right, HAND_FEATURES);
    const poseRaw = toFixedLengthFloat32(poseLandmarks || [], POSE_FEATURES);

    const leftHand = normalizeHand(leftHandRaw);
    const rightHand = normalizeHand(rightHandRaw);
    const pose = normalizePose(poseRaw);
    const frame = new Array(FRAME_FEATURES);
    for (let index = 0; index < HAND_FEATURES; index += 1) {
      frame[index] = leftHand[index];
      frame[index + HAND_FEATURES] = rightHand[index];
    }
    for (let index = 0; index < POSE_FEATURES; index += 1) {
      frame[index + HAND_FEATURES * 2] = pose[index];
    }

    const handsPresent = detectedHands > 0;
    const motion = computeMotion(prevFrameRef.current, frame);
    prevFrameRef.current = frame;

    if (!handsPresent || !poseUsable) {
      if (captureStateRef.current === 'IDLE') {
        setSequenceFill(0);
        setLiveLabel(!handsPresent ? 'Show your hand' : 'Adjust body in frame');
      }
      return;
    }

    if (cooldownUntilRef.current > now) {
      captureStateRef.current = 'COOLDOWN';
      setLiveLabel('Cooldown...');
      return;
    }
    if (captureStateRef.current === 'COOLDOWN') {
      captureStateRef.current = 'IDLE';
    }

    if (captureStateRef.current === 'IDLE') {
      debugLog('capture start', 'motion=', motion.toFixed(3), 'hands=', detectedHands, 'fps=', effectiveFps !== null ? effectiveFps.toFixed(1) : '-');
      captureStateRef.current = 'CAPTURING';
      captureStartedAtRef.current = now;
      frameBufferRef.current = [frame];
      stillnessCounterRef.current = 0;
      setSequenceFill(1);
      setLiveLabel('Capturing...');
      return;
    }

    const buffer = frameBufferRef.current;
    buffer.push(frame);
    if (buffer.length > SEQUENCE_LENGTH) {
      buffer.shift();
    }
    setSequenceFill(buffer.length);

    const motionThreshold = getMotionThreshold(effectiveFps);
    if (motion < motionThreshold) {
      stillnessCounterRef.current += 1;
    } else {
      stillnessCounterRef.current = 0;
    }

    const fpsForTiming = Math.max(8, effectiveFps ?? LOW_FPS_HINT);
    const stillnessFramesNeeded = Math.max(3, Math.round(STILLNESS_SECONDS * fpsForTiming));
    const minFramesNeeded = Math.max(MIN_CAPTURE_FRAMES, Math.round(MIN_CAPTURE_SECONDS * fpsForTiming));
    const captureElapsedMs = Math.max(0, now - captureStartedAtRef.current);
    const bufferFull = buffer.length >= SEQUENCE_LENGTH;
    const signerStopped = stillnessCounterRef.current >= stillnessFramesNeeded && buffer.length >= minFramesNeeded;
    const captureTimeout = captureElapsedMs >= MAX_CAPTURE_SECONDS * 1000;

    setLiveLabel('Capturing...');

    if (nativeBusyRef.current) {
      return;
    }

    const shouldRunSliding =
      USE_SLIDING_WINDOW_INFERENCE &&
      !bufferFull &&
      !signerStopped &&
      !captureTimeout &&
      buffer.length >= minFramesNeeded &&
      buffer.length % SLIDING_STRIDE_FRAMES === 0;

    if (!shouldRunSliding && !bufferFull && !signerStopped && !captureTimeout) {
      return;
    }

    const finalizingCapture = bufferFull || signerStopped || captureTimeout;
    if (finalizingCapture) {
      debugLog(
        'capture end',
        'len=',
        buffer.length,
        'bufferFull=',
        bufferFull ? 'yes' : 'no',
        'still=',
        signerStopped ? 'yes' : 'no',
        'timeout=',
        captureTimeout ? 'yes' : 'no',
      );
      captureStateRef.current = 'PREDICTING';
      stillnessCounterRef.current = 0;
    }

    nativeBusyRef.current = true;
    try {
      const result = await runPrediction(buffer, detectedHands <= 1);
      const acceptConfidence = getAcceptConfidence(effectiveFps);

      if (!result) {
        if (finalizingCapture) {
          setLastConfidence(null);
          setLiveLabel('No confident prediction');
          debugLog('prediction=null');
          cooldownUntilRef.current = now + COOLDOWN_MS;
          captureStateRef.current = 'COOLDOWN';
          frameBufferRef.current = [];
          setSequenceFill(0);
        }
        return;
      }

      setLastConfidence(result.confidence);
      setInferenceError('');
      debugLog('prediction', result.label, 'confidence=', result.confidence.toFixed(4));

      const history = updatePredictionHistory(result.label, result.confidence);
      const stable = chooseStablePrediction(history) ?? result;

      if (finalizingCapture && stable.confidence >= acceptConfidence) {
        setLiveLabel(`${stable.label} (${(stable.confidence * 100).toFixed(0)}%)`);
        setSessionSigns((prev) => pushRecognizedSign(prev, stable.label));
        debugLog('accepted', stable.label);
      } else if (finalizingCapture) {
        setLiveLabel(`Low confidence ${(stable.confidence * 100).toFixed(0)}%`);
        debugLog('rejected-low-confidence', stable.label);
      } else {
        setLiveLabel(`Preview: ${stable.label} ${(stable.confidence * 100).toFixed(0)}%`);
      }

      if (finalizingCapture) {
        cooldownUntilRef.current = now + COOLDOWN_MS;
        captureStateRef.current = 'COOLDOWN';
        frameBufferRef.current = [];
        setSequenceFill(0);
      } else {
        captureStateRef.current = 'CAPTURING';
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Inference failed';
      setInferenceError(message);
      debugLog('inference error', message);
      if (finalizingCapture) {
        cooldownUntilRef.current = now + COOLDOWN_MS;
        captureStateRef.current = 'COOLDOWN';
        frameBufferRef.current = [];
        setSequenceFill(0);
      }
    } finally {
      if (captureStateRef.current === 'COOLDOWN' && cooldownUntilRef.current <= Date.now()) {
        captureStateRef.current = 'IDLE';
      }
      if (!finalizingCapture && captureStateRef.current === 'PREDICTING') {
        captureStateRef.current = 'CAPTURING';
      }
      nativeBusyRef.current = false;
    }
  };

  const openCamera = () => {
    setShowCameraFullScreen(true);
  };

  const resetText = () => {
    setSessionSigns([]);
    setLiveLabel('Tap camera to start');
    frameBufferRef.current = [];
    prevFrameRef.current = null;
    stillnessCounterRef.current = 0;
    captureStateRef.current = 'IDLE';
    cooldownUntilRef.current = 0;
    setStats(null);
    setSequenceFill(0);
    setLastConfidence(null);
    setWebviewFps(null);
    setCallbackFps(null);
    setPoseFrameAge(null);
    setPoseVisibleCount(null);
    setInferenceError('');
    captureStartedAtRef.current = 0;
    callbackPerfRef.current = { lastTs: 0, ewmaFps: 0 };
    predictionHistoryRef.current = [];
  };

  return (
    <SafeAreaView style={styles.container}>
      <StatusBar backgroundColor="#FFFFFF" barStyle="dark-content" />

      <View style={styles.header}>
        <View>
          <Text style={styles.appName}>SWARAM</Text>
          <Text style={styles.appTagline}>Sign to Malayalam</Text>
        </View>
        <TouchableOpacity
          style={styles.settingsButton}
          onPress={openSettings}
        >
          <Text style={styles.settingsButtonText}>Settings</Text>
        </TouchableOpacity>
      </View>

      <TouchableOpacity style={styles.cameraCard} onPress={openCamera} activeOpacity={0.85}>
        <Text style={styles.cameraTitle}>Tap to open camera</Text>
        <Text style={styles.cameraSubtitle}>Detect sign from live camera</Text>
      </TouchableOpacity>

      <View style={styles.resultCard}>
        <Text style={styles.sectionTitle}>Live Sign</Text>
        <Text style={styles.valueText}>{liveLabel}</Text>

        <Text style={styles.sectionTitle}>Malayalam Translation</Text>
        <Text style={styles.translationText}>{sentenceMalayalam}</Text>
        <Text style={styles.metaText}>Signs: {sessionSigns.join(' ')}</Text>
      </View>

      <View style={styles.actionsRow}>
        <TouchableOpacity style={styles.secondaryButton} onPress={resetText}>
          <Text style={styles.secondaryButtonText}>Reset</Text>
        </TouchableOpacity>
      </View>

      <CameraFullScreen
        visible={showCameraFullScreen}
        onClose={() => setShowCameraFullScreen(false)}
        translationMode="sign"
        isTranslating={showCameraFullScreen}
        onLandmarks={onLandmarks}
        liveLabel={liveLabel}
        malayalamText={sentenceMalayalam}
        signsText={sessionSigns.join(' ')}
        modelStatus={canUseNativeInference ? '✅ loaded' : 'fallback'}
        modelError={modelError}
        detectedHands={stats?.detectedHands ?? 0}
        leftPoints={stats?.leftNonZero ?? 0}
        rightPoints={stats?.rightNonZero ?? 0}
        posePoints={stats?.poseNonZero ?? 0}
        labelsCount={DATASET_LABELS.length}
        loadedSigns={loadedLabelsText}
        scalerFeatures={scalerFeatures}
        sequenceFill={sequenceFill}
        sequenceLength={SEQUENCE_LENGTH}
        lastConfidence={lastConfidence}
        webviewFps={webviewFps}
        callbackFps={callbackFps}
        poseFrameAge={poseFrameAge}
        poseVisibleCount={poseVisibleCount}
        inferenceError={inferenceError}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F8FAFF',
    paddingHorizontal: 16,
    paddingBottom: 16,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 12,
  },
  appName: {
    fontSize: 22,
    fontWeight: '700',
    color: colors.primary,
  },
  appTagline: {
    fontSize: 12,
    color: colors.textSecondary,
    marginTop: 2,
  },
  settingsButton: {
    borderWidth: 1,
    borderColor: colors.primary,
    borderRadius: 16,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  settingsButtonText: {
    color: colors.primary,
    fontWeight: '600',
    fontSize: 12,
  },
  cameraCard: {
    marginTop: 8,
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: `${colors.primary}50`,
    borderStyle: 'dashed',
    minHeight: 150,
    justifyContent: 'center',
    alignItems: 'center',
  },
  cameraTitle: {
    fontSize: 20,
    fontWeight: '700',
    color: colors.primary,
  },
  cameraSubtitle: {
    marginTop: 8,
    fontSize: 14,
    color: colors.textSecondary,
  },
  resultCard: {
    marginTop: 14,
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 14,
  },
  sectionTitle: {
    fontSize: 13,
    color: colors.textSecondary,
    marginTop: 8,
  },
  valueText: {
    fontSize: 17,
    color: colors.textPrimary,
    fontWeight: '600',
    marginTop: 4,
  },
  translationText: {
    fontSize: 24,
    color: colors.success,
    fontWeight: '700',
    marginTop: 4,
  },
  metaText: {
    marginTop: 12,
    fontSize: 12,
    color: colors.textSecondary,
  },
  actionsRow: {
    marginTop: 12,
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  secondaryButton: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: colors.primary,
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  secondaryButtonText: {
    color: colors.primary,
    fontWeight: '700',
  },
});