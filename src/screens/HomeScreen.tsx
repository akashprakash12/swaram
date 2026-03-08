import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SafeAreaView, StatusBar, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import Constants from 'expo-constants';

import colors from '../constants/colors';
import { DATASET_LABELS, N_FEATURES, SEQUENCE_LENGTH } from '../constants/datasetConfig';
import { signsToMalayalam } from '../constants/malayalamMap';
import { initializeNativeInference, runNativeInference } from '../utils/nativeInference';
import { normalizeHand, normalizePose } from '../utils/inferenceHelper';
import CameraFullScreen from '../components/CameraFullScreen';
import scalerJson from '../../assets/model/scaler.json';

const IS_EXPO_GO = Constants.appOwnership === 'expo' || Constants.executionEnvironment === 'storeClient';
const MOTION_THRESHOLD = 0.9;
const STILLNESS_FRAMES = 6;
const MIN_CAPTURE_FRAMES = 15;
const COOLDOWN_MS = 1200;
const ACCEPT_CONFIDENCE = 0.8;
const SWAP_RETRY_CONFIDENCE_THRESHOLD = 0.7;

type SignLabel = string;
type LandmarkStats = {
  detectedHands: number;
  leftNonZero: number;
  rightNonZero: number;
  poseNonZero: number;
};

type CaptureState = 'IDLE' | 'CAPTURING';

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

  const frameBufferRef = useRef<number[][]>([]);
  const prevFrameRef = useRef<number[] | null>(null);
  const nativeBusyRef = useRef<boolean>(false);
  const stillnessCounterRef = useRef<number>(0);
  const captureStateRef = useRef<CaptureState>('IDLE');
  const cooldownUntilRef = useRef<number>(0);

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

  const runPrediction = async (buffer: number[][]) => {
    if (buffer.length === 0) {
      return null;
    }

    const padded = [...buffer];
    if (padded.length < SEQUENCE_LENGTH) {
      const last = padded[padded.length - 1];
      while (padded.length < SEQUENCE_LENGTH) {
        padded.push(last);
      }
    } else if (padded.length > SEQUENCE_LENGTH) {
      padded.splice(0, padded.length - SEQUENCE_LENGTH);
    }

    const input = new Float32Array(padded.flat());
    const normalResult = await runNativeInference(input);

    let result = normalResult;
    if (!result || result.confidence < SWAP_RETRY_CONFIDENCE_THRESHOLD) {
      const swappedBuffer = padded.map((values) => {
        const leftValues = values.slice(0, 63);
        const rightValues = values.slice(63, 126);
        const poseValues = values.slice(126, 225);
        return [...rightValues, ...leftValues, ...poseValues];
      });
      const swappedInput = new Float32Array(swappedBuffer.flat());
      const swappedResult = await runNativeInference(swappedInput);

      if (swappedResult && (!result || swappedResult.confidence > result.confidence)) {
        result = swappedResult;
      }
    }

    return result;
  };

  const onLandmarks = async ({ left, right, pose: poseLandmarks, detectedHands, fps }: { left: number[]; right: number[]; pose: number[]; detectedHands: number; fps?: number }) => {
    if (!showCameraFullScreen) {
      return;
    }

    if (typeof fps === 'number' && Number.isFinite(fps)) {
      setWebviewFps(fps);
    }

    const leftNonZero = left.filter((value) => value !== 0).length;
    const rightNonZero = right.filter((value) => value !== 0).length;
    const poseNonZero = (poseLandmarks || []).filter((value) => value !== 0).length;
    setStats({
      detectedHands,
      leftNonZero,
      rightNonZero,
      poseNonZero,
    });

    if (!canUseNativeInference) {
      setLiveLabel(detectedHands > 0 ? 'Hand detected' : 'Show your hand');
      return;
    }

    const leftHandRaw = (left.length === 63 ? left : new Array(63).fill(0)).map((value) => Number(value) || 0);
    const rightHandRaw = (right.length === 63 ? right : new Array(63).fill(0)).map((value) => Number(value) || 0);
    const poseRaw = ((poseLandmarks || []).length === 99 ? poseLandmarks : new Array(99).fill(0)).map((value) => Number(value) || 0);

    const leftHand = Array.from(normalizeHand(new Float32Array(leftHandRaw)));
    const rightHand = Array.from(normalizeHand(new Float32Array(rightHandRaw)));
    const pose = Array.from(normalizePose(new Float32Array(poseRaw)));
    const frame = [...leftHand, ...rightHand, ...pose];

    const now = Date.now();
    const handsPresent = detectedHands > 0;
    const motion = computeMotion(prevFrameRef.current, frame);
    prevFrameRef.current = frame;

    if (cooldownUntilRef.current > now) {
      setLiveLabel('Cooldown...');
      return;
    }

    if (captureStateRef.current === 'IDLE') {
      if (handsPresent && motion > MOTION_THRESHOLD) {
        captureStateRef.current = 'CAPTURING';
        frameBufferRef.current = [frame];
        stillnessCounterRef.current = 0;
        setSequenceFill(1);
        setLiveLabel('Capturing...');
      } else {
        setSequenceFill(0);
        setLiveLabel(handsPresent ? 'Move hand to start capture' : 'Show your hand');
      }
      return;
    }

    const buffer = frameBufferRef.current;
    buffer.push(frame);
    if (buffer.length > SEQUENCE_LENGTH) {
      buffer.shift();
    }
    setSequenceFill(buffer.length);

    if (motion < MOTION_THRESHOLD) {
      stillnessCounterRef.current += 1;
    } else {
      stillnessCounterRef.current = 0;
    }

    const bufferFull = buffer.length >= SEQUENCE_LENGTH;
    const signerStopped = stillnessCounterRef.current >= STILLNESS_FRAMES && buffer.length >= MIN_CAPTURE_FRAMES;

    setLiveLabel('Capturing...');

    if (!bufferFull && !signerStopped) {
      return;
    }

    captureStateRef.current = 'IDLE';
    stillnessCounterRef.current = 0;

    if (nativeBusyRef.current) {
      return;
    }

    nativeBusyRef.current = true;
    try {
      const result = await runPrediction(buffer);

      if (!result) {
        setLastConfidence(null);
        setLiveLabel('No confident prediction');
        cooldownUntilRef.current = now + COOLDOWN_MS;
        frameBufferRef.current = [];
        setSequenceFill(0);
        return;
      }

      setLastConfidence(result.confidence);
      setInferenceError('');

      if (result.confidence >= ACCEPT_CONFIDENCE) {
        setLiveLabel(`${result.label} (${(result.confidence * 100).toFixed(0)}%)`);
        setSessionSigns((prev) => pushRecognizedSign(prev, result.label));
      } else {
        setLiveLabel(`Low confidence ${(result.confidence * 100).toFixed(0)}%`);
      }

      cooldownUntilRef.current = now + COOLDOWN_MS;
      frameBufferRef.current = [];
      setSequenceFill(0);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Inference failed';
      setInferenceError(message);
    } finally {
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
    setInferenceError('');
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