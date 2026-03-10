import React, { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';

import { HandLandmarkMessage } from '../types/landmarks';

type NativeLandmarkCameraProps = {
  cameraFacing: 'front' | 'back';
  onLandmarks: (payload: HandLandmarkMessage) => void;
  fallback?: React.ReactNode;
};

type NativeStack = {
  CameraView: React.ComponentType<any>;
  useCameraDevice: (position: 'front' | 'back') => any;
  useFrameProcessor: (processor: (frame: any) => void, deps: unknown[]) => any;
  createRunOnJS?: ((fn: (payload: HandLandmarkMessage) => void) => (payload: HandLandmarkMessage) => void);
  detectLandmarks: (frame: any, options?: Record<string, unknown>) => any;
};

type NativeLoadResult = {
  stack: NativeStack | null;
  reason?: string;
};

function loadNativeStack(): NativeLoadResult {
  try {
    const visionCamera = require('react-native-vision-camera');
    const worklets = require('react-native-worklets-core');

    const CameraView = visionCamera?.Camera;
    const useCameraDevice = visionCamera?.useCameraDevice;
    const useFrameProcessor = visionCamera?.useFrameProcessor;
    const createRunOnJS = worklets?.Worklets?.createRunOnJS;

    if (!CameraView || !useCameraDevice || !useFrameProcessor) {
      return { stack: null, reason: 'Vision Camera not available in this build.' };
    }

    // react-native-mediapipe is useful for pose/face/object detection, but it does
    // not emit 21-point left/right hand landmarks required by this model.
    let poseOnlyMediapipeInstalled = false;
    try {
      const poseOnlyLib = require('react-native-mediapipe');
      poseOnlyMediapipeInstalled = !!poseOnlyLib;
    } catch {
      poseOnlyMediapipeInstalled = false;
    }

    // Keep native camera available, but disable native landmark processing until
    // a compatible hands+pose frame-processor plugin is added to this project.
    const detectLandmarks: NativeStack['detectLandmarks'] | null = null;

    if (!detectLandmarks) {
      if (poseOnlyMediapipeInstalled) {
        return {
          stack: null,
          reason:
            'react-native-mediapipe is installed, but this app needs a Hands+Pose frame processor that emits 63/63/99 features.',
        };
      }
      return {
        stack: null,
        reason:
          'No compatible Vision Camera frame-processor plugin found for Hands+Pose landmarks.',
      };
    }

    return {
      stack: {
        CameraView,
        useCameraDevice,
        useFrameProcessor,
        createRunOnJS,
        detectLandmarks,
      },
    };
  } catch {
    return { stack: null, reason: 'Native camera modules failed to load.' };
  }
}

function NativeLandmarkCameraRuntime({
  stack,
  cameraFacing,
  onLandmarks,
}: {
  stack: NativeStack;
  cameraFacing: 'front' | 'back';
  onLandmarks: (payload: HandLandmarkMessage) => void;
}) {
  const [permissionGranted, setPermissionGranted] = useState<boolean>(false);
  const device = stack.useCameraDevice(cameraFacing);

  useEffect(() => {
    let mounted = true;

    const request = async () => {
      try {
        const visionCamera = require('react-native-vision-camera');
        const Camera = visionCamera?.Camera;
        if (!Camera) {
          if (mounted) {
            setPermissionGranted(false);
          }
          return;
        }

        const status = await Camera.getCameraPermissionStatus();
        if (status === 'granted') {
          if (mounted) {
            setPermissionGranted(true);
          }
          return;
        }

        const nextStatus = await Camera.requestCameraPermission();
        if (mounted) {
          setPermissionGranted(nextStatus === 'granted');
        }
      } catch {
        if (mounted) {
          setPermissionGranted(false);
        }
      }
    };

    request();

    return () => {
      mounted = false;
    };
  }, []);

  const dispatch = useMemo(() => {
    if (stack.createRunOnJS) {
      return stack.createRunOnJS(onLandmarks);
    }
    return onLandmarks;
  }, [onLandmarks, stack]);

  const frameProcessor = stack.useFrameProcessor(
    (frame: any) => {
      'worklet';
      const result = stack.detectLandmarks(frame, {
        includePose: true,
        maxHands: 2,
        runningMode: 'LIVE_STREAM',
      });

      if (!result) {
        return;
      }

      const payload: HandLandmarkMessage = {
        left: Array.isArray(result.left) ? result.left : [],
        right: Array.isArray(result.right) ? result.right : [],
        pose: Array.isArray(result.pose) ? result.pose : [],
        detectedHands: Number(result.detectedHands || 0),
        fps: typeof result.fps === 'number' ? result.fps : undefined,
        timestamp: typeof result.timestamp === 'number' ? result.timestamp : Date.now(),
        poseFrameAge: typeof result.poseFrameAge === 'number' ? result.poseFrameAge : undefined,
        poseVisible: typeof result.poseVisible === 'number' ? result.poseVisible : undefined,
      };
      dispatch(payload);
    },
    [dispatch],
  );

  if (!permissionGranted) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator color="#FFFFFF" />
        <Text style={styles.helpText}>Requesting camera permission...</Text>
      </View>
    );
  }

  if (!device) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator color="#FFFFFF" />
        <Text style={styles.helpText}>Preparing {cameraFacing} camera...</Text>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <stack.CameraView
        style={StyleSheet.absoluteFill}
        isActive
        device={device}
        pixelFormat="yuv"
        fps={30}
        frameProcessor={frameProcessor}
        frameProcessorFps={15}
      />
    </View>
  );
}

export default function NativeLandmarkCamera({ cameraFacing, onLandmarks, fallback }: NativeLandmarkCameraProps) {
  const nativeLoad = useMemo(() => loadNativeStack(), []);
  const stack = nativeLoad.stack;

  if (!stack) {
    return (
      <View style={styles.container}>
        {fallback ?? (
          <View style={styles.centered}>
            <Text style={styles.errorTitle}>Native MediaPipe not configured</Text>
            <Text style={styles.helpText}>
              {nativeLoad.reason ??
                'Install react-native-vision-camera, react-native-worklets-core, and a Hands+Pose frame-processor plugin.'}
            </Text>
          </View>
        )}
      </View>
    );
  }

  return <NativeLandmarkCameraRuntime stack={stack} cameraFacing={cameraFacing} onLandmarks={onLandmarks} />;
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#000000',
  },
  centered: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
  },
  errorTitle: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '700',
    textAlign: 'center',
  },
  helpText: {
    marginTop: 8,
    color: '#E5E5E5',
    fontSize: 13,
    textAlign: 'center',
  },
});
