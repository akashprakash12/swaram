import * as Speech from 'expo-speech';

export function speakOffline(text: string) {
  if (!text.trim()) {
    return;
  }

  Speech.speak(text, {
    pitch: 1.0,
    rate: 0.9,
    language: 'ml-IN',
  });
}

export function stopSpeech() {
  Speech.stop();
}
