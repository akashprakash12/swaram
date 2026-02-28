import numpy as np
import os
import shutil

# --- CONFIGURATION ---
INPUT_PATH = "keypoint_data_new"
OUTPUT_PATH = "augmented_data_new"

# Augmentation settings
AUGMENTATION_PER_SAMPLE = 3  # Reduced from 12 to 3 variations per original
NOISE_LEVEL = 0.015  # Reduced noise intensity
SCALE_RANGE = (0.90, 1.10)  # Narrower scale range
ROTATION_RANGE = (-15, 15)  # Rotation in degrees
SPEED_RANGE = (0.85, 1.15)  # Time warping

# Clean output directory
if os.path.exists(OUTPUT_PATH):
    shutil.rmtree(OUTPUT_PATH)
os.makedirs(OUTPUT_PATH)

def rotate_2d(points, angle_degrees):
    """
    Rotate 2D points (x, y) around origin.
    Works on flattened coordinate arrays.
    """
    angle = np.radians(angle_degrees)
    cos_a, sin_a = np.cos(angle), np.sin(angle)
    
    # Reshape to (num_points, features)
    original_shape = points.shape
    
    # Extract x, y coordinates (pose: every 4 values, hands: every 3 values)
    # Pose: 33 points × 4 (x,y,z,vis) = 132 values
    # Left hand: 21 points × 3 (x,y,z) = 63 values  
    # Right hand: 21 points × 3 (x,y,z) = 63 values
    
    rotated = points.copy()
    
    # Rotate pose landmarks (x, y at indices 0,1 then 4,5 then 8,9...)
    for i in range(0, 132, 4):
        x, y = rotated[i], rotated[i+1]
        rotated[i] = x * cos_a - y * sin_a
        rotated[i+1] = x * sin_a + y * cos_a
    
    # Rotate left hand (x, y at indices 0,1 then 3,4 then 6,7...)
    for i in range(132, 132+63, 3):
        x, y = rotated[i], rotated[i+1]
        rotated[i] = x * cos_a - y * sin_a
        rotated[i+1] = x * sin_a + y * cos_a
    
    # Rotate right hand
    for i in range(132+63, 258, 3):
        x, y = rotated[i], rotated[i+1]
        rotated[i] = x * cos_a - y * sin_a
        rotated[i+1] = x * sin_a + y * cos_a
    
    return rotated

def time_warp(sequence, speed_factor):
    """
    Speed up or slow down the sequence by resampling.
    speed_factor > 1: faster, < 1: slower
    """
    original_length = len(sequence)
    new_length = int(original_length / speed_factor)
    
    # Resample using linear interpolation
    old_indices = np.linspace(0, original_length - 1, original_length)
    new_indices = np.linspace(0, original_length - 1, new_length)
    
    warped = np.array([
        np.interp(new_indices, old_indices, sequence[:, i]) 
        for i in range(sequence.shape[1])
    ]).T
    
    # Pad or crop to maintain 30 frames
    if len(warped) < 30:
        padding = np.zeros((30 - len(warped), 258))
        warped = np.vstack((warped, padding))
    else:
        warped = warped[:30]
    
    return warped

def add_realistic_noise(sequence, noise_level):
    """
    Add noise that varies smoothly over time (more realistic than random noise).
    """
    # Generate smooth noise using sine waves
    time = np.linspace(0, 2*np.pi, 30)
    smooth_noise = np.sin(time)[:, np.newaxis] * np.random.normal(0, noise_level, (1, 258))
    
    # Add small random jitter on top
    jitter = np.random.normal(0, noise_level * 0.3, sequence.shape)
    
    return sequence + smooth_noise + jitter

