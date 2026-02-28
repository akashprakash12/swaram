import cv2
import numpy as np
import os
import mediapipe as mp
from tensorflow.keras.models import load_model

# --- CONFIGURATION ---
MODEL_PATH = "action.h5"
# CRITICAL: Load actions in same order as training (alphabetically sorted)
ACTIONS = np.array(sorted(os.listdir('augmented_data_new')))
THRESHOLD = 0.85  # Increased for better confidence
# ---------------------

model = load_model(MODEL_PATH)
mp_holistic = mp.solutions.holistic
mp_drawing = mp.solutions.drawing_utils

def extract_keypoints(results):
    pose = np.array([[res.x, res.y, res.z, res.visibility] for res in results.pose_landmarks.landmark]).flatten() if results.pose_landmarks else np.zeros(33*4)
    lh = np.array([[res.x, res.y, res.z] for res in results.left_hand_landmarks.landmark]).flatten() if results.left_hand_landmarks else np.zeros(21*3)
    rh = np.array([[res.x, res.y, res.z] for res in results.right_hand_landmarks.landmark]).flatten() if results.right_hand_landmarks else np.zeros(21*3)
    return np.concatenate([pose, lh, rh])

# Variables
sequence = []
predictions = []
current_display_text = "Waiting..."
last_action = None
action_cooldown = 0

cap = cv2.VideoCapture(0)

print("📷 Live Testing Started... Press 'q' to quit.")
print(f"📋 Loaded Actions: {ACTIONS}")

with mp_holistic.Holistic(min_detection_confidence=0.5, min_tracking_confidence=0.5) as holistic:
    while cap.isOpened():
        ret, frame = cap.read()
        if not ret: break

        # 1. MediaPipe Processing
        image = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
        image.flags.writeable = False
        results = holistic.process(image)
        image.flags.writeable = True
        image = cv2.cvtColor(image, cv2.COLOR_RGB2BGR)

        # 2. Draw Landmarks (Visual feedback)
        mp_drawing.draw_landmarks(image, results.left_hand_landmarks, mp_holistic.HAND_CONNECTIONS)
        mp_drawing.draw_landmarks(image, results.right_hand_landmarks, mp_holistic.HAND_CONNECTIONS)

        # 3. Prediction Logic (IMPROVED)
        keypoints = extract_keypoints(results)
        sequence.append(keypoints)
        sequence = sequence[-30:] # Keep last 30 frames

        if len(sequence) == 30:
            res = model.predict(np.expand_dims(sequence, axis=0), verbose=0)[0]
            predicted_class = np.argmax(res)
            confidence = res[predicted_class]
            
            predictions.append(predicted_class)
            predictions = predictions[-10:]  # Keep last 10 for analysis

            # Majority Voting: Check if last 5 predictions agree (at least 3/5)
            if len(predictions) >= 5:
                recent = predictions[-5:]
                unique, counts = np.unique(recent, return_counts=True)
                most_common_idx = unique[np.argmax(counts)]
                max_count = np.max(counts)
                
                # Only update if:
                # 1. Majority agrees (3+ out of 5)
                # 2. Confidence is high enough
                # 3. Cooldown period has passed (prevents spam)
                if max_count >= 3 and confidence > THRESHOLD:
                    new_action = ACTIONS[most_common_idx]
                    
                    # Update display if it's a new action or cooldown expired
                    if new_action != last_action or action_cooldown == 0:
                        current_display_text = new_action
                        last_action = new_action
                        action_cooldown = 20  # Wait 20 frames before same action
                        print(f"✅ Detected: {new_action} (Confidence: {confidence:.2%})")

        # Decrease cooldown
        if action_cooldown > 0:
            action_cooldown -= 1

        # 4. Display Result (Single Word Only)
        # Draw a colored box at the top
        cv2.rectangle(image, (0,0), (640, 60), (245, 117, 16), -1)
        
        # Print the single word in the center of the box
        cv2.putText(image, current_display_text, (20, 45), 
                   cv2.FONT_HERSHEY_SIMPLEX, 1.5, (255, 255, 255), 3, cv2.LINE_AA)
        
        # Optional: Show confidence bar
        if len(sequence) == 30:
            bar_width = int(confidence * 300)
            cv2.rectangle(image, (20, 70), (20 + bar_width, 85), (0, 255, 0), -1)
            cv2.putText(image, f"{confidence:.0%}", (330, 82), 
                       cv2.FONT_HERSHEY_SIMPLEX, 0.5, (255, 255, 255), 1, cv2.LINE_AA)
        
        cv2.imshow('Sign Language Prototype', image)

        if cv2.waitKey(10) & 0xFF == ord('q'):
            break

cap.release()
cv2.destroyAllWindows()