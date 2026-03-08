import { loadTensorflowModel, TensorflowModel } from 'react-native-fast-tflite';
import { applyScaler } from './inferenceHelper';

let modelRef: TensorflowModel | null = null;
let labelsRef: string[] = [];
let expectedInputElements: number | null = null;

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
    modelRef = await loadTensorflowModel(require('../../assets/model/model.tflite'));
    const firstInputShape = modelRef.inputs?.[0]?.shape ?? null;
    if (firstInputShape && firstInputShape.length > 0) {
      const resolvedShape = firstInputShape.map((value) => (value > 0 ? value : 1));
      expectedInputElements = resolvedShape.reduce((acc, value) => acc * value, 1);
    } else {
      expectedInputElements = null;
    }
    return true;
  } catch {
    modelRef = null;
    expectedInputElements = null;
    return false;
  }
}

export async function runNativeInference(input: Float32Array): Promise<{ label: string; confidence: number } | null> {
  if (!modelRef) {
    return null;
  }

  try {
    if (expectedInputElements !== null && input.length !== expectedInputElements) {
      return null;
    }

    const scaledInput = applyScaler(input);
    for (let i = 0; i < scaledInput.length; i += 1) {
      if (!Number.isFinite(scaledInput[i])) {
        return null;
      }
    }

    const outputs = modelRef.runSync([scaledInput]);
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
    return { label, confidence: bestConfidence };
  } catch (error) {
    console.error('Native inference error:', error);
    return null;
  }
}