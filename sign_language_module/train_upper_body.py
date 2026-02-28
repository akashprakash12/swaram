import numpy as np
import os
from sklearn.model_selection import train_test_split
from sklearn.utils import class_weight
from sklearn.metrics import classification_report, confusion_matrix
from tensorflow.keras.utils import to_categorical
from tensorflow.keras.models import Sequential
from tensorflow.keras.layers import LSTM, Dense, Dropout, BatchNormalization, Bidirectional
from tensorflow.keras.callbacks import EarlyStopping, ReduceLROnPlateau
from tensorflow.keras.regularizers import l2
import matplotlib.pyplot as plt

"""
ANTI-OVERFITTING SIGN LANGUAGE MODEL
Fixes the 100% training accuracy but poor real-world performance issue

KEY CHANGES:
- Stronger regularization
- More aggressive dropout
- Better data splitting with validation set
- Training monitoring to catch overfitting
"""

# --- CONFIGURATION ---
DATA_PATH = "augmented_testing"
MODEL_NAME = "action_upper_body_robust.h5"
EPOCHS = 100

print("🛡️  TRAINING ROBUST (ANTI-OVERFITTING) MODEL")
print("=" * 60)

# 1. Load Data
sequences, labels = [], []
actions = np.array(sorted(os.listdir(DATA_PATH)))
label_map = {label:num for num, label in enumerate(actions)}

print(f"\n📚 Loading {len(actions)} classes:")
for action in actions:
    class_path = os.path.join(DATA_PATH, action)
    file_list = [f for f in os.listdir(class_path) if f.endswith('.npy')]
    
    print(f"   {action:15s}: {len(file_list)} samples", end='')
    
    for file_name in file_list:
        res = np.load(os.path.join(class_path, file_name))
        assert res.shape == (30, 225), f"Wrong shape: {res.shape}"
        sequences.append(res)
        labels.append(label_map[action])
    
    print(" ✓")

X = np.array(sequences)
y = to_categorical(labels).astype(int)

print(f"\n📊 Total samples: {len(X)}")

# Class weights
class_weights = class_weight.compute_class_weight(
    'balanced',
    classes=np.unique(labels),
    y=labels
)
class_weight_dict = dict(enumerate(class_weights))

# ⚠️ CRITICAL: Larger validation split to detect overfitting
X_temp, X_test, y_temp, y_test = train_test_split(
    X, y, test_size=0.20, random_state=42, stratify=y
)

# Further split training into train and validation
X_train, X_val, y_train, y_val = train_test_split(
    X_temp, y_temp, test_size=0.15, random_state=42, stratify=y_temp
)

print(f"\n✅ Data Split (IMPROVED):")
print(f"   Training:    {X_train.shape[0]} samples ({X_train.shape[0]/len(X)*100:.1f}%)")
print(f"   Validation:  {X_val.shape[0]} samples ({X_val.shape[0]/len(X)*100:.1f}%)")
print(f"   Test:        {X_test.shape[0]} samples ({X_test.shape[0]/len(X)*100:.1f}%)")
print(f"\n⚠️  Validation set used to monitor overfitting during training!")

# 2. Build Model with STRONG Regularization
print(f"\n🏗️  Building Model with Anti-Overfitting Measures...")
print("=" * 60)

model = Sequential([
    # Layer 1: BiLSTM with L2 regularization
    Bidirectional(
        LSTM(64, return_sequences=True, activation='tanh', 
             kernel_regularizer=l2(0.01),      # 🔴 10x stronger!
             recurrent_regularizer=l2(0.01)),  # 🔴 Added recurrent reg
        input_shape=(30, 225)
    ),
    BatchNormalization(),
    Dropout(0.5),  # 🔴 Increased from 0.4 to 0.5
    
    # Layer 2: BiLSTM
    Bidirectional(
        LSTM(128, return_sequences=False, activation='tanh', 
             kernel_regularizer=l2(0.01),
             recurrent_regularizer=l2(0.01))
    ),
    BatchNormalization(),
    Dropout(0.5),  # 🔴 Increased
    
    # Dense layers with strong dropout
    Dense(64, activation='relu', kernel_regularizer=l2(0.01)),
    BatchNormalization(),
    Dropout(0.5),  # 🔴 Increased
    
    Dense(actions.shape[0], activation='softmax')
])

