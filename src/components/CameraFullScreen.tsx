import React, { useState } from 'react';
import { Modal, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { HandLandmarkMessage } from '../types/landmarks';
import HandLandmarkWebView from './HandLandmarkWebView';
import NativeLandmarkCamera from './NativeLandmarkCamera';

type CameraFacing = 'front' | 'back';

type CameraFullScreenProps = {
  visible: boolean;
  onClose: () => void;
  translationMode: string;
  isTranslating: boolean;
  onLandmarks: (message: HandLandmarkMessage) => void;
  liveLabel: string;
  malayalamText: string;
  signsText: string;
  modelStatus: string;
  modelError?: string;
  detectedHands: number;
  leftPoints: number;
  rightPoints: number;
  posePoints: number;
  labelsCount: number;
  loadedSigns: string;
  scalerFeatures: number;
  sequenceFill: number;
  sequenceLength: number;
  lastConfidence: number | null;
  webviewFps: number | null;
  callbackFps: number | null;
  poseFrameAge: number | null;
  poseVisibleCount: number | null;
  inferenceError?: string;
};

export default function CameraFullScreen({
  visible,
  onClose,
  onLandmarks,
  liveLabel,
  malayalamText,
  signsText,
  modelStatus,
  modelError,
  detectedHands,
  leftPoints,
  rightPoints,
  posePoints,
  labelsCount,
  loadedSigns,
  scalerFeatures,
  sequenceFill,
  sequenceLength,
  lastConfidence,
  webviewFps,
  callbackFps,
  poseFrameAge,
  poseVisibleCount,
  inferenceError,
}: CameraFullScreenProps) {
  const [isPanelExpanded, setIsPanelExpanded] = useState(false);
  const [cameraFacing, setCameraFacing] = useState<CameraFacing>('front');

  const toggleCamera = () => {
    setCameraFacing((prev) => (prev === 'front' ? 'back' : 'front'));
  };

  return (
    <Modal visible={visible} animationType="fade" onRequestClose={onClose}>
      <View style={styles.container}>
        <View style={styles.header}>
          <TouchableOpacity onPress={toggleCamera} style={styles.switchButton}>
            <Text style={styles.closeText}>{cameraFacing === 'front' ? 'Back Cam' : 'Front Cam'}</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={onClose} style={styles.closeButton}>
            <Text style={styles.closeText}>Close</Text>
          </TouchableOpacity>
        </View>
        <NativeLandmarkCamera
          cameraFacing={cameraFacing}
          onLandmarks={onLandmarks}
          fallback={<HandLandmarkWebView onLandmarks={onLandmarks} cameraFacing={cameraFacing} />}
        />

        <View style={styles.panelShell}>
          <TouchableOpacity
            style={styles.panelHeader}
            onPress={() => setIsPanelExpanded((prev) => !prev)}
            activeOpacity={0.8}
          >
            <Text style={styles.panelTitle}>Offline Sign Detection</Text>
            <Text style={styles.chevron}>{isPanelExpanded ? '▲' : '▼'}</Text>
          </TouchableOpacity>

          {isPanelExpanded ? (
            <>
              <Text style={styles.meta}>Model: {modelStatus}</Text>
              <Text style={styles.meta}>Camera pipeline: native or fallback</Text>
              <Text style={styles.meta}>WebView FPS: {webviewFps !== null ? webviewFps.toFixed(1) : '-'}</Text>
              <Text style={styles.meta}>Callback FPS: {callbackFps !== null ? callbackFps.toFixed(1) : '-'}</Text>
              <Text style={styles.meta}>Pose frame age: {poseFrameAge !== null ? poseFrameAge : '-'}</Text>
              <Text style={styles.meta}>Pose visible landmarks: {poseVisibleCount !== null ? poseVisibleCount : '-'}</Text>
              <Text style={styles.meta}>Detected hands: {detectedHands}</Text>
              <Text style={styles.meta}>Left hand points: {leftPoints}/63</Text>
              <Text style={styles.meta}>Right hand points: {rightPoints}/63</Text>
              <Text style={styles.meta}>Pose points: {posePoints}/99</Text>
              <Text style={styles.meta}>Labels: {labelsCount}</Text>
              <Text style={styles.meta}>Loaded signs: {loadedSigns || '-'}</Text>
              <Text style={styles.meta}>Scaler features: {scalerFeatures}</Text>
              <Text style={styles.meta}>Sequence buffer: {sequenceFill}/{sequenceLength}</Text>

              <Text style={styles.label}>Prediction</Text>
              <Text style={styles.value}>{liveLabel}</Text>
              <Text style={styles.meta}>Confidence: {lastConfidence !== null ? `${(lastConfidence * 100).toFixed(1)}%` : '-'}</Text>

              <Text style={styles.label}>Malayalam</Text>
              <Text style={styles.translation}>{malayalamText || '-'}</Text>
              <Text style={styles.meta}>Signs: {signsText || '-'}</Text>

              {inferenceError ? <Text style={styles.error}>Inference error: {inferenceError}</Text> : null}
              {modelError ? <Text style={styles.error}>{modelError}</Text> : null}
            </>
          ) : null}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#000000',
  },
  header: {
    position: 'absolute',
    top: 48,
    left: 16,
    right: 16,
    zIndex: 10,
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  closeButton: {
    backgroundColor: 'rgba(0,0,0,0.6)',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
  },
  switchButton: {
    backgroundColor: 'rgba(0,0,0,0.6)',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
  },
  closeText: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  panelShell: {
    position: 'absolute',
    left: 12,
    right: 12,
    bottom: 16,
    backgroundColor: 'rgba(0,0,0,0.55)',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  panelHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  panelTitle: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '700',
  },
  chevron: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
  label: {
    color: '#CFCFCF',
    fontSize: 12,
    marginTop: 4,
  },
  value: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '700',
  },
  translation: {
    color: '#80FF80',
    fontSize: 20,
    fontWeight: '700',
  },
  meta: {
    color: '#E5E5E5',
    fontSize: 12,
    marginTop: 4,
  },
  error: {
    color: '#FF8B8B',
    fontSize: 12,
    marginTop: 4,
  },
});