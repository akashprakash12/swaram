import cv2
import numpy as np
import os
import mediapipe as mp
from tensorflow.keras.models import load_model
import time
import threading
import queue
import pyttsx3

# --- OFFLINE CONFIG ---
MODEL_PATH = "action_upper_body_robust.h5"
DATA_DIR = "augmented_testing"
THRESHOLD = 0.70
CONFIDENCE_WINDOW = 7
MIN_CONFIDENCE_COUNT = 4
NO_HAND_TIMEOUT = 2.0

ENABLE_MALAYALAM_OUTPUT = True
ENABLE_TTS = True

# Map your trained class labels -> Malayalam words/phrases.
# IMPORTANT: keys must match folder names in DATA_DIR exactly.
MALAYALAM_WORD_MAP = {
    "You": "നീ",
    "Sorry": "ക്ഷമിക്കണം"
}

# Optional phrase-level smoothing for better natural output.
PHRASE_MAP = {
    ("You", "Sorry"): "നീ ക്ഷമിക്കണം"
}
# ----------------------

mp_hands = mp.solutions.hands
mp_pose = mp.solutions.pose
mp_drawing = mp.solutions.drawing_utils
mp_drawing_styles = mp.solutions.drawing_styles


def extract_keypoints(hand_results, pose_results):
    lh = np.zeros(63)
    rh = np.zeros(63)

    if hand_results.multi_hand_landmarks:
        for idx, hand_landmarks in enumerate(hand_results.multi_hand_landmarks):
            hand_array = np.array([[lm.x, lm.y, lm.z] for lm in hand_landmarks.landmark]).flatten()
            if idx == 0:
                lh = hand_array
            elif idx == 1:
                rh = hand_array

    pose = np.zeros(99)
    if pose_results.pose_landmarks:
        pose_array = []
        for landmark in pose_results.pose_landmarks.landmark:
            pose_array.extend([landmark.x, landmark.y, landmark.z])
        pose = np.array(pose_array)

    return np.concatenate([lh, rh, pose])  # 225 features


def words_to_sentence(detected_words):
    if not detected_words:
        return ""

    phrase_key = tuple(detected_words)
    if ENABLE_MALAYALAM_OUTPUT and phrase_key in PHRASE_MAP:
        return PHRASE_MAP[phrase_key]

    if ENABLE_MALAYALAM_OUTPUT:
        mapped = [MALAYALAM_WORD_MAP.get(word, word) for word in detected_words]
        return " ".join(mapped)

    return " ".join(detected_words)


def start_tts_worker():
    if not ENABLE_TTS:
        return None, None

    q = queue.Queue()

    def worker():
        engine = pyttsx3.init()
        engine.setProperty("rate", 145)
        while True:
            item = q.get()
            if item is None:
                break
            try:
                engine.say(item)
                engine.runAndWait()
            except Exception as error:
                print(f"⚠️ TTS error: {error}")
            q.task_done()

    thread = threading.Thread(target=worker, daemon=True)
    thread.start()
    return q, thread


