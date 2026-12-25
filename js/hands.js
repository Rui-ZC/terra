/* ============================================================
   TERRA — hand tracking (MediaPipe Tasks Vision, fully local)
   ============================================================ */

const WASM_BASE = new URL('./vendor/wasm', import.meta.url).href;
const MODEL_URL = new URL('../assets/models/hand_landmarker.task', import.meta.url).href;
const MODEL_BYTES = 7819105;

const CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * Turn one MediaPipe hand (21 normalized landmarks) into the
 * higher-level signals the earth uses.
 */
export function analyzeHand(landmarks) {
  const wrist = landmarks[0];
  const middleMcp = landmarks[9];
  const span = Math.max(dist(wrist, middleMcp), 1e-4);
  const width = Math.max(dist(landmarks[5], landmarks[17]), 1e-4);

  const tips = [8, 12, 16, 20];
  const pips = [6, 10, 14, 18];
  const mcps = [5, 9, 13, 17];

  let extended = 0;
  const fingers = [];
  for (let i = 0; i < 4; i++) {
    const tip = landmarks[tips[i]];
    const pip = landmarks[pips[i]];
    const mcp = landmarks[mcps[i]];
    const open = dist(tip, wrist) > dist(pip, wrist) * 1.1 &&
      dist(tip, mcp) > dist(pip, mcp) * 1.04;
    fingers.push(open);
    if (open) extended++;
  }

  const pinchDistance = dist(landmarks[4], landmarks[8]);
  const pinchRatio = pinchDistance / span;
  const indexReach = dist(landmarks[8], wrist) / span;
  const indexBend = dist(landmarks[8], landmarks[5]) / width;
  const pinching = pinchRatio < 0.46 && indexReach > 0.82 && indexBend > 0.5;

  let gesture = 'idle';
  if (pinching) gesture = 'pinch';
  else if (extended >= 4) gesture = 'palm';
  else if (extended === 0) gesture = 'fist';

  const palm = {
    x: (wrist.x * 2 + landmarks[5].x + landmarks[9].x + landmarks[13].x + landmarks[17].x) / 6,
    y: (wrist.y * 2 + landmarks[5].y + landmarks[9].y + landmarks[13].y + landmarks[17].y) / 6,
  };
  const pinchPoint = {
    x: (landmarks[4].x + landmarks[8].x) / 2,
    y: (landmarks[4].y + landmarks[8].y) / 2,
  };

  return {
    landmarks,
    palm,
    pinchPoint,
    span,
    extended,
    fingers,
    pinchRatio,
    pinching,
    gesture,
    // screen space is mirrored, so flip x for cursor + rotation
    screenPalm: { x: 1 - palm.x, y: palm.y },
    screenPinch: { x: 1 - pinchPoint.x, y: pinchPoint.y },
  };
}

export function classifyHands(hands) {
  const sorted = hands.slice().sort((a, b) => b.span - a.span);
  const primary = sorted[0] || null;
  const openHands = hands.filter((hand) => hand.extended >= 3);
  const zoom = hands.length >= 2 && openHands.length >= 2;

  let gesture = null;
  if (zoom) gesture = 'zoom';
  else if (primary) {
    if (primary.gesture === 'pinch') gesture = 'pinch';
    else if (primary.gesture === 'fist') gesture = 'fist';
    else if (primary.gesture === 'palm') gesture = 'palm';
  }

  let twoHandDistance = null;
  if (hands.length >= 2) {
    const [a, b] = hands;
    twoHandDistance = Math.hypot(a.palm.x - b.palm.x, a.palm.y - b.palm.y);
  }

  return { hands, primary, gesture, twoHandDistance, zoom };
}

export class HandTracker {
  constructor({
    onFrame,
    onStatus,
    onError,
    delegate = 'GPU',
    cadenceMs = 36,
    searchCadenceMs = 90,
    cameraWidth = 640,
    cameraHeight = 480,
    cameraFps = 24,
  } = {}) {
    this.onFrame = onFrame;
    this.onStatus = onStatus;
    this.onError = onError;
    this.delegate = delegate;
    this.cadenceMs = cadenceMs;
    this.searchCadenceMs = searchCadenceMs;
    this.cameraWidth = cameraWidth;
    this.cameraHeight = cameraHeight;
    this.cameraFps = cameraFps;

    this.stats = { detects: 0, totalMs: 0, lastMs: 0, avgMs: 0 };
    this.running = false;
    this.loading = false;
    this.landmarker = null;
    this.video = null;
    this.canvas = null;
    this.ctx = null;
    this.stream = null;
    this.frameId = 0;
    this.lastDetect = 0;
    this.lastSeen = 0;
    this.hadHand = false;
    this.videoSize = { w: 0, h: 0 };
    this.tick = this.tick.bind(this);
  }

  status(text, kind = 'ready') {
    this.onStatus?.(text, kind);
  }

