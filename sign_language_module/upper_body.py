import cv2
import numpy as np
import os
import mediapipe as mp
from datetime import datetime
import time

# --- CONFIGURATION ---
SIGNS_TO_RECORD = ["You","Sorry"]
OUTPUT_PATH = "testing"
SAMPLES_PER_SIGN = 20  # Slightly more samples recommended

# Recording settings
VIDEO_LENGTH = 3
FPS = 30
FRAME_WIDTH = 1280
FRAME_HEIGHT = 720
SEQUENCE_LENGTH = 30
# Detection settings
MIN_DETECTION_CONFIDENCE = 0.3
MIN_TRACKING_CONFIDENCE = 0.3
MIN_DETECTION_THRESHOLD = 0.3
# ---------------------

mp_hands = mp.solutions.hands
mp_pose = mp.solutions.pose  # NEW: Pose detection
mp_drawing = mp.solutions.drawing_utils
mp_drawing_styles = mp.solutions.drawing_styles

def extract_keypoints(hand_results, pose_results):
    """
    Extract 225 features:
    - 126 hand landmarks (21×3D×2 hands)
    - 99 upper body landmarks (33 pose points×3D)
    """
    # Hands (same as before)
    lh = np.zeros(63)
    rh = np.zeros(63)
    
    if hand_results.multi_hand_landmarks:
        for idx, hand_landmarks in enumerate(hand_results.multi_hand_landmarks):
            hand_array = np.array([[lm.x, lm.y, lm.z] for lm in hand_landmarks.landmark]).flatten()
            if idx == 0:
                lh = hand_array
            elif idx == 1:
                rh = hand_array
    
    # Upper Body Pose (NEW) - ALL 33 landmarks
    pose = np.zeros(99)  # 33 landmarks × 3 coords
    
    if pose_results.pose_landmarks:
        pose_landmarks = pose_results.pose_landmarks.landmark
        pose_array = []
        
        # Extract all 33 pose landmarks
        for landmark in pose_landmarks:
            pose_array.extend([landmark.x, landmark.y, landmark.z])
        
        pose = np.array(pose_array)  # Should be exactly 99 features (33×3)
    
    return np.concatenate([lh, rh, pose])  # Total: 126 + 99 = 225

