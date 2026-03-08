import { loadTensorflowModel, TensorflowModel } from 'react-native-fast-tflite';
import { applyScalerTo } from './inferenceHelper';

let modelRef: TensorflowModel | null = null;
let labelsRef: string[] = [];
let expectedInputElements: number | null = null;
let scaledInputBuffer: Float32Array | null = null;
const DEBUG_NATIVE_INFERENCE = true;

function debugNativeLog(...parts: Array<string | number>) {
  if (!DEBUG_NATIVE_INFERENCE) {
    return;
  }
  console.log('[NATIVE-INFER]', ...parts);
}

function toNumberArray(value: unknown): number[] | null {
  if (value instanceof Float32Array || value instanceof Float64Array) {
    return Array.from(value);
  }

  if (Array.isArray(value) && value.length > 0 && value.every((item) => typeof item === 'number')) {
    return value as number[];
  }

  if (typeof value === 'object' && value !== null && 'data' in value) {
    const data = (value as { data?: unknown }).data;
    return toNumberArray(data);
  }

  return null;
}

function extractProbabilities(outputs: unknown): number[] | null {
  const direct = toNumberArray(outputs);
  if (direct && direct.length > 0) {
    return direct;
  }

  if (Array.isArray(outputs)) {
    for (const output of outputs) {
      const parsed = toNumberArray(output);
      if (parsed && parsed.length > 0) {
        return parsed;
      }
    }
  }

  return null;
}

export async function initializeNativeInference(labels: string[]): Promise<boolean> {
  try {
    labelsRef = labels;
    try {
      modelRef = await loadTensorflowModel(require('../../assets/model/model.tflite'), 'nnapi');
    } catch {
      modelRef = await loadTensorflowModel(require('../../assets/model/model.tflite'));
    }
    const firstInputShape = modelRef.inputs?.[0]?.shape ?? null;
    if (firstInputShape && firstInputShape.length > 0) {
      const resolvedShape = firstInputShape.map((value) => (value > 0 ? value : 1));
      expectedInputElements = resolvedShape.reduce((acc, value) => acc * value, 1);
      scaledInputBuffer = new Float32Array(expectedInputElements);
    } else {
      expectedInputElements = null;
      scaledInputBuffer = null;
    }
    debugNativeLog('model loaded', 'expectedInput=', expectedInputElements ?? 'unknown', 'labels=', labelsRef.length);
    return true;
  } catch {
    modelRef = null;
    expectedInputElements = null;
    scaledInputBuffer = null;
    debugNativeLog('model load failed');
    return false;
  }
}

export async function runNativeInference(input: Float32Array): Promise<{ label: string; confidence: number } | null> {
  if (!modelRef) {
    return null;
  }

  try {
    const startedAt = Date.now();
    if (expectedInputElements !== null && input.length !== expectedInputElements) {
      debugNativeLog('input length mismatch', 'got=', input.length, 'expected=', expectedInputElements);
      return null;
    }

    const scaledInput = scaledInputBuffer && scaledInputBuffer.length === input.length
      ? applyScalerTo(input, scaledInputBuffer)
      : applyScalerTo(input, new Float32Array(input.length));
    for (let i = 0; i < scaledInput.length; i += 1) {
      if (!Number.isFinite(scaledInput[i])) {
        debugNativeLog('non-finite value detected at', i);
        return null;
      }
    }

    let outputs: unknown;
    try {
      outputs = await modelRef.run([scaledInput]);
    } catch {
      outputs = modelRef.runSync([scaledInput]);
    }
    const probs = extractProbabilities(outputs);

    if (!probs || probs.length === 0) {
      return null;
    }

    let bestIndex = 0;
    let bestConfidence = Number(probs[0] ?? 0);

    for (let index = 1; index < probs.length; index += 1) {
      const confidence = Number(probs[index]);
      if (confidence > bestConfidence) {
        bestConfidence = confidence;
        bestIndex = index;
      }
    }

    const label = labelsRef[bestIndex] ?? `Class_${bestIndex}`;
    debugNativeLog('ok', label, 'conf=', bestConfidence.toFixed(4), 'ms=', Date.now() - startedAt);
    return { label, confidence: bestConfidence };
  } catch (error) {
    console.error('Native inference error:', error);
    debugNativeLog('exception');
    return null;
  }
}