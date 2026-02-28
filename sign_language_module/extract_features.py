import cv2
import numpy as np
import os
import mediapipe as mp

# --- CONFIGURATION ---
# The classes you selected
TARGET_CLASSES = ['Baby', 'Brother', 'Car', 'Dress', 'dry', 'Friday', 'happy', 'Hat', 'he', 'healthy', 'I', 'it', 'loud', 'Man', 'Monday', 'quiet', 'Saturday', 'she', 'Shirt', 'sick', 'Skirt', 'Suit', 'Sunday', 'Thursday', 'Today', 'Tuesday', 'Wednesday', 'you']

# Path where your videos are currently stored
RAW_DATA_PATH = "raw_data"
# Path where we will save the numeric data
OUTPUT_PATH = "keypoint_data"

# Fixed length for the LSTM model (1 second @ 30fps)
SEQUENCE_LENGTH = 30  
# ---------------------

# Setup MediaPipe
mp_holistic = mp.solutions.holistic

def extract_keypoints(results):
    """
    Extracts 258 landmarks: Pose (33*4), Left Hand (21*3), Right Hand (21*3).
    Face mesh is skipped to prevent noise.
    """
    # Pose (33 points * 4 dims [x,y,z,visibility])
    if results.pose_landmarks:
        pose = np.array([[res.x, res.y, res.z, res.visibility] for res in results.pose_landmarks.landmark]).flatten()
    else:
        pose = np.zeros(33 * 4)

    # Left Hand (21 points * 3 dims)
    if results.left_hand_landmarks:
        lh = np.array([[res.x, res.y, res.z] for res in results.left_hand_landmarks.landmark]).flatten()
    else:
        lh = np.zeros(21 * 3)

    # Right Hand (21 points * 3 dims)
    if results.right_hand_landmarks:
        rh = np.array([[res.x, res.y, res.z] for res in results.right_hand_landmarks.landmark]).flatten()
    else:
        rh = np.zeros(21 * 3)

    return np.concatenate([pose, lh, rh])

def get_actual_folder_name(path, target_name):
    """Helper to find folder 'Car' even if we look for 'car'"""
    if not os.path.exists(path): return None
    for folder in os.listdir(path):
        if folder.lower() == target_name.lower():
            return folder
    return None

# --- MAIN EXECUTION ---
print(f"🚀 Starting Extraction for: {TARGET_CLASSES}")

with mp_holistic.Holistic(min_detection_confidence=0.5, min_tracking_confidence=0.5) as holistic:
    
    for target in TARGET_CLASSES:
        # Find the actual folder name (ignoring case)
        actual_folder = get_actual_folder_name(RAW_DATA_PATH, target)
        
        if not actual_folder:
            print(f"❌ Error: Could not find folder for '{target}' in '{RAW_DATA_PATH}'")
            continue
            
        class_path = os.path.join(RAW_DATA_PATH, actual_folder)
        save_path = os.path.join(OUTPUT_PATH, target) # Always save as lowercase
        os.makedirs(save_path, exist_ok=True)
        
        # Get all video files
        video_files = [f for f in os.listdir(class_path) if f.lower().endswith(('.mp4', '.mov', '.avi'))]
        print(f"   📂 Processing '{actual_folder}': Found {len(video_files)} videos.")

        for video_name in video_files:
            video_path = os.path.join(class_path, video_name)
            cap = cv2.VideoCapture(video_path)
            
            sequence = []
            
            # Read all frames
            while cap.isOpened():
                ret, frame = cap.read()
                if not ret: break
                
                # Make detections
                image = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
                results = holistic.process(image)
                
                # Extract results
                keypoints = extract_keypoints(results)
                sequence.append(keypoints)
                
            cap.release()
            
            # --- POST-PROCESSING ---
            # 1. Skip empty videos
            if len(sequence) == 0:
                print(f"      ⚠️ Warning: {video_name} was empty/unreadable.")
                continue
                
            np_sequence = np.array(sequence)
            
            # 2. Normalize Length to 30 frames
            # If shorter, pad with zeros
            if len(sequence) < SEQUENCE_LENGTH:
                padding = np.zeros((SEQUENCE_LENGTH - len(sequence), 258))
                np_sequence = np.vstack((np_sequence, padding))
            # If longer, crop to first 30 frames
            else:
                np_sequence = np_sequence[:SEQUENCE_LENGTH]
                
            # 3. Save to disk
            save_filename = os.path.splitext(video_name)[0]
            np.save(os.path.join(save_path, save_filename), np_sequence)

print("\n✅ Feature Extraction Complete!")
print(f"   Data saved to: {os.path.abspath(OUTPUT_PATH)}")
print("   You are now ready for Step 3: Augmentation.")