def main():
    if not os.path.exists(DATA_DIR):
        raise FileNotFoundError(f"'{DATA_DIR}' not found. Train data folders are required for class order.")

    actions = np.array(sorted(os.listdir(DATA_DIR)))
    print(f"📚 Classes: {actions}")

    model = load_model(MODEL_PATH)
    print(f"✅ Loaded model: {MODEL_PATH}")
    print("🔌 OFFLINE mode enabled (no Gemini / no internet translation)")

    tts_queue, tts_thread = start_tts_worker()

    sequence = []
    predictions = []
    confidence_scores = []

    current_action = "Ready..."
    last_action = None
    action_cooldown = 0
    detected_words = []

    last_hand_time = time.time()
    final_sentence = ""

    frame_count = 0
    fps_start = time.time()
    fps = 0.0

    cap = cv2.VideoCapture(0)
    cap.set(cv2.CAP_PROP_FRAME_WIDTH, 1280)
    cap.set(cv2.CAP_PROP_FRAME_HEIGHT, 720)

    with mp_hands.Hands(
        model_complexity=1,
        min_detection_confidence=0.6,
        min_tracking_confidence=0.6,
        max_num_hands=2,
    ) as hands, mp_pose.Pose(
        model_complexity=1,
        min_detection_confidence=0.6,
        min_tracking_confidence=0.6,
    ) as pose:
        print("\n🎬 Offline real-time detection started")
        print("Keys: q=quit, r=reset")

        while cap.isOpened():
            ret, frame = cap.read()
            if not ret:
                break

            frame_count += 1
            if frame_count % 30 == 0:
                fps = 30 / (time.time() - fps_start)
                fps_start = time.time()

            frame = cv2.flip(frame, 1)
            image = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
            image.flags.writeable = False
            hand_results = hands.process(image)
            pose_results = pose.process(image)
            image.flags.writeable = True

            hands_present = hand_results.multi_hand_landmarks is not None
            pose_present = pose_results.pose_landmarks is not None

            if hands_present:
                last_hand_time = time.time()

                if final_sentence and not detected_words:
                    final_sentence = ""

                for hand_landmarks in hand_results.multi_hand_landmarks:
                    mp_drawing.draw_landmarks(
                        frame,
                        hand_landmarks,
                        mp_hands.HAND_CONNECTIONS,
                        mp_drawing_styles.get_default_hand_landmarks_style(),
                        mp_drawing_styles.get_default_hand_connections_style(),
                    )

                if pose_present:
                    mp_drawing.draw_landmarks(
                        frame,
                        pose_results.pose_landmarks,
                        mp_pose.POSE_CONNECTIONS,
                        landmark_drawing_spec=mp_drawing_styles.get_default_pose_landmarks_style(),
                    )

                keypoints = extract_keypoints(hand_results, pose_results)
                sequence.append(keypoints)
                sequence = sequence[-30:]

                if len(sequence) == 30:
                    try:
                        result = model.predict(np.expand_dims(sequence, axis=0), verbose=0)[0]
                        predicted_class = np.argmax(result)
                        confidence = float(result[predicted_class])

                        predictions.append(predicted_class)
                        confidence_scores.append(confidence)
                        predictions = predictions[-CONFIDENCE_WINDOW:]
                        confidence_scores = confidence_scores[-CONFIDENCE_WINDOW:]

                        if len(predictions) >= CONFIDENCE_WINDOW:
                            unique, counts = np.unique(predictions, return_counts=True)
                            if np.max(counts) >= MIN_CONFIDENCE_COUNT:
                                best_class = unique[np.argmax(counts)]
                                avg_conf = float(np.mean(confidence_scores))

                                if avg_conf > THRESHOLD:
                                    new_action = actions[best_class]
                                    if new_action != last_action or action_cooldown == 0:
                                        current_action = new_action
                                        last_action = new_action
                                        action_cooldown = 25
                                        detected_words.append(new_action)
                                        print(f"✅ Detected: {new_action} (conf={avg_conf:.2f})")
                    except Exception as error:
                        print(f"⚠️ Prediction error: {error}")
            else:
                if len(sequence) > 0:
                    sequence = []
                    predictions = []
                    confidence_scores = []

                if (time.time() - last_hand_time) > NO_HAND_TIMEOUT and detected_words:
                    current_action = "Processing..."
                    final_sentence = words_to_sentence(detected_words)
                    print(f"🗣️ Sentence: {final_sentence}")
                    if tts_queue is not None and final_sentence:
                        tts_queue.put(final_sentence)
                    detected_words = []

            if action_cooldown > 0:
                action_cooldown -= 1

            cv2.rectangle(frame, (0, 0), (frame.shape[1], 170), (40, 40, 40), -1)
            cv2.putText(frame, f"Action: {current_action}", (20, 40), cv2.FONT_HERSHEY_SIMPLEX, 1.0, (255, 255, 255), 2)
            cv2.putText(frame, f"Words: {' '.join(detected_words)}", (20, 75), cv2.FONT_HERSHEY_SIMPLEX, 0.7, (0, 255, 255), 2)
            cv2.putText(frame, f"Sentence: {final_sentence}", (20, 110), cv2.FONT_HERSHEY_SIMPLEX, 0.7, (120, 255, 120), 2)
            cv2.putText(frame, f"FPS: {fps:.1f}", (20, 145), cv2.FONT_HERSHEY_SIMPLEX, 0.6, (220, 220, 220), 2)

            status_text = "✓ Full Body" if (hands_present and pose_present) else "⚠ Hands Only" if hands_present else "✗ No Detection"
            status_color = (0, 255, 0) if (hands_present and pose_present) else (0, 165, 255) if hands_present else (0, 0, 255)
            cv2.putText(frame, status_text, (frame.shape[1] - 260, 35), cv2.FONT_HERSHEY_SIMPLEX, 0.7, status_color, 2)

            cv2.imshow("Sign -> Malayalam Speech (Offline)", frame)
            key = cv2.waitKey(10) & 0xFF

            if key == ord("q"):
                break
            if key == ord("r"):
                detected_words = []
                final_sentence = ""
                current_action = "Reset"
                print("🔄 Reset")

    cap.release()
    cv2.destroyAllWindows()

    if tts_queue is not None:
        tts_queue.put(None)
    if tts_thread is not None:
        tts_thread.join(timeout=2)

    print("✅ Session ended")


if __name__ == "__main__":
    main()
