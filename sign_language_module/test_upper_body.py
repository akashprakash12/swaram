import cv2
import numpy as np
import os
import mediapipe as mp
from tensorflow.keras.models import load_model
import time
import google.generativeai as genai
import threading
import pyttsx3
import queue
from deep_translator import GoogleTranslator

# --- CONFIGURATION ---
MODEL_PATH = "action_upper_body_robust.h5"
THRESHOLD = 0.70
CONFIDENCE_WINDOW = 7
MIN_CONFIDENCE_COUNT = 4
NO_HAND_TIMEOUT = 2.0
GEMINI_API_KEY = "AIzaSyCksktT1V4OwIv-JYP2e6GjxuEc7JvVAZI"

# 🔴 NEW: Malayalam Support
ENABLE_MALAYALAM = True  # Set to False for English

# --- TRANSLITERATION MAP (Malayalam to Manglish) ---
MALAYALAM_TO_MANGLISH = {
    'അ': 'a', 'ആ': 'aa', 'ഇ': 'i', 'ഈ': 'ee', 'ഉ': 'u', 'ഊ': 'oo',
    'എ': 'e', 'ഏ': 'e', 'ഐ': 'ai', 'ഒ': 'o', 'ഓ': 'o', 'ഔ': 'au',
    'ക': 'ka', 'ഖ': 'kha', 'ഗ': 'ga', 'ഘ': 'gha', 'ങ': 'nga',
    'ച': 'cha', 'ഛ': 'chha', 'ജ': 'ja', 'ഝ': 'jha', 'ഞ': 'nja',
    'ട': 'ta', 'ഠ': 'tha', 'ഡ': 'da', 'ഢ': 'dha', 'ണ': 'na',
    'ത': 'tha', 'ഥ': 'thha', 'ദ': 'da', 'ധ': 'dha', 'ന': 'na',
    'പ': 'pa', 'ഫ': 'pha', 'ബ': 'ba', 'ഭ': 'bha', 'മ': 'ma',
    'യ': 'ya', 'ര': 'ra', 'ല': 'la', 'വ': 'va', 'ശ': 'sha',
    'ഷ': 'sha', 'സ': 'sa', 'ഹ': 'ha', 'ള': 'la', 'ഴ': 'zha', 'റ': 'ra',
    'ം': 'm', 'ഃ': 'h', '്': '', 'ാ': 'aa', 'ി': 'i', 'ീ': 'ee',
    'ു': 'u', 'ൂ': 'oo', 'ൃ': 'ru', 'െ': 'e', 'േ': 'e', 'ൈ': 'ai',
    'ൊ': 'o', 'ോ': 'o', 'ൗ': 'au', 'ൺ': 'n', 'ൻ': 'n', 'ർ': 'r',
    'ൽ': 'l', 'ൾ': 'l', 'ൿ': 'k'
}

def malayalam_to_manglish(text):
    """Convert Malayalam Unicode to Manglish (romanized)"""
    manglish = ""
    for char in text:
        if char in MALAYALAM_TO_MANGLISH:
            manglish += MALAYALAM_TO_MANGLISH[char]
        else:
            manglish += char
    return manglish

# --- TTS WORKER SETUP (Malayalam Support) ---
tts_queue = queue.Queue()

def tts_worker():
    engine = pyttsx3.init()
    
    # 🔴 Try to set Malayalam voice (platform-dependent)
    voices = engine.getProperty('voices')
    malayalam_voice = None
    
    # Search for Malayalam voice
    for voice in voices:
        if 'malayalam' in voice.name.lower() or 'mal' in voice.id.lower():
            malayalam_voice = voice.id
            break
    
    if malayalam_voice and ENABLE_MALAYALAM:
        engine.setProperty('voice', malayalam_voice)
        print("✅ Malayalam voice enabled")
    else:
        print("⚠️ Malayalam voice not found, using default (will speak in English)")
    
    engine.setProperty('rate', 140)  # Slower for Malayalam
    
    while True:
        text = tts_queue.get()
        if text is None: 
            break
            
        try:
            print(f"🔊 Speaking: {text}")
            engine.say(text)
            engine.runAndWait()
        except Exception as e:
            print(f"❌ TTS Error: {e}")
            
        tts_queue.task_done()

