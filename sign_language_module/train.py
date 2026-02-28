import numpy as np
import os
from sklearn.model_selection import train_test_split
from sklearn.utils import class_weight
from sklearn.metrics import classification_report, confusion_matrix
from tensorflow.keras.utils import to_categorical
from tensorflow.keras.models import Sequential
from tensorflow.keras.layers import LSTM, Dense, Dropout, BatchNormalization
from tensorflow.keras.callbacks import EarlyStopping, ReduceLROnPlateau
from tensorflow.keras.layers import Bidirectional
from tensorflow.keras.regularizers import l2

# --- CONFIGURATION ---
DATA_PATH = "augmented_data_new"
MODEL_NAME = "action.h5"
EPOCHS = 100  # Reduced from 120

# 1. Load Data (SORTED to ensure consistent ordering)
sequences, labels = [], []
actions = np.array(sorted(os.listdir(DATA_PATH)))  # CRITICAL: Sorted alphabetically
label_map = {label:num for num, label in enumerate(actions)}

print(f"🚀 Loading data for: {actions}")
print(f"📊 Label mapping: {label_map}")

for action in actions:
    class_path = os.path.join(DATA_PATH, action)
    file_list = os.listdir(class_path)
    
    print(f"   Loading '{action}': {len(file_list)} samples")
    
    for file_name in file_list:
        res = np.load(os.path.join(class_path, file_name))
        sequences.append(res)
        labels.append(label_map[action])

X = np.array(sequences)
y = to_categorical(labels).astype(int)

# Check class distribution
unique_labels, counts = np.unique(labels, return_counts=True)
print(f"\n📈 Class Distribution:")
for label, count in zip(unique_labels, counts):
    print(f"   {actions[label]}: {count} samples")

# Compute class weights to handle any imbalances
class_weights = class_weight.compute_class_weight(
    'balanced',
    classes=np.unique(labels),
    y=labels
)
class_weight_dict = dict(enumerate(class_weights))
print(f"\n⚖️ Class weights computed for balanced training")

# Split Data (15% for validation - increased for better generalization)
X_train, X_test, y_train, y_test = train_test_split(
    X, y, 
    test_size=0.15, 
    random_state=42, 
    stratify=y
)

print(f"\n✅ Data Loaded! Training Samples: {X_train.shape[0]}, Validation Samples: {X_test.shape[0]}")

# 2. Build SIMPLER BiLSTM Model (Reduced complexity to prevent overfitting)
model = Sequential()

# Layer 1: BiLSTM (Reduced from 64 to 32)
model.add(Bidirectional(
    LSTM(32, return_sequences=True, activation='tanh', kernel_regularizer=l2(0.001)), 
    input_shape=(30, 258)
))
model.add(BatchNormalization())
model.add(Dropout(0.4))  # Increased dropout

# Layer 2: BiLSTM (Reduced from 128 to 64)
model.add(Bidirectional(
    LSTM(64, return_sequences=False, activation='tanh', kernel_regularizer=l2(0.001))
))
model.add(BatchNormalization())
model.add(Dropout(0.4))

# Dense Layers for Classification (Simplified)
model.add(Dense(32, activation='relu', kernel_regularizer=l2(0.001)))
model.add(Dropout(0.3))
model.add(Dense(actions.shape[0], activation='softmax'))  # Output layer

model.compile(
    optimizer='Adam', 
    loss='categorical_crossentropy', 
    metrics=['categorical_accuracy']
)

model.summary()

# 3. Setup Callbacks
early_stopping = EarlyStopping(
    monitor='val_loss', 
    patience=12,  # Reduced from 15
    restore_best_weights=True, 
    min_delta=0.001,  # Only consider improvements > 0.001
    verbose=1
)

# Reduce learning rate when validation loss plateaus
reduce_lr = ReduceLROnPlateau(
    monitor='val_loss',
    factor=0.5,
    patience=5,
    min_lr=0.00001,
    verbose=1
)

# 4. Train
print("\n🧠 Training started... (This may take 5-10 minutes)")

history = model.fit(
    X_train, y_train, 
    epochs=EPOCHS, 
    validation_data=(X_test, y_test),
    callbacks=[early_stopping, reduce_lr],
    batch_size=32,
    class_weight=class_weight_dict,  # Use class weights
    verbose=1
)

# 5. Detailed Evaluation
print("\n📊 Final Evaluation:")
loss, accuracy = model.evaluate(X_test, y_test, verbose=0)
print(f"   Validation Loss: {loss:.4f}")
print(f"   Validation Accuracy: {accuracy:.4f} ({accuracy*100:.2f}%)")

# Per-class performance
y_pred = model.predict(X_test, verbose=0)
y_pred_classes = np.argmax(y_pred, axis=1)
y_true_classes = np.argmax(y_test, axis=1)

print("\n📋 Per-Class Performance Report:")
print(classification_report(y_true_classes, y_pred_classes, target_names=actions, digits=3))

# Find problematic classes
print("\n⚠️ Classes with <90% accuracy:")
report_dict = classification_report(y_true_classes, y_pred_classes, target_names=actions, output_dict=True)
for action in actions:
    if report_dict[action]['f1-score'] < 0.90:
        print(f"   {action}: {report_dict[action]['f1-score']*100:.1f}% F1-score")

# 6. Save
model.save(MODEL_NAME)
print(f"\n✅ Model Saved as '{MODEL_NAME}'! You are ready for live testing.")
print(f"   Actions (in order): {actions}")
print(f"\n💡 Tip: If certain classes still dominate predictions, consider:")
print(f"   1. Recording more varied examples of problematic classes")
print(f"   2. Reducing augmentation intensity")
print(f"   3. Increasing THRESHOLD in test.py to 0.90 or higher")