class UpperBodyKeypointCollector:
    def __init__(self):
        self.current_sign = None
        self.current_sample = 0
        self.recording = False
        self.countdown = 0
        self.recorded_keypoints = []
        self.recorded_frames = []
        self.detection_count = 0
        self.total_frames = 0
        
        os.makedirs(OUTPUT_PATH, exist_ok=True)
        
        self.cap = cv2.VideoCapture(0)
        self.cap.set(cv2.CAP_PROP_FRAME_WIDTH, FRAME_WIDTH)
        self.cap.set(cv2.CAP_PROP_FRAME_HEIGHT, FRAME_HEIGHT)
        self.cap.set(cv2.CAP_PROP_FPS, FPS)
        
        if not self.cap.isOpened():
            raise Exception("Could not open camera!")
        
        print("🎥 Upper Body Keypoint Collector initialized!")
        print("💪 Captures: Hands + Shoulders + Elbows + Torso")
        print(f"📊 Features: 225 (126 hands + 99 upper body)")
        print(f"📊 Resolution: {FRAME_WIDTH}x{FRAME_HEIGHT} @ {FPS}fps\n")
    
    def get_existing_samples(self, sign):
        sign_path = os.path.join(OUTPUT_PATH, sign)
        if not os.path.exists(sign_path):
            return 0
        return len([f for f in os.listdir(sign_path) if f.endswith('.npy')])
    
    def draw_ui(self, frame, hands_detected, pose_detected, detection_rate):
        h, w = frame.shape[:2]
        
        # Top bar
        overlay = frame.copy()
        cv2.rectangle(overlay, (0, 0), (w, 140), (40, 40, 40), -1)
        cv2.addWeighted(overlay, 0.7, frame, 0.3, 0, frame)
        
        # Current sign and progress
        if self.current_sign:
            existing = self.get_existing_samples(self.current_sign)
            total = SAMPLES_PER_SIGN
            
            sign_text = f"Sign: {self.current_sign} ({existing}/{total})"
            cv2.putText(frame, sign_text, (20, 40), 
                       cv2.FONT_HERSHEY_SIMPLEX, 1.2, (255, 255, 255), 2)
            
            # Progress bar
            progress = existing / total
            bar_width = 400
            bar_x, bar_y = 20, 70
            cv2.rectangle(frame, (bar_x, bar_y), (bar_x + bar_width, bar_y + 30), 
                         (60, 60, 60), -1)
            cv2.rectangle(frame, (bar_x, bar_y), 
                         (bar_x + int(bar_width * progress), bar_y + 30), 
                         (0, 255, 0), -1)
            cv2.rectangle(frame, (bar_x, bar_y), (bar_x + bar_width, bar_y + 30), 
                         (255, 255, 255), 2)
        
        # Detection status (NEW: Shows both hands and pose)
        hands_status = "✓ HANDS" if hands_detected else "✗ NO HANDS"
        hands_color = (0, 255, 0) if hands_detected else (0, 0, 255)
        
        pose_status = "✓ BODY" if pose_detected else "✗ NO BODY"
        pose_color = (0, 255, 0) if pose_detected else (0, 0, 255)
        
        cv2.putText(frame, hands_status, (w - 350, 40), 
                   cv2.FONT_HERSHEY_SIMPLEX, 0.8, hands_color, 2)
        cv2.putText(frame, pose_status, (w - 350, 75), 
                   cv2.FONT_HERSHEY_SIMPLEX, 0.8, pose_color, 2)
        
        # Detection rate
        rate_text = f"Quality: {detection_rate:.0f}%"
        rate_color = (0, 255, 0) if detection_rate > 70 else (0, 165, 255) if detection_rate > 40 else (0, 0, 255)
        cv2.putText(frame, rate_text, (w - 350, 110), 
                   cv2.FONT_HERSHEY_SIMPLEX, 0.8, rate_color, 2)
        
        # Recording indicator
        if self.recording:
            if self.countdown > 0:
                countdown_text = str(self.countdown)
                text_size = cv2.getTextSize(countdown_text, cv2.FONT_HERSHEY_SIMPLEX, 5, 10)[0]
                text_x = (w - text_size[0]) // 2
                text_y = (h + text_size[1]) // 2
                cv2.putText(frame, countdown_text, (text_x, text_y), 
                           cv2.FONT_HERSHEY_SIMPLEX, 5, (0, 255, 255), 10)
            else:
                cv2.circle(frame, (w - 50, 170), 20, (0, 0, 255), -1)
                cv2.putText(frame, "REC", (w - 100, 180), 
                           cv2.FONT_HERSHEY_SIMPLEX, 0.7, (0, 0, 255), 2)
                
                frame_text = f"{len(self.recorded_keypoints)}/{SEQUENCE_LENGTH}"
                cv2.putText(frame, frame_text, (w - 120, 210), 
                           cv2.FONT_HERSHEY_SIMPLEX, 0.6, (255, 255, 255), 2)
        
        # Instructions
        overlay_bottom = frame.copy()
        cv2.rectangle(overlay_bottom, (0, h - 120), (w, h), (40, 40, 40), -1)
        cv2.addWeighted(overlay_bottom, 0.7, frame, 0.3, 0, frame)
        
        instructions = [
            "SPACE: Record | N: Next Sign | Q: Quit | R: Redo Last | V: View Last",
            "💪 Stand 3-4 feet back, keep shoulders visible",
            "💾 Saves 225 features (hands + upper body)"
        ]
        
        for i, text in enumerate(instructions):
            cv2.putText(frame, text, (20, h - 90 + i * 30), 
                       cv2.FONT_HERSHEY_SIMPLEX, 0.55, (255, 255, 255), 1)
    
    def start_recording(self):
        self.recording = True
        self.countdown = 3
        self.recorded_keypoints = []
        self.recorded_frames = []
        self.detection_count = 0
        self.total_frames = 0
        print(f"\n⏱️  Get ready! Recording in 3...")
    
    def save_recording(self):
        if len(self.recorded_keypoints) == 0:
            print("❌ No keypoints recorded!")
            return False
        
        detection_rate = (self.detection_count / self.total_frames * 100) if self.total_frames > 0 else 0
        
        if detection_rate < MIN_DETECTION_THRESHOLD * 100:
            print(f"\n⚠️  LOW DETECTION RATE: {detection_rate:.1f}%")
            print(f"   Minimum required: {MIN_DETECTION_THRESHOLD * 100:.0f}%")
            print("   Recording NOT saved. Improve visibility and try again.")
            return False
        
        sequence = np.array(self.recorded_keypoints)
        
        # Pad or crop to SEQUENCE_LENGTH
        if len(sequence) < SEQUENCE_LENGTH:
            padding = np.zeros((SEQUENCE_LENGTH - len(sequence), 225))
            sequence = np.vstack([sequence, padding])
        else:
            sequence = sequence[:SEQUENCE_LENGTH]
        
        # Verify shape
        assert sequence.shape == (30, 225), f"Wrong shape: {sequence.shape}"
        
        sign_path = os.path.join(OUTPUT_PATH, self.current_sign)
        os.makedirs(sign_path, exist_ok=True)
        
        timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
        existing = self.get_existing_samples(self.current_sign)
        filename = f"{self.current_sign}_{existing + 1:03d}_{timestamp}.npy"
        filepath = os.path.join(sign_path, filename)
        
        np.save(filepath, sequence)
        
        if self.recorded_frames:
            preview_path = filepath.replace('.npy', '_preview.jpg')
            cv2.imwrite(preview_path, self.recorded_frames[len(self.recorded_frames)//2])
        
        print(f"\n✅ SAVED: {filename}")
        print(f"   Detection rate: {detection_rate:.1f}%")
        print(f"   Keypoints shape: {sequence.shape}")
        print(f"   Progress: {existing + 1}/{SAMPLES_PER_SIGN}")
        
        return True
    
    def delete_last_recording(self):
        sign_path = os.path.join(OUTPUT_PATH, self.current_sign)
        if not os.path.exists(sign_path):
            print("❌ No recordings to delete!")
            return
        
        files = sorted([f for f in os.listdir(sign_path) if f.endswith('.npy')])
        if not files:
            print("❌ No recordings to delete!")
            return
        
        last_file = os.path.join(sign_path, files[-1])
        preview_file = last_file.replace('.npy', '_preview.jpg')
        
        os.remove(last_file)
        if os.path.exists(preview_file):
            os.remove(preview_file)
        
        print(f"🗑️  Deleted: {files[-1]}")
    
    def run(self):
        print("\n" + "=" * 70)
        print("🎬 UPPER BODY KEYPOINT COLLECTOR")
        print("=" * 70)
        print(f"\n📝 Signs to record: {', '.join(SIGNS_TO_RECORD)}")
        print(f"📊 Target: {SAMPLES_PER_SIGN} samples per sign")
        print(f"⏱️  Recording: {SEQUENCE_LENGTH} frames")
        print(f"💾 Format: .npy files (225 features per frame)")
        print("\n" + "=" * 70 + "\n")
        
        sign_idx = 0
        self.current_sign = SIGNS_TO_RECORD[sign_idx]
        
        print(f"📌 Current sign: {self.current_sign}")
        print(f"   Existing samples: {self.get_existing_samples(self.current_sign)}/{SAMPLES_PER_SIGN}")
        
        with mp_hands.Hands(
            model_complexity=1,
            min_detection_confidence=MIN_DETECTION_CONFIDENCE,
            min_tracking_confidence=MIN_TRACKING_CONFIDENCE,
            max_num_hands=2
        ) as hands, mp_pose.Pose(
            model_complexity=1,
            min_detection_confidence=MIN_DETECTION_CONFIDENCE,
            min_tracking_confidence=MIN_TRACKING_CONFIDENCE
        ) as pose:
            
            last_countdown_update = time.time()
            detection_history = []
            
            while self.cap.isOpened():
                ret, frame = self.cap.read()
                if not ret:
                    break
                
                frame = cv2.flip(frame, 1)
                
                # Process with MediaPipe
                image = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
                image.flags.writeable = False
                hand_results = hands.process(image)
                pose_results = pose.process(image)
                image.flags.writeable = True
                
                # Extract keypoints
                keypoints = extract_keypoints(hand_results, pose_results)
                
                # Draw landmarks
                hands_detected = hand_results.multi_hand_landmarks is not None
                pose_detected = pose_results.pose_landmarks is not None
                
                if hands_detected:
                    for hand_landmarks in hand_results.multi_hand_landmarks:
                        mp_drawing.draw_landmarks(
                            frame, hand_landmarks, mp_hands.HAND_CONNECTIONS,
                            mp_drawing_styles.get_default_hand_landmarks_style(),
                            mp_drawing_styles.get_default_hand_connections_style()
                        )
                
                if pose_detected:
                    mp_drawing.draw_landmarks(
                        frame, pose_results.pose_landmarks, mp_pose.POSE_CONNECTIONS,
                        mp_drawing_styles.get_default_pose_landmarks_style()
                    )
                
                both_detected = hands_detected and pose_detected
                detection_history.append(1 if both_detected else 0)
                if len(detection_history) > 30:
                    detection_history.pop(0)
                detection_rate = np.mean(detection_history) * 100
                
                # Handle recording
                if self.recording:
                    if self.countdown > 0:
                        if time.time() - last_countdown_update >= 1.0:
                            self.countdown -= 1
                            last_countdown_update = time.time()
                            if self.countdown > 0:
                                print(f"   {self.countdown}...")
                            else:
                                print("   🎬 Recording!")
                    else:
                        self.recorded_keypoints.append(keypoints)
                        self.recorded_frames.append(frame.copy())
                        self.total_frames += 1
                        if both_detected:
                            self.detection_count += 1
                        
                        if len(self.recorded_keypoints) >= SEQUENCE_LENGTH:
                            self.recording = False
                            if self.save_recording():
                                if self.get_existing_samples(self.current_sign) >= SAMPLES_PER_SIGN:
                                    print(f"\n🎉 Completed '{self.current_sign}'!")
                                    sign_idx += 1
                                    if sign_idx < len(SIGNS_TO_RECORD):
                                        self.current_sign = SIGNS_TO_RECORD[sign_idx]
                                        print(f"\n📌 Next sign: {self.current_sign}")
                                        print(f"   Existing: {self.get_existing_samples(self.current_sign)}/{SAMPLES_PER_SIGN}")
                                    else:
                                        print("\n🎉🎉🎉 ALL DONE! 🎉🎉🎉")
                                        break
                
                self.draw_ui(frame, hands_detected, pose_detected, detection_rate)
                cv2.imshow('Upper Body Collection', frame)
                
                key = cv2.waitKey(1) & 0xFF
                
                if key == ord('q'):
                    print("\n👋 Exiting...")
                    break
                elif key == ord(' ') and not self.recording:
                    self.start_recording()
                elif key == ord('n') and not self.recording:
                    sign_idx = (sign_idx + 1) % len(SIGNS_TO_RECORD)
                    self.current_sign = SIGNS_TO_RECORD[sign_idx]
                    print(f"\n📌 Switched to: {self.current_sign}")
                elif key == ord('r') and not self.recording:
                    self.delete_last_recording()
        
        self.cap.release()
        cv2.destroyAllWindows()
        
        print("\n" + "=" * 70)
        print("📊 COLLECTION SUMMARY")
        print("=" * 70)
        for sign in SIGNS_TO_RECORD:
            count = self.get_existing_samples(sign)
            status = "✅" if count >= SAMPLES_PER_SIGN else "⚠️"
            print(f"{status} {sign}: {count}/{SAMPLES_PER_SIGN}")
        print("=" * 70)
        print(f"\n💾 Data saved to: {OUTPUT_PATH}")

if __name__ == "__main__":
    try:
        collector = UpperBodyKeypointCollector()
        collector.run()
    except KeyboardInterrupt:
        print("\n\n⚠️  Interrupted")
    except Exception as e:
        print(f"\n❌ Error: {e}")
        import traceback
        traceback.print_exc()