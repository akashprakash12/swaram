import React, { useMemo, useState } from 'react';
import {
  StatusBar,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useCameraPermissions } from 'expo-camera';

import { DATASET_LABELS, DATASET_SOURCE, INFERENCE_MODE } from './src/constants/datasetConfig';
import HandLandmarkWebView from './src/components/HandLandmarkWebView';
import { signsToMalayalam } from './src/constants/malayalamMap';
import { pushRecognizedSign, SignLabel } from './src/services/signRecognizer';
import { speakOffline, stopSpeech } from './src/services/speech';

const AVAILABLE_SIGNS: SignLabel[] = DATASET_LABELS;

export default function App() {
  const [permission, requestPermission] = useCameraPermissions();
  const [sessionSigns, setSessionSigns] = useState<SignLabel[]>([]);
  const [liveLabel, setLiveLabel] = useState<string>('Ready');

  const sentenceMalayalam = useMemo(() => signsToMalayalam(sessionSigns), [sessionSigns]);

  const onMockDetect = (sign: SignLabel) => {
    setLiveLabel(sign);
    setSessionSigns((prev) => pushRecognizedSign(prev, sign));
  };

  const onSpeak = () => {
    speakOffline(sentenceMalayalam || '');
  };

  const onReset = () => {
    setSessionSigns([]);
    setLiveLabel('Ready');
    stopSpeech();
  };

  if (!permission) {
    return <SafeAreaView style={styles.container} />;
  }

  if (!permission.granted) {
    return (
      <SafeAreaView style={styles.containerCenter}>
        <StatusBar barStyle="light-content" />
        <Text style={styles.heading}>Offline Sign Voice</Text>
        <Text style={styles.subText}>Camera permission is required.</Text>
        <TouchableOpacity style={styles.primaryButton} onPress={requestPermission}>
          <Text style={styles.primaryText}>Allow Camera</Text>
        </TouchableOpacity>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      <StatusBar barStyle="light-content" />

      <View style={styles.headerCard}>
        <Text style={styles.heading}>Offline Sign → Malayalam Speech</Text>
        <Text style={styles.subText}>Live Sign: {liveLabel}</Text>
        <Text style={styles.metaText}>Dataset: {DATASET_SOURCE}</Text>
        <Text style={styles.metaText}>
          Inference: {INFERENCE_MODE === 'native' ? 'Native model' : 'Mock (tap labels)'}
        </Text>
      </View>

      <View style={styles.cameraWrap}>
        <HandLandmarkWebView />
      </View>

      <View style={styles.panel}>
        <Text style={styles.panelTitle}>Detected Signs</Text>
        <Text style={styles.panelValue}>{sessionSigns.join(' ') || 'No signs yet'}</Text>

        <Text style={styles.panelTitle}>Malayalam Output</Text>
        <Text style={styles.outputValue}>{sentenceMalayalam || '—'}</Text>
      </View>

      {INFERENCE_MODE === 'mock' && (
        <View style={styles.row}>
          {AVAILABLE_SIGNS.map((sign) => (
            <TouchableOpacity key={sign} style={styles.secondaryButton} onPress={() => onMockDetect(sign)}>
              <Text style={styles.secondaryText}>{sign}</Text>
            </TouchableOpacity>
          ))}
        </View>
      )}

      <View style={styles.row}>
        <TouchableOpacity style={styles.primaryButton} onPress={onSpeak}>
          <Text style={styles.primaryText}>Speak Malayalam</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.dangerButton} onPress={onReset}>
          <Text style={styles.primaryText}>Reset</Text>
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#111827',
    paddingHorizontal: 16,
    paddingTop: 8,
  },
  containerCenter: {
    flex: 1,
    backgroundColor: '#111827',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  heading: {
    color: '#ffffff',
    fontSize: 20,
    fontWeight: '700',
  },
  subText: {
    color: '#cbd5e1',
    marginTop: 6,
    fontSize: 14,
  },
  metaText: {
    color: '#94a3b8',
    marginTop: 4,
    fontSize: 12,
  },
  headerCard: {
    marginBottom: 12,
  },
  cameraWrap: {
    height: 280,
    borderRadius: 12,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: '#374151',
  },
  camera: {
    flex: 1,
  },
  panel: {
    marginTop: 14,
    backgroundColor: '#1f2937',
    borderRadius: 12,
    padding: 12,
  },
  panelTitle: {
    color: '#9ca3af',
    fontSize: 13,
    marginTop: 4,
  },
  panelValue: {
    color: '#f9fafb',
    fontSize: 16,
    marginTop: 4,
    fontWeight: '600',
  },
  outputValue: {
    color: '#22c55e',
    fontSize: 20,
    marginTop: 4,
    fontWeight: '700',
  },
  row: {
    marginTop: 12,
    flexDirection: 'row',
    gap: 10,
    justifyContent: 'space-between',
  },
  primaryButton: {
    flex: 1,
    backgroundColor: '#2563eb',
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
  },
  dangerButton: {
    width: 100,
    backgroundColor: '#dc2626',
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
  },
  primaryText: {
    color: '#fff',
    fontWeight: '700',
  },
  secondaryButton: {
    flex: 1,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#4b5563',
    backgroundColor: '#111827',
    paddingVertical: 10,
    alignItems: 'center',
  },
  secondaryText: {
    color: '#e5e7eb',
    fontWeight: '600',
  },
});