  async start(video, canvas) {
    if (this.running || this.loading) return;
    this.loading = true;
    this.video = video;
    this.canvas = canvas;
    this.ctx = canvas?.getContext('2d') || null;

    try {
      this.status('正在准备手势引擎', 'loading');
      const [, ] = await Promise.all([
        this.ensureLandmarker(),
        this.openCamera(video),
      ]);

      this.running = true;
      this.loading = false;
      this.hadHand = false;
      this.lastSeen = 0;
      this.lastDetect = 0;
      this.videoSize = { w: 0, h: 0 };
      this.status('寻找手掌', 'live');
      this.frameId = requestAnimationFrame(this.tick);
    } catch (error) {
      this.loading = false;
      this.stopCamera();
      const err = error instanceof Error ? error : new Error(String(error));
      this.status(err.message || '手势引擎启动失败', 'error');
      this.onError?.(err);
      throw err;
    }
  }

  async ensureLandmarker() {
    if (this.landmarker) return;

    try {
      // GitHub Pages and CDNs may gzip the model: Content-Length is then the
      // compressed size, so only compare against MODEL_BYTES for identity responses.
      const head = await fetch(MODEL_URL, { method: 'HEAD' });
      const encoding = (head.headers.get('content-encoding') || 'identity').toLowerCase();
      const size = Number(head.headers.get('content-length') || 0);
      if (encoding === 'identity' && size > 0 && size !== MODEL_BYTES) {
        const mb = (size / 1048576).toFixed(1);
        throw new Error(`手势模型不完整（${mb} / 7.5 MB），请等待下载完成`);
      }
    } catch (error) {
      if (error instanceof Error && error.message.includes('手势模型')) throw error;
      // HEAD may be unsupported — let MediaPipe try anyway.
    }

    const vision = await import('./vendor/vision_bundle.mjs');
    const { FilesetResolver, HandLandmarker } = vision;
    this.status('加载手势模型', 'loading');
    const fileset = await FilesetResolver.forVisionTasks(WASM_BASE);

    const options = {
      baseOptions: {
        modelAssetPath: MODEL_URL,
        delegate: this.delegate,
      },
      runningMode: 'VIDEO',
      numHands: 2,
      minHandDetectionConfidence: 0.55,
      minHandPresenceConfidence: 0.5,
      minTrackingConfidence: 0.5,
    };

    try {
      this.landmarker = await HandLandmarker.createFromOptions(fileset, options);
    } catch (gpuError) {
      this.status('切换至 CPU 模式', 'loading');
      options.baseOptions.delegate = 'CPU';
      this.delegate = 'CPU';
      this.landmarker = await HandLandmarker.createFromOptions(fileset, options);
    }
  }

  async openCamera(video) {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('当前浏览器不支持摄像头，请使用鼠标浏览');
    }

