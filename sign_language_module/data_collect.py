import cv2
import os
import time
import mediapipe as mp

# --- CONFIGURATION ---
# Your sign language words/classes
CLASSES = [
    'Happy'
]

OUTPUT_PATH = "raw_data_new"
VIDEOS_PER_CLASS = 20  # Record at least 10 videos per sign
VIDEO_DURATION = 2  # seconds (we'll crop to 1 second during processing)
# ---------------------

# Setup MediaPipe for visual feedback
mp_holistic = mp.solutions.holistic
mp_drawing = mp.solutions.drawing_utils

def countdown(seconds=3):
    """Visual countdown before recording"""
    for i in range(seconds, 0, -1):
        print(f"   Starting in {i}...")
        time.sleep(1)

def record_video(class_name, video_num, output_dir):
    """Records a single video for a class"""
    cap = cv2.VideoCapture(0)
    
    # Get video properties
    fps = int(cap.get(cv2.CAP_PROP_FPS)) or 30
    width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    
    # Setup video writer
    filename = os.path.join(output_dir, f"{video_num}.mp4")
    fourcc = cv2.VideoWriter_fourcc(*'mp4v')
    out = cv2.VideoWriter(filename, fourcc, fps, (width, height))
    
    frames_to_record = fps * VIDEO_DURATION
    frame_count = 0
    recording = False
    countdown_frames = fps * 3  # 3 second countdown
    
    print(f"\n🎬 Recording '{class_name}' - Video {video_num}")
    print("   Position yourself and get ready...")
    
    with mp_holistic.Holistic(min_detection_confidence=0.5) as holistic:
        while cap.isOpened():
            ret, frame = cap.read()
            if not ret:
                break
            
            # Flip for mirror effect
            frame = cv2.flip(frame, 1)
            
            # MediaPipe processing for visual feedback
            image_rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
            results = holistic.process(image_rgb)
            
            # Draw landmarks
            mp_drawing.draw_landmarks(frame, results.left_hand_landmarks, mp_holistic.HAND_CONNECTIONS,
                                     mp_drawing.DrawingSpec(color=(121,22,76), thickness=2, circle_radius=2),
                                     mp_drawing.DrawingSpec(color=(121,44,250), thickness=2))
            mp_drawing.draw_landmarks(frame, results.right_hand_landmarks, mp_holistic.HAND_CONNECTIONS,
                                     mp_drawing.DrawingSpec(color=(245,117,66), thickness=2, circle_radius=2),
                                     mp_drawing.DrawingSpec(color=(245,66,230), thickness=2))
            
            # Check if hands are detected
            hands_detected = results.left_hand_landmarks or results.right_hand_landmarks
            
            # Countdown phase
            if not recording and countdown_frames > 0:
                countdown_frames -= 1
                seconds_left = (countdown_frames // fps) + 1
                
                # Draw countdown
                cv2.rectangle(frame, (0, 0), (width, 100), (0, 0, 255), -1)
                cv2.putText(frame, f"GET READY: {seconds_left}", (50, 70),
                           cv2.FONT_HERSHEY_SIMPLEX, 2, (255, 255, 255), 4)
                
                if countdown_frames == 0:
                    recording = True
                    print("   🔴 RECORDING NOW - PERFORM THE SIGN!")
            
            # Recording phase
            elif recording:
                # Draw recording indicator
                cv2.rectangle(frame, (0, 0), (width, 80), (0, 255, 0), -1)
                cv2.putText(frame, f"RECORDING: {class_name}", (50, 55),
                           cv2.FONT_HERSHEY_SIMPLEX, 1.5, (255, 255, 255), 3)
                
                # Show progress bar
                progress = frame_count / frames_to_record
                bar_width = int(progress * (width - 100))
                cv2.rectangle(frame, (50, 90), (50 + bar_width, 110), (0, 255, 0), -1)
                cv2.rectangle(frame, (50, 90), (width - 50, 110), (255, 255, 255), 2)
                
                # Write frame
                out.write(frame)
                frame_count += 1
                
                if frame_count >= frames_to_record:
                    break
            
            # Hand detection indicator
            status_color = (0, 255, 0) if hands_detected else (0, 0, 255)
            cv2.circle(frame, (width - 30, 30), 15, status_color, -1)
            
            cv2.imshow('Record Dataset', frame)
            
            # Allow manual skip with 's' key
            key = cv2.waitKey(1) & 0xFF
            if key == ord('q'):
                cap.release()
                out.release()
                cv2.destroyAllWindows()
                return False  # Signal to quit
            elif key == ord('s'):
                print("   ⏭️  Skipped!")
                break
    
    cap.release()
    out.release()
    cv2.destroyAllWindows()
    
    print(f"   ✅ Saved: {filename}")
    return True

def main():
    print("=" * 70)
    print("🎥 SIGN LANGUAGE DATASET RECORDER")
    print("=" * 70)
    print(f"📋 You will record {VIDEOS_PER_CLASS} videos for each of {len(CLASSES)} signs")
    print(f"⏱️  Each video: {VIDEO_DURATION} seconds")
    print(f"💾 Saving to: {OUTPUT_PATH}/")
    print("\n🎯 TIPS FOR BEST RESULTS:")
    print("   1. Use consistent lighting (bright, even)")
    print("   2. Stand in the same spot for all recordings")
    print("   3. Keep background plain/uncluttered")
    print("   4. Ensure both hands are always visible")
    print("   5. Perform each sign naturally and completely")
    print("   6. Vary slightly (speed, position) between recordings")
    print("\n⌨️  CONTROLS:")
    print("   • Wait for countdown, then perform sign")
    print("   • Press 'S' to skip a recording")
    print("   • Press 'Q' to quit completely")
    print("=" * 70)
    
    input("\nPress ENTER to start recording...")
    
    # Create output directory
    os.makedirs(OUTPUT_PATH, exist_ok=True)
    
    # Track progress
    completed_classes = 0
    
    for class_idx, class_name in enumerate(CLASSES):
        print(f"\n{'='*70}")
        print(f"📂 CLASS {class_idx + 1}/{len(CLASSES)}: '{class_name}'")
        print(f"{'='*70}")
        
        # Create class directory
        class_dir = os.path.join(OUTPUT_PATH, class_name)
        os.makedirs(class_dir, exist_ok=True)
        
        # Check existing videos
        existing = len([f for f in os.listdir(class_dir) if f.endswith('.mp4')])
        if existing >= VIDEOS_PER_CLASS:
            print(f"   ℹ️  Already has {existing} videos, skipping...")
            completed_classes += 1
            continue
        
        start_from = existing + 1
        print(f"   📹 Recording {VIDEOS_PER_CLASS - existing} more videos (starting from #{start_from})")
        
        for video_num in range(start_from, VIDEOS_PER_CLASS + 1):
            success = record_video(class_name, video_num, class_dir)
            if not success:
                print("\n❌ Recording cancelled by user")
                return
            
            # Pause between recordings
            if video_num < VIDEOS_PER_CLASS:
                print("   ⏸️  Get ready for next recording...")
                time.sleep(2)
        
        completed_classes += 1
        print(f"\n✅ Completed '{class_name}' ({completed_classes}/{len(CLASSES)} classes done)")
        
        # Option to take a break
        if completed_classes < len(CLASSES):
            print("\n" + "="*70)
            response = input("Continue to next class? (Enter=Yes, 'q'=Quit): ").lower()
            if response == 'q':
                print("\n💾 Progress saved. Run again to continue from where you left off.")
                return
    
    print("\n" + "="*70)
    print("🎉 DATASET RECORDING COMPLETE!")
    print("="*70)
    print(f"✅ Recorded {len(CLASSES)} classes × {VIDEOS_PER_CLASS} videos = {len(CLASSES) * VIDEOS_PER_CLASS} total videos")
    print(f"📁 Saved to: {os.path.abspath(OUTPUT_PATH)}")
    print("\n📋 NEXT STEPS:")
    print("   1. Run: python extract_features.py")
    print("   2. Run: python augmentation.py")
    print("   3. Run: python train.py")
    print("   4. Test: python test.py")
    print("="*70)

if __name__ == "__main__":
    main()