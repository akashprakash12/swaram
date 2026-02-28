export type SignLabel = string;

export type NativeInferenceResult = {
  label: SignLabel;
  confidence: number;
};

export function pushRecognizedSign(current: SignLabel[], next: SignLabel): SignLabel[] {
  return [...current, next];
}

export async function initializeNativeInference(_labels: SignLabel[]): Promise<void> {
  // Native model runtime (TFLite/ONNX) should be initialized here.
}

export async function runNativeInference(_frameBytes: Uint8Array): Promise<NativeInferenceResult | null> {
  // Replace with your native module inference call.
  // Return null when no confident sign is detected.
  return null;
}