    this.status('请求摄像头权限', 'loading');
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: 'user',
          width: { ideal: this.cameraWidth },
          height: { ideal: this.cameraHeight },
          frameRate: { ideal: this.cameraFps, max: 30 },
        },
        audio: false,
      });
    } catch (error) {
      const name = error?.name || '';
      if (name === 'NotAllowedError' || name === 'SecurityError') {
        throw new Error('摄像头权限被拒绝，已回退到鼠标模式');
      }
      if (name === 'NotFoundError' || name === 'OverconstrainedError') {
        throw new Error('没有找到可用的摄像头，已回退到鼠标模式');
      }
      if (name === 'NotReadableError' || name === 'AbortError') {
        throw new Error('摄像头被其他应用占用，已回退到鼠标模式');
      }
      throw new Error('无法打开摄像头，已回退到鼠标模式');
    }

    video.srcObject = this.stream;
    video.muted = true;
    video.playsInline = true;

    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('摄像头画面加载超时')), 12000);
      const done = () => {
        clearTimeout(timer);
        resolve();
      };
      if (video.readyState >= 2) done();
      else video.addEventListener('loadeddata', done, { once: true });
    });

    await video.play().catch(() => {});
    await new Promise((resolve) => {
      if (video.videoWidth > 0) resolve();
      else video.addEventListener('loadedmetadata', resolve, { once: true });
    });
  }

  stopCamera() {
    if (this.stream) {
      for (const track of this.stream.getTracks()) track.stop();
      this.stream = null;
    }
    if (this.video) {
      this.video.srcObject = null;
    }
  }

  loopStatus(now) {
    if (this.hadHand) {
      if (now - this.lastSeen > 900) {
        this.hadHand = false;
        this.status('寻找手掌', 'live');
      }
    }
  }

  tick() {
    if (!this.running) return;
    const now = performance.now();
    let interval = this.hadHand ? this.cadenceMs : this.searchCadenceMs;
    if (this.delegate === 'CPU') {
      // WASM inference blocks the main thread; leave room for rendering between runs.
      interval += Math.min(60, Math.max(0, this.stats.lastMs * 0.9));
    }

    if (!document.hidden && this.video && this.video.readyState >= 2 && this.landmarker && now - this.lastDetect >= interval) {
      this.lastDetect = now;
      try {
        const t0 = performance.now();
        const result = this.landmarker.detectForVideo(this.video, now);
        const cost = performance.now() - t0;
        const stats = this.stats;
        stats.detects++;
        stats.totalMs += cost;
        stats.lastMs = +cost.toFixed(2);
        stats.avgMs = +(stats.totalMs / stats.detects).toFixed(2);

        const hands = (result.landmarks || []).map(analyzeHand);
        const classified = classifyHands(hands);

        if (hands.length) {
          this.lastSeen = now;
          if (!this.hadHand) {
            this.hadHand = true;
            this.status(hands.length > 1 ? '识别到双手' : '已锁定手掌', 'live');
          }
        }
        this.loopStatus(now);

        this.draw(result, classified);

        this.onFrame?.({
          ...classified,
          count: hands.length,
          timestamp: now,
        });
      } catch (error) {
        // A single bad frame should never kill the loop.
        if (String(error?.message || '').includes('timestamp')) {
          this.lastDetect = 0;
        }
      }
    }

    this.frameId = requestAnimationFrame(this.tick);
  }

  draw(result, classified) {
    const { video, canvas, ctx } = this;
    if (!video || !canvas || !ctx || !video.videoWidth) return;

    // Backing store only needs to be as sharp as the small preview panel.
    const maxW = 480;
    const scale = Math.min(1, maxW / video.videoWidth);
    const cw = Math.round(video.videoWidth * scale);
    const ch = Math.round(video.videoHeight * scale);
    if (this.videoSize.w !== cw || this.videoSize.h !== ch) {
      this.videoSize = { w: cw, h: ch };
      canvas.width = cw;
      canvas.height = ch;
    }

    const w = cw;
    const h = ch;
    ctx.clearRect(0, 0, w, h);

    const hands = result.landmarks || [];
    if (!hands.length) return;

    // The preview is tiny, so keep the skeleton line width constant on screen.
    const line = 2.4 * (w / 480) + 0.6;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    hands.forEach((landmarks, index) => {
      const info = classified.hands[index];
      const accent = info?.gesture === 'pinch' ? '#ffc780' : '#7fe7ff';
      const px = landmarks.map((point) => [point.x * w, point.y * h]);

      // Soft halo + crisp bone, batched into two strokes (no shadowBlur).
      const traceBones = () => {
        ctx.beginPath();
        for (const [a, b] of CONNECTIONS) {
          ctx.moveTo(px[a][0], px[a][1]);
          ctx.lineTo(px[b][0], px[b][1]);
        }
      };
      ctx.strokeStyle = accent;
      ctx.globalAlpha = 0.16;
      ctx.lineWidth = line * 3.4;
      traceBones();
      ctx.stroke();
      ctx.globalAlpha = 0.86;
      ctx.lineWidth = line;
      traceBones();
      ctx.stroke();

      const dot = (indices, fill, radius) => {
        if (!indices.length) return;
        ctx.beginPath();
        for (const i of indices) {
          ctx.moveTo(px[i][0] + radius, px[i][1]);
          ctx.arc(px[i][0], px[i][1], radius, 0, Math.PI * 2);
        }
        ctx.fillStyle = fill;
        ctx.fill();
      };
      const pinching = info?.gesture === 'pinch';
      const tipIdx = pinching ? [12, 16, 20] : [4, 8, 12, 16, 20];
      const jointIdx = [0, 1, 2, 3, 5, 6, 7, 9, 10, 11, 13, 14, 15, 17, 18, 19];
      dot(jointIdx, 'rgba(220, 248, 255, 0.9)', line * 0.92);
      dot(tipIdx, accent, line * 1.45);
      if (pinching) dot([4, 8], '#ffe2b3', line * 1.5);

      if (info) {
        ctx.globalAlpha = 0.28;
        ctx.strokeStyle = accent;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(info.palm.x * w, info.palm.y * h, info.span * w * 0.6, 0, Math.PI * 2);
        ctx.stroke();
      }
    });
    ctx.globalAlpha = 1;
  }

  async stop() {
    this.running = false;
    cancelAnimationFrame(this.frameId);
    this.stopCamera();
    if (this.ctx && this.canvas) {
      this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    }
    this.status('手势已暂停', 'ready');
    this.onFrame?.({
      hands: [],
      primary: null,
      gesture: null,
      twoHandDistance: null,
      count: 0,
      timestamp: performance.now(),
    });
  }

  async dispose() {
    await this.stop();
    try {
      this.landmarker?.close?.();
    } catch {
      // ignore
    }
    this.landmarker = null;
  }
}