model.compile(
    optimizer='Adam', 
    loss='categorical_crossentropy', 
    metrics=['categorical_accuracy']
)

print("\n📋 Model Summary:")
model.summary()

# 3. Strict Callbacks
early_stopping = EarlyStopping(
    monitor='val_loss',  # Watch validation loss
    patience=15,         # 🔴 More patience
    restore_best_weights=True,
    min_delta=0.001,
    verbose=1
)

reduce_lr = ReduceLROnPlateau(
    monitor='val_loss',
    factor=0.5,
    patience=7,
    min_lr=0.00001,
    verbose=1
)

# 4. Train with Validation Monitoring
print("\n" + "=" * 60)
print("🧠 TRAINING WITH OVERFITTING DETECTION")
print("=" * 60)
print(f"⏱️  Max Epochs: {EPOCHS}")
print(f"📦 Batch Size: 32")
print(f"🔴 L2 Regularization: 0.01 (strong)")
print(f"🔴 Dropout: 50% (aggressive)")
print(f"📊 Monitoring: val_loss (not train_loss)")
print("\n")

history = model.fit(
    X_train, y_train,
    epochs=EPOCHS,
    validation_data=(X_val, y_val),  # 🔴 Use separate validation set
    callbacks=[early_stopping, reduce_lr],
    batch_size=32,
    class_weight=class_weight_dict,
    verbose=1
)

# 5. Overfitting Analysis
print("\n" + "=" * 60)
print("📊 OVERFITTING DETECTION")
print("=" * 60)

train_acc = history.history['categorical_accuracy'][-1]
val_acc = history.history['val_categorical_accuracy'][-1]
train_loss = history.history['loss'][-1]
val_loss = history.history['val_loss'][-1]

print(f"\nFinal Metrics:")
print(f"   Training Accuracy:   {train_acc*100:.2f}%")
print(f"   Validation Accuracy: {val_acc*100:.2f}%")
print(f"   Training Loss:       {train_loss:.4f}")
print(f"   Validation Loss:     {val_loss:.4f}")

# Calculate overfitting indicators
acc_gap = (train_acc - val_acc) * 100
loss_gap = val_loss - train_loss

print(f"\n🔍 Overfitting Indicators:")
print(f"   Accuracy Gap:  {acc_gap:.2f}% (should be < 5%)")
print(f"   Loss Gap:      {loss_gap:.4f} (should be < 0.1)")

if acc_gap > 10:
    print(f"   ⚠️  SEVERE OVERFITTING! Model memorizing training data.")
elif acc_gap > 5:
    print(f"   ⚠️  Moderate overfitting detected.")
else:
    print(f"   ✅ Good generalization!")

if train_acc > 0.98 and val_acc < 0.85:
    print(f"\n🚨 CRITICAL: Classic overfitting pattern!")
    print(f"   Model has memorized training data but can't generalize.")

# Test on held-out test set
print("\n" + "=" * 60)
print("🧪 FINAL TEST (UNSEEN DATA)")
print("=" * 60)

test_loss, test_acc = model.evaluate(X_test, y_test, verbose=0)
print(f"\n✅ Test Set Results:")
print(f"   Accuracy: {test_acc*100:.2f}%")
print(f"   Loss:     {test_loss:.4f}")

# Per-class performance
y_pred = model.predict(X_test, verbose=0)
y_pred_classes = np.argmax(y_pred, axis=1)
y_true_classes = np.argmax(y_test, axis=1)

print("\n📋 Per-Class Performance:")
print(classification_report(y_true_classes, y_pred_classes, 
                          target_names=actions, digits=3))

