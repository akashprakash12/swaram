import React from 'react';
import { StyleSheet, View } from 'react-native';
import { WebView } from 'react-native-webview';
import { HandLandmarkMessage } from '../types/landmarks';

type HandLandmarkWebViewProps = {
  onLandmarks?: (payload: HandLandmarkMessage) => void;
  cameraFacing?: 'front' | 'back';
};

function buildHandLandmarkHtml(cameraFacing: 'front' | 'back') {
  const facingMode = cameraFacing === 'back' ? 'environment' : 'user';

  return `
<!doctype html>
<html>
  <head>
    <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0" />
    <style>
      html, body {
        margin: 0;
        padding: 0;
        width: 100%;
        height: 100%;
        overflow: hidden;
        background: #000;
      }
      #container {
        position: relative;
        width: 100vw;
        height: 100vh;
      }
      video, canvas {
        position: absolute;
        top: 0;
        left: 0;
        width: 100%;
        height: 100%;
        object-fit: cover;
      }
      #status {
        position: absolute;
        top: 12px;
        left: 12px;
        z-index: 10;
        color: #fff;
        font-family: sans-serif;
        font-size: 13px;
        padding: 6px 10px;
        border-radius: 8px;
        background: rgba(0, 0, 0, 0.5);
      }
    </style>
  </head>
  <body>
    <div id="container">
      <video id="video" autoplay muted playsinline></video>
      <canvas id="canvas"></canvas>
      <div id="status">Loading hand landmarks...</div>
    </div>

    <script>
      const memoryGb = typeof navigator.deviceMemory === 'number' ? navigator.deviceMemory : 4;
      const cores = typeof navigator.hardwareConcurrency === 'number' ? navigator.hardwareConcurrency : 4;
      const longEdge = Math.max(window.innerWidth || 0, window.innerHeight || 0);
      const isHighEndDevice = memoryGb >= 6 && cores >= 8 && longEdge >= 900;
      const isLowEndDevice = memoryGb <= 3 || cores <= 4 || longEdge < 700;

      const LOW_END_MODE = isLowEndDevice;
      const HIGH_END_MODE = isHighEndDevice && !LOW_END_MODE;
      const TARGET_FPS = HIGH_END_MODE ? 30 : LOW_END_MODE ? 15 : 24;
      const VIDEO_WIDTH = HIGH_END_MODE ? 1280 : LOW_END_MODE ? 320 : 960;
      const VIDEO_HEIGHT = HIGH_END_MODE ? 720 : LOW_END_MODE ? 240 : 540;
      const VIDEO_MAX_FPS = HIGH_END_MODE ? 30 : LOW_END_MODE ? 15 : 24;
      const FRAME_INTERVAL_MS = 1000 / TARGET_FPS;
      const DRAW_CONNECTIONS = false;
      const DRAW_LANDMARKS = true;
      const DRAW_UPPER_BODY_POSE = true;
      const MAX_HANDS = 2;
      const POSE_EVERY_N_FRAMES = LOW_END_MODE ? 2 : 1;
      const POST_EVERY_N_FRAMES = 1;
      const UPPER_BODY_POSE_INDEXES = [0, 11, 12, 13, 14, 15, 16, 23, 24];
      const FACE_POSE_INDEXES = [1, 2, 3, 4, 5, 6, 9, 10];
      const FACE_POSE_CONNECTIONS = [
        [1, 2], [2, 3],
        [4, 5], [5, 6],
        [9, 10]
      ];
      const POSE_OVERLAY_INDEXES = [...UPPER_BODY_POSE_INDEXES, ...FACE_POSE_INDEXES];
      const UPPER_BODY_POSE_INDEX_SET = new Set(UPPER_BODY_POSE_INDEXES);

      const video = document.getElementById('video');
      const canvas = document.getElementById('canvas');
      const statusEl = document.getElementById('status');
      const ctx = canvas.getContext('2d');
      let lastProcessTime = 0;
      let lastCanvasWidth = 0;
      let lastCanvasHeight = 0;
      let frameCounter = 0;
      let hands = null;
      let pose = null;
      let latestPose = new Array(99).fill(0);
      let latestPoseLandmarks = [];
      let smoothFps = 0;
      let processingFrame = false;
      let poseProcessing = false;
      let previousTickTime = 0;
      let lastPoseFrameCounter = 0;
      let latestPoseVisible = 0;

      function drawUpperBodyPose(landmarks) {
        if (!DRAW_UPPER_BODY_POSE || !landmarks || landmarks.length === 0) {
          return;
        }

        if (typeof drawConnectors === 'function' && typeof drawLandmarks === 'function') {
          const upperBodyConnections = (POSE_CONNECTIONS || []).filter(
            ([fromIdx, toIdx]) => UPPER_BODY_POSE_INDEX_SET.has(fromIdx) && UPPER_BODY_POSE_INDEX_SET.has(toIdx)
          );

          drawConnectors(ctx, landmarks, upperBodyConnections, {
            color: '#FFD54F',
            lineWidth: 2,
          });

          drawConnectors(ctx, landmarks, FACE_POSE_CONNECTIONS, {
            color: '#26C6DA',
            lineWidth: 1,
          });

          const upperBodyLandmarks = POSE_OVERLAY_INDEXES
            .map((idx) => landmarks[idx])
            .filter(Boolean);

          drawLandmarks(ctx, upperBodyLandmarks, {
            color: '#FF6D00',
            lineWidth: 1,
            radius: LOW_END_MODE ? 2 : 4,
          });
        }
      }

      function setStatus(text) {
        statusEl.textContent = text;
      }

      function loadScript(src) {
        return new Promise((resolve, reject) => {
          const script = document.createElement('script');
          script.src = src;
          script.async = true;
          script.onload = resolve;
          script.onerror = () => reject(new Error('Failed to load script: ' + src));
          document.head.appendChild(script);
        });
      }

      function fitCanvas() {
        const nextWidth = video.videoWidth || window.innerWidth;
        const nextHeight = video.videoHeight || window.innerHeight;

        if (nextWidth !== lastCanvasWidth || nextHeight !== lastCanvasHeight) {
          canvas.width = nextWidth;
          canvas.height = nextHeight;
          lastCanvasWidth = nextWidth;
          lastCanvasHeight = nextHeight;
        }
      }

      function onHandsResults(results) {
        fitCanvas();
        ctx.save();
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(results.image, 0, 0, canvas.width, canvas.height);

        const left = new Array(63).fill(0);
        const right = new Array(63).fill(0);
        let leftFilled = false;
        let rightFilled = false;

        const landmarksList = results.multiHandLandmarks || [];
        const handednessList = results.multiHandedness || [];

        for (let handIndex = 0; handIndex < landmarksList.length; handIndex += 1) {
          const landmarks = landmarksList[handIndex];
          const handedness = handednessList[handIndex]?.label || '';

          let target = handedness === 'Left' ? left : right;
          if (!handedness) {
            target = !leftFilled ? left : right;
          }

          let offset = 0;

          for (let i = 0; i < landmarks.length; i += 1) {
            const lm = landmarks[i];
            target[offset] = lm.x;
            target[offset + 1] = lm.y;
            target[offset + 2] = lm.z;
            offset += 3;
          }

          if (target === left) {
            leftFilled = true;
          }
          if (target === right) {
            rightFilled = true;
          }
        }

        if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage && frameCounter % POST_EVERY_N_FRAMES === 0) {
          window.ReactNativeWebView.postMessage(JSON.stringify({
            type: 'landmarks',
            left,
            right,
            pose: latestPose,
            detectedHands: landmarksList.length,
            fps: Number(smoothFps.toFixed(1)),
            timestamp: Date.now(),
            poseFrameAge: Math.max(0, frameCounter - lastPoseFrameCounter),
            poseVisible: latestPoseVisible
          }));
        }

        drawUpperBodyPose(latestPoseLandmarks);

        if (results.multiHandLandmarks && results.multiHandLandmarks.length > 0) {
          statusEl.textContent = 'Hands: ' + results.multiHandLandmarks.length + (latestPoseLandmarks.length ? ' | Pose ✓' : ' | Pose ✗') + ' | FPS: ' + smoothFps.toFixed(1) + ' | PoseAge: ' + Math.max(0, frameCounter - lastPoseFrameCounter);
        } else {
          statusEl.textContent = (latestPoseLandmarks.length ? 'Show your hand | Pose ✓' : 'Show your hand | Pose ✗') + ' | FPS: ' + smoothFps.toFixed(1) + ' | PoseAge: ' + Math.max(0, frameCounter - lastPoseFrameCounter);
        }

        for (const landmarks of results.multiHandLandmarks || []) {
          if (DRAW_CONNECTIONS) {
            drawConnectors(ctx, landmarks, HAND_CONNECTIONS, {
              color: '#00FF88',
              lineWidth: 2
            });
          }

          if (DRAW_LANDMARKS) {
            drawLandmarks(ctx, landmarks, {
              color: '#00E5FF',
              lineWidth: 1,
              radius: LOW_END_MODE ? 2 : 4
            });
          }
        }

        ctx.restore();
      }

      function onPoseResults(results) {
        const poseOut = new Array(99).fill(0);
        const pts = results.poseLandmarks || [];
        let visibleCount = 0;
        latestPoseLandmarks = pts;
        if (pts.length > 0) {
          let offset = 0;
          for (let i = 0; i < Math.min(33, pts.length); i += 1) {
            poseOut[offset] = pts[i].x;
            poseOut[offset + 1] = pts[i].y;
            poseOut[offset + 2] = pts[i].z;
            if ((pts[i].visibility ?? 1) > 0.35) {
              visibleCount += 1;
            }
            offset += 3;
          }
        }
        latestPoseVisible = visibleCount;
        lastPoseFrameCounter = frameCounter;
        latestPose = poseOut;
      }

      async function initHands() {
        setStatus('Loading MediaPipe scripts...');
        await loadScript('https://cdn.jsdelivr.net/npm/@mediapipe/hands/hands.js');
        await loadScript('https://cdn.jsdelivr.net/npm/@mediapipe/pose/pose.js');
        await loadScript('https://cdn.jsdelivr.net/npm/@mediapipe/drawing_utils/drawing_utils.js');

        if (typeof Hands === 'undefined') {
          throw new Error('MediaPipe Hands not available (script blocked)');
        }

        if (typeof Pose === 'undefined') {
          throw new Error('MediaPipe Pose not available (script blocked)');
        }

        hands = new Hands({
          locateFile: (file) => 'https://cdn.jsdelivr.net/npm/@mediapipe/hands/' + file
        });

        pose = new Pose({
          locateFile: (file) => 'https://cdn.jsdelivr.net/npm/@mediapipe/pose/' + file
        });

        hands.setOptions({
          maxNumHands: MAX_HANDS,
          modelComplexity: 0,
          minDetectionConfidence: 0.5,
          minTrackingConfidence: 0.6
        });

        pose.setOptions({
          modelComplexity: 0,
          smoothLandmarks: true,
          minDetectionConfidence: 0.5,
          minTrackingConfidence: 0.5
        });

        hands.onResults(onHandsResults);
        pose.onResults(onPoseResults);
      }

      function getUserMediaCompat(constraints) {
        if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
          return navigator.mediaDevices.getUserMedia(constraints);
        }

        const legacyGetUserMedia =
          navigator.getUserMedia ||
          navigator.webkitGetUserMedia ||
          navigator.mozGetUserMedia ||
          navigator.msGetUserMedia;

        if (!legacyGetUserMedia) {
          return Promise.reject(new Error('getUserMedia is not available in this WebView'));
        }

        return new Promise((resolve, reject) => {
          legacyGetUserMedia.call(navigator, constraints, resolve, reject);
        });
      }

      async function start() {
        try {
          await initHands();

          setStatus('Requesting camera permission...');

          const stream = await getUserMediaCompat({
            video: {
              facingMode: '${facingMode}',
              width: { ideal: VIDEO_WIDTH, max: VIDEO_WIDTH },
              height: { ideal: VIDEO_HEIGHT, max: VIDEO_HEIGHT },
              frameRate: { ideal: TARGET_FPS, max: VIDEO_MAX_FPS }
            },
            audio: false
          });

          video.srcObject = stream;
          await new Promise((resolve) => {
            video.onloadedmetadata = () => resolve();
          });
          await video.play();
          fitCanvas();
          setStatus('Hand landmark detection started');

          const processFrame = () => {
            const now = performance.now();
            if (hands && video.readyState >= 2 && !processingFrame && now - lastProcessTime >= FRAME_INTERVAL_MS) {
              if (previousTickTime > 0) {
                const instantFps = 1000 / Math.max(now - previousTickTime, 1);
                smoothFps = smoothFps === 0 ? instantFps : smoothFps * 0.85 + instantFps * 0.15;
              }
              previousTickTime = now;
              lastProcessTime = now;
              frameCounter += 1;
              processingFrame = true;

              const shouldRunPose = !!pose && !poseProcessing && frameCounter % POSE_EVERY_N_FRAMES === 0;
              if (shouldRunPose && pose) {
                poseProcessing = true;
                pose.send({ image: video })
                  .catch(() => {
                    // Ignore frame-level processing errors.
                  })
                  .finally(() => {
                    poseProcessing = false;
                  });
              }

              hands.send({ image: video })
                .catch(() => {
                  // Ignore frame-level processing errors.
                })
                .finally(() => {
                  processingFrame = false;
                });
            }
            requestAnimationFrame(processFrame);
          };

          processFrame();
        } catch (err) {
          setStatus('Error: ' + (err?.message || err));
        }
      }

      start();
    </script>
  </body>
</html>
`;
}

