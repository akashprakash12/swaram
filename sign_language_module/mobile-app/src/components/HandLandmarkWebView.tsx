import React from 'react';
import { StyleSheet, View } from 'react-native';
import { WebView } from 'react-native-webview';

const HAND_LANDMARK_HTML = `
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
      const LOW_END_MODE = true;
      const TARGET_FPS = LOW_END_MODE ? 6 : 15;
      const FRAME_INTERVAL_MS = 1000 / TARGET_FPS;
      const DRAW_CONNECTIONS = !LOW_END_MODE;
      const MAX_HANDS = 2;

      const video = document.getElementById('video');
      const canvas = document.getElementById('canvas');
      const statusEl = document.getElementById('status');
      const ctx = canvas.getContext('2d');
      let lastProcessTime = 0;
      let lastCanvasWidth = 0;
      let lastCanvasHeight = 0;
      let hands = null;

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

      function onResults(results) {
        fitCanvas();
        ctx.save();
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(results.image, 0, 0, canvas.width, canvas.height);

        if (results.multiHandLandmarks && results.multiHandLandmarks.length > 0) {
          statusEl.textContent = 'Hands detected: ' + results.multiHandLandmarks.length;
        } else {
          statusEl.textContent = 'Show your hand in front of camera';
        }

        for (const landmarks of results.multiHandLandmarks || []) {
          if (DRAW_CONNECTIONS) {
            drawConnectors(ctx, landmarks, HAND_CONNECTIONS, {
              color: '#00FF88',
              lineWidth: 2
            });
          }

          drawLandmarks(ctx, landmarks, {
            color: '#FF3B30',
            lineWidth: 1,
            radius: LOW_END_MODE ? 3 : 5
          });
        }

        ctx.restore();
      }

      async function initHands() {
        setStatus('Loading MediaPipe scripts...');
        await loadScript('https://cdn.jsdelivr.net/npm/@mediapipe/hands/hands.js');
        await loadScript('https://cdn.jsdelivr.net/npm/@mediapipe/drawing_utils/drawing_utils.js');

        if (typeof Hands === 'undefined') {
          throw new Error('MediaPipe Hands not available (script blocked)');
        }

        hands = new Hands({
          locateFile: (file) => 'https://cdn.jsdelivr.net/npm/@mediapipe/hands/' + file
        });

        hands.setOptions({
          maxNumHands: MAX_HANDS,
          modelComplexity: 0,
          minDetectionConfidence: 0.3,
          minTrackingConfidence: 0.3
        });

        hands.onResults(onResults);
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
              facingMode: 'user',
              width: LOW_END_MODE ? { ideal: 320, max: 320 } : { ideal: 640 },
              height: LOW_END_MODE ? { ideal: 240, max: 240 } : { ideal: 480 },
              frameRate: LOW_END_MODE ? { ideal: 15, max: 15 } : { ideal: 24, max: 24 }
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

          const processFrame = async () => {
            const now = performance.now();
            if (hands && video.readyState >= 2 && now - lastProcessTime >= FRAME_INTERVAL_MS) {
              lastProcessTime = now;
              await hands.send({ image: video });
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

export default function HandLandmarkWebView() {
  return (
    <View style={styles.container}>
      <WebView
        originWhitelist={["*"]}
        source={{ html: HAND_LANDMARK_HTML, baseUrl: 'https://localhost' }}
        javaScriptEnabled
        allowsInlineMediaPlayback
        mediaPlaybackRequiresUserAction={false}
        mediaCapturePermissionGrantType="grantIfSameHostElsePrompt"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    borderRadius: 12,
    overflow: 'hidden',
  },
});