def apply_random_augmentation(sequence, aug_type):
    """
    Apply ONE random augmentation to the sequence.
    This creates more diverse data than combining multiple augmentations.
    """
    augmented = sequence.copy()
    
    if aug_type == 'noise':
        # Realistic temporal noise
        for frame_idx in range(len(augmented)):
            augmented[frame_idx] = add_realistic_noise(
                augmented[frame_idx:frame_idx+1], 
                NOISE_LEVEL
            )[0]
    
    elif aug_type == 'scale':
        # Random zoom
        scale = np.random.uniform(*SCALE_RANGE)
        augmented = augmented * scale
    
    elif aug_type == 'rotation':
        # Random rotation around z-axis
        angle = np.random.uniform(*ROTATION_RANGE)
        for frame_idx in range(len(augmented)):
            augmented[frame_idx] = rotate_2d(augmented[frame_idx], angle)
    
    elif aug_type == 'speed':
        # Time warping (speed variation)
        speed = np.random.uniform(*SPEED_RANGE)
        augmented = time_warp(augmented, speed)
    
    elif aug_type == 'shift':
        # Spatial shift (person moves in frame)
        shift_x = np.random.uniform(-0.08, 0.08)
        shift_y = np.random.uniform(-0.08, 0.08)
        
        # Apply shift to x,y coordinates only
        for frame_idx in range(len(augmented)):
            # Pose
            for i in range(0, 132, 4):
                augmented[frame_idx, i] += shift_x
                augmented[frame_idx, i+1] += shift_y
            # Left hand
            for i in range(132, 132+63, 3):
                augmented[frame_idx, i] += shift_x
                augmented[frame_idx, i+1] += shift_y
            # Right hand
            for i in range(132+63, 258, 3):
                augmented[frame_idx, i] += shift_x
                augmented[frame_idx, i+1] += shift_y
    
    elif aug_type == 'combo':
        # Combine 2 subtle augmentations
        scale = np.random.uniform(0.95, 1.05)
        augmented = augmented * scale
        
        angle = np.random.uniform(-8, 8)
        for frame_idx in range(len(augmented)):
            augmented[frame_idx] = rotate_2d(augmented[frame_idx], angle)
    
    return augmented

def should_augment_class(action, file_count):
    """
    Determine if a class needs augmentation based on sample count.
    Classes with fewer samples get more augmentation.
    """
    if file_count < 15:
        return AUGMENTATION_PER_SAMPLE + 2  # Extra augmentation
    elif file_count < 25:
        return AUGMENTATION_PER_SAMPLE
    else:
        return max(1, AUGMENTATION_PER_SAMPLE - 1)  # Less augmentation

# --- MAIN LOOP ---
print(f"🚀 Starting Smart Augmentation...")
print(f"   Strategy: {AUGMENTATION_PER_SAMPLE} diverse variations per sample")
print(f"   Augmentation types: noise, scale, rotation, speed, shift, combo\n")

classes = [d for d in os.listdir(INPUT_PATH) if os.path.isdir(os.path.join(INPUT_PATH, d))]

# First pass: count samples per class
class_counts = {}
for action in classes:
    input_folder = os.path.join(INPUT_PATH, action)
    files = [f for f in os.listdir(input_folder) if f.endswith('.npy')]
    class_counts[action] = len(files)

print("📊 Original class distribution:")
for action, count in sorted(class_counts.items()):
    print(f"   {action}: {count} samples")
print()

# Available augmentation types
aug_types = ['noise', 'scale', 'rotation', 'speed', 'shift', 'combo']

for action in classes:
    input_folder = os.path.join(INPUT_PATH, action)
    output_folder = os.path.join(OUTPUT_PATH, action)
    os.makedirs(output_folder, exist_ok=True)
    
    files = [f for f in os.listdir(input_folder) if f.endswith('.npy')]
    num_augmentations = should_augment_class(action, len(files))
    
    print(f"   Processing '{action}': {len(files)} original → {num_augmentations} variations each")
    
    for file_name in files:
        original_seq = np.load(os.path.join(input_folder, file_name))
        
        # Save Original (unchanged)
        np.save(os.path.join(output_folder, file_name), original_seq)
        
        # Generate diverse augmentations
        # Randomly select different augmentation types to ensure diversity
        selected_augs = np.random.choice(aug_types, size=num_augmentations, replace=False)
        
        for i, aug_type in enumerate(selected_augs):
            augmented = apply_random_augmentation(original_seq, aug_type)
            
            # Save with descriptive suffix
            base_name = os.path.splitext(file_name)[0]
            new_name = f"{base_name}_aug{i}_{aug_type}.npy"
            np.save(os.path.join(output_folder, new_name), augmented)

print(f"\n✅ Augmentation Complete!")
print(f"   Training data saved to: '{OUTPUT_PATH}'")
print(f"\n💡 Next Steps:")
print(f"   1. Check class balance: Each class should have similar total samples")
print(f"   2. Visually inspect a few augmented files if possible")
print(f"   3. Proceed to training with train.py")
print(f"\n⚠️  Remember: Quality > Quantity. Real diverse recordings beat heavy augmentation!")