tts_thread = threading.Thread(target=tts_worker, daemon=True)
tts_thread.start()

# --- GEMINI SETUP ---
try:
    genai.configure(api_key=GEMINI_API_KEY)
    gemini_model = genai.GenerativeModel('gemini-2.5-flash')
    translator = GoogleTranslator(source='en', target='ml')
    print("✅ Gemini API Configured")
    print("✅ Google Translator Initialized")
except Exception as e:
    print(f"⚠️ Setup Error: {e}")

# Load Class Names
if os.path.exists('augmented_testing'):
    ACTIONS = np.array(sorted(os.listdir('augmented_testing')))
else:
    print("⚠️ ERROR: Data folder not found!")
    exit(1)

# Load Model
print(f"\n📄 Loading model: {MODEL_PATH}")
try:
    model = load_model(MODEL_PATH)
    print("✅ Model loaded successfully")
    print(f"💪 Using upper body model (225 features)")
    print(f"🎯 Threshold: {THRESHOLD}")
    print(f"📊 Confidence window: {CONFIDENCE_WINDOW} predictions")
    if ENABLE_MALAYALAM:
        print("🇮🇳 Malayalam output ENABLED")
except Exception as e:
    print(f"❌ Error loading model: {e}")
    exit(1)

# MediaPipe
mp_hands = mp.solutions.hands
mp_pose = mp.solutions.pose
mp_drawing = mp.solutions.drawing_utils
mp_drawing_styles = mp.solutions.drawing_styles

def extract_keypoints(hand_results, pose_results):
    """Extract 225 features (126 hands + 99 pose)"""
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
        pose_landmarks = pose_results.pose_landmarks.landmark
        pose_array = []
        for landmark in pose_landmarks:
            pose_array.extend([landmark.x, landmark.y, landmark.z])
        pose = np.array(pose_array)
    
    return np.concatenate([lh, rh, pose])

# --- AI FUNCTION WITH MALAYALAM ---
def ask_gemini_and_speak(words, result_dict):
    try:
        raw_text = " ".join(words)
        print(f"📤 Detected Signs: {raw_text}")
        
        # First: Convert to natural English sentence
        prompt = (f"Convert these raw Sign Language glosses into a natural, grammatically correct "
                  f"English sentence. Do not add explanations.\nInput: {raw_text}")
        
        response = gemini_model.generate_content(prompt)
        english_sentence = response.text.strip()
        print(f"🔤 English: {english_sentence}")
        
        if ENABLE_MALAYALAM:
            # 🔴 Translate to Malayalam
            try:
                malayalam_text = translator.translate(english_sentence)
                
                # 🔴 Convert Malayalam to Manglish for display
                manglish_text = malayalam_to_manglish(malayalam_text)
                
                print(f"🇮🇳 Malayalam: {malayalam_text}")
                print(f"📝 Manglish: {manglish_text}")
                
                # Store for display (Manglish)
                result_dict['sentence'] = manglish_text
                result_dict['malayalam'] = malayalam_text
                result_dict['english'] = english_sentence
                
                # 🔴 Speak in Malayalam
                tts_queue.put(malayalam_text)
                
            except Exception as e:
                print(f"⚠️ Translation error: {e}")
                # Fallback to English
                result_dict['sentence'] = english_sentence
                tts_queue.put(english_sentence)
        else:
            # English mode
            result_dict['sentence'] = english_sentence
            tts_queue.put(english_sentence)
        
    except Exception as e:
        print(f"⚠️ Error: {e}")
        result_dict['sentence'] = "Error connecting to AI."

# Variables
sequence = []
predictions = []
confidence_scores = []
current_action = "Ready..."
last_action = None
action_cooldown = 0
detected_words = []
last_hand_time = time.time()
gemini_triggered = False
gemini_result = {'sentence': "", 'malayalam': "", 'english': ""}

# Performance monitoring
frame_count = 0
fps_start_time = time.time()
current_fps = 0

# Open Camera
cap = cv2.VideoCapture(0)
cap.set(cv2.CAP_PROP_FRAME_WIDTH, 1280)
cap.set(cv2.CAP_PROP_FRAME_HEIGHT, 720)

with mp_hands.Hands(
    model_complexity=1,
    min_detection_confidence=0.6,
    min_tracking_confidence=0.6,
    max_num_hands=2
) as hands, mp_pose.Pose(
    model_complexity=1,
    min_detection_confidence=0.6,
    min_tracking_confidence=0.6
) as pose:
    
    print("\n🎬 Starting real-time detection...")
    print("=" * 60)
    print("💡 TIPS:")
    print("   • Keep full upper body visible")
    print("   • Hold sign steady for 1-2 seconds")
    print("   • Lower hands to reset between signs")
    print("   • Press 'q' to quit, 'r' to reset sentence")
    print("   • Press 'm' to toggle Malayalam/English")
    print("=" * 60 + "\n")
    
    while cap.isOpened():
        ret, frame = cap.read()
        if not ret: 
            break
        
        # FPS calculation
        frame_count += 1
        if frame_count % 30 == 0:
            current_fps = 30 / (time.time() - fps_start_time)
            fps_start_time = time.time()
        
        frame = cv2.flip(frame, 1)
        image = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
        image.flags.writeable = False
        
        hand_results = hands.process(image)
        pose_results = pose.process(image)
        
        image.flags.writeable = True
        image = cv2.cvtColor(image, cv2.COLOR_RGB2BGR)

        current_time = time.time()
        hands_present = hand_results.multi_hand_landmarks is not None
        pose_present = pose_results.pose_landmarks is not None

        # 1. HANDS + POSE DETECTED
        if hands_present:
            last_hand_time = current_time
            gemini_triggered = False
            
            if gemini_result['sentence'] and not detected_words:
                 gemini_result['sentence'] = ""
                 gemini_result['malayalam'] = ""
                 gemini_result['english'] = ""

            # Draw landmarks
            for hand_landmarks in hand_results.multi_hand_landmarks:
                mp_drawing.draw_landmarks(
                    image, hand_landmarks, mp_hands.HAND_CONNECTIONS,
                    mp_drawing_styles.get_default_hand_landmarks_style(),
                    mp_drawing_styles.get_default_hand_connections_style()
                )
            
            if pose_present:
                mp_drawing.draw_landmarks(
                    image, pose_results.pose_landmarks, mp_pose.POSE_CONNECTIONS,
                    landmark_drawing_spec=mp_drawing_styles.get_default_pose_landmarks_style()
                )

            # Extract features and predict
            keypoints = extract_keypoints(hand_results, pose_results)
            sequence.append(keypoints)
            sequence = sequence[-30:]

            if len(sequence) == 30:
                try:
                    res = model.predict(np.expand_dims(sequence, axis=0), verbose=0)[0]
                    predicted_class = np.argmax(res)
                    confidence = res[predicted_class]
                    
                    predictions.append(predicted_class)
                    confidence_scores.append(confidence)
                    
                    predictions = predictions[-CONFIDENCE_WINDOW:]
                    confidence_scores = confidence_scores[-CONFIDENCE_WINDOW:]

                    if len(predictions) >= CONFIDENCE_WINDOW:
                        recent = predictions[-CONFIDENCE_WINDOW:]
                        recent_confidences = confidence_scores[-CONFIDENCE_WINDOW:]
                        
                        unique, counts = np.unique(recent, return_counts=True)
                        
                        if np.max(counts) >= MIN_CONFIDENCE_COUNT:
                            best_class = unique[np.argmax(counts)]
                            avg_confidence = np.mean(recent_confidences)
                            
                            if avg_confidence > THRESHOLD:
                                new_action = ACTIONS[best_class]
                                
                                if new_action != last_action or action_cooldown == 0:
                                    current_action = new_action
                                    last_action = new_action
                                    action_cooldown = 25
                                    detected_words.append(new_action)
                                    print(f"✅ Detected: {new_action} (conf: {avg_confidence:.2f})")
                            
                except Exception as e:
                    print(f"⚠️ Prediction error: {e}")
        
        # 2. NO HANDS (Gemini + TTS + Translation)
        else:
            if len(sequence) > 0:
                sequence = []
                predictions = []
                confidence_scores = []
            
            if (current_time - last_hand_time) > NO_HAND_TIMEOUT and not gemini_triggered and detected_words:
                current_action = "Processing..."
                gemini_result['sentence'] = "Translating..."
                
                t = threading.Thread(target=ask_gemini_and_speak, args=(detected_words.copy(), gemini_result))
                t.start()
                
                gemini_triggered = True
                detected_words = []

        if action_cooldown > 0: 
            action_cooldown -= 1

        # --- UI ---
        cv2.rectangle(image, (0, 0), (image.shape[1], 180), (50, 50, 50), -1)
        
        # Current action
        cv2.putText(image, current_action, (int(image.shape[1]/2) - 150, 40), 
                    cv2.FONT_HERSHEY_SIMPLEX, 1.3, (255, 255, 255), 3)
        
        # 🔴 Show detected words OR Manglish translation
        if gemini_result['sentence']:
            # Show Manglish translation
            disp_text = gemini_result['sentence']
            cv2.putText(image, f"Manglish: {disp_text}", (10, 80), 
                       cv2.FONT_HERSHEY_SIMPLEX, 0.7, (0, 255, 255), 2)
            
            # Show English if available
            if gemini_result.get('english'):
                cv2.putText(image, f"English: {gemini_result['english']}", (10, 110), 
                           cv2.FONT_HERSHEY_SIMPLEX, 0.6, (200, 200, 200), 2)
        else:
            # Show detected words
            disp_text = " ".join(detected_words)
            cv2.putText(image, f"Words: {disp_text}", (10, 80), 
                       cv2.FONT_HERSHEY_SIMPLEX, 0.7, (0, 255, 255), 2)
        
        # Confidence
        if len(confidence_scores) > 0:
            avg_conf = np.mean(confidence_scores[-5:])
            conf_text = f"Confidence: {avg_conf:.2f}"
            conf_color = (0, 255, 0) if avg_conf > THRESHOLD else (0, 165, 255)
            cv2.putText(image, conf_text, (10, 140), 
                       cv2.FONT_HERSHEY_SIMPLEX, 0.6, conf_color, 2)
        
        # Language mode
        lang_text = "🇮🇳 Malayalam" if ENABLE_MALAYALAM else "🇬🇧 English"
        cv2.putText(image, lang_text, (10, 170), 
                   cv2.FONT_HERSHEY_SIMPLEX, 0.6, (255, 200, 0), 2)
        
        # Detection status
        status_color = (0, 255, 0) if (hands_present and pose_present) else (0, 165, 255) if hands_present else (0, 0, 255)
        status_text = "✓ Full Body" if (hands_present and pose_present) else "⚠ Hands Only" if hands_present else "✗ No Detection"
        cv2.putText(image, status_text, (image.shape[1] - 250, 30), 
                   cv2.FONT_HERSHEY_SIMPLEX, 0.7, status_color, 2)
        
        # FPS
        cv2.putText(image, f"FPS: {current_fps:.1f}", (image.shape[1] - 250, 60), 
                   cv2.FONT_HERSHEY_SIMPLEX, 0.6, (200, 200, 200), 2)
        
        cv2.imshow('Sign Language AI - Malayalam Mode', image)
        
        key = cv2.waitKey(10) & 0xFF
        if key == ord('q'): 
            break
        elif key == ord('r'):
            detected_words = []
            gemini_result = {'sentence': "", 'malayalam': "", 'english': ""}
            current_action = "Reset"
            print("\n🔄 Sentence reset")
        elif key == ord('m'):  # 🔴 Toggle Malayalam
            ENABLE_MALAYALAM = not ENABLE_MALAYALAM
            mode = "Malayalam" if ENABLE_MALAYALAM else "English"
            print(f"\n🔄 Switched to {mode} mode")

# Cleanup
cap.release()
cv2.destroyAllWindows()
tts_queue.put(None)
tts_thread.join()

print("\n✅ Session ended")