# Confusion matrix
cm = confusion_matrix(y_true_classes, y_pred_classes)
print("\n🔍 Top Confused Pairs:")
confused_pairs = []
for i in range(len(actions)):
    for j in range(len(actions)):
        if i != j and cm[i, j] > 0:
            confused_pairs.append((cm[i, j], actions[i], actions[j]))

for count, true_class, pred_class in sorted(confused_pairs, reverse=True)[:5]:
    print(f"   '{true_class}' → '{pred_class}': {count} times")

# Check specific problems
print("\n⚠️  Checking 'sorry'→'quiet' and 'i'→'food':")
problematic = [('sorry', 'quiet'), ('i', 'food')]
for true_sign, pred_sign in problematic:
    if true_sign in actions and pred_sign in actions:
        t_idx = np.where(actions == true_sign)[0][0]
        p_idx = np.where(actions == pred_sign)[0][0]
        if cm[t_idx, p_idx] > 0:
            print(f"   ❌ '{true_sign}' → '{pred_sign}': {cm[t_idx, p_idx]} times")
        else:
            print(f"   ✅ '{true_sign}' → '{pred_sign}': FIXED!")

# Plot training history
print("\n📈 Generating training plots...")
fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(14, 5))

# Accuracy plot
ax1.plot(history.history['categorical_accuracy'], label='Train Accuracy', linewidth=2)
ax1.plot(history.history['val_categorical_accuracy'], label='Val Accuracy', linewidth=2)
ax1.set_xlabel('Epoch')
ax1.set_ylabel('Accuracy')
ax1.set_title('Model Accuracy (Check for Overfitting)')
ax1.legend()
ax1.grid(True, alpha=0.3)

# Loss plot
ax2.plot(history.history['loss'], label='Train Loss', linewidth=2)
ax2.plot(history.history['val_loss'], label='Val Loss', linewidth=2)
ax2.set_xlabel('Epoch')
ax2.set_ylabel('Loss')
ax2.set_title('Model Loss (Gap = Overfitting)')
ax2.legend()
ax2.grid(True, alpha=0.3)

plt.tight_layout()
plt.savefig('training_history.png', dpi=150, bbox_inches='tight')
print("   ✅ Saved: training_history.png")

# Save model
model.save(MODEL_NAME)

print("\n" + "=" * 60)
print(f"✅ MODEL SAVED: '{MODEL_NAME}'")
print("=" * 60)

# Final recommendations
print(f"\n💡 RECOMMENDATIONS:")

if acc_gap > 10 or (train_acc > 0.95 and test_acc < 0.85):
    print(f"\n🚨 OVERFITTING DETECTED - DO THIS:")
    print(f"   1. Your augmented data is too similar!")
    print(f"   2. Delete 'augmented_testing' folder")
    print(f"   3. In upper_augment.py, change:")
    print(f"      AUGMENTATIONS_PER_SAMPLE = 3  (currently 5)")
    print(f"   4. Re-collect 'sorry' and 'i' with MORE VARIETY:")
    print(f"      - Different distances from camera")
    print(f"      - Different angles (left/right/center)")
    print(f"      - Different speeds")
    print(f"      - Different lighting")
    print(f"   5. Re-run: python upper_augment.py")
    print(f"   6. Re-train with THIS script")

elif test_acc < 0.85:
    print(f"\n⚠️  Low Test Accuracy - Possible Issues:")
    print(f"   1. Not enough diverse training data")
    print(f"   2. Signs are too similar - need clearer differences")
    print(f"   3. Camera setup during testing differs from training")

else:
    print(f"\n✅ Model looks good!")
    print(f"   1. Update test_upper_body.py:")
    print(f"      MODEL_PATH = '{MODEL_NAME}'")
    print(f"      THRESHOLD = 0.70  # Lower for better recall")
    print(f"   2. Test with: python test_upper_body.py")

print(f"\n📊 Compare these curves in training_history.png:")
print(f"   • If Train >> Val: OVERFITTING (need more diverse data)")
print(f"   • If Train ≈ Val: GOOD (model generalizing well)")
print(f"   • If both low: UNDERFITTING (model too simple/weak)")