export default function HandLandmarkWebView({ onLandmarks, cameraFacing = 'front' }: HandLandmarkWebViewProps) {
  const html = buildHandLandmarkHtml(cameraFacing);

  return (
    <View style={styles.container}>
      <WebView
        key={cameraFacing}
        originWhitelist={["*"]}
        source={{ html, baseUrl: 'https://localhost' }}
        javaScriptEnabled
        allowsInlineMediaPlayback
        mediaPlaybackRequiresUserAction={false}
        mediaCapturePermissionGrantType="grantIfSameHostElsePrompt"
        onMessage={(event) => {
          if (!onLandmarks) {
            return;
          }
          try {
            const parsed = JSON.parse(event.nativeEvent.data);
            if (parsed?.type === 'landmarks') {
              onLandmarks({
                left: Array.isArray(parsed.left) ? parsed.left : [],
                right: Array.isArray(parsed.right) ? parsed.right : [],
                pose: Array.isArray(parsed.pose) ? parsed.pose : [],
                detectedHands: Number(parsed.detectedHands || 0),
                fps: typeof parsed.fps === 'number' ? parsed.fps : undefined,
                timestamp: typeof parsed.timestamp === 'number' ? parsed.timestamp : undefined,
                poseFrameAge: typeof parsed.poseFrameAge === 'number' ? parsed.poseFrameAge : undefined,
                poseVisible: typeof parsed.poseVisible === 'number' ? parsed.poseVisible : undefined,
              });
            }
          } catch {
            // Ignore malformed bridge messages.
          }
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
});
