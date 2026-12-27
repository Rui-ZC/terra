/* ============================================================
   TERRA — interactive earth
   Three.js scene + camera gestures + mouse / touch fallback
   ============================================================ */

import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { HandTracker } from './hands.js?v=5';

const $ = (id) => document.getElementById(id);
const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
const damp = (a, b, lambda, dt) => THREE.MathUtils.damp(a, b, lambda, dt);
const urlParams = new URLSearchParams(location.search);
const DEG = Math.PI / 180;
const UP = new THREE.Vector3(0, 1, 0);
const RIGHT = new THREE.Vector3(1, 0, 0);
const FRONT = new THREE.Vector3(0, 0, 1);
const SUN_DIR = new THREE.Vector3(0.82, 0.3, 0.62).normalize();
const MODEL_BYTES = 7819105;

// Orbit floor keeps the 8K map near 1:1 sharpness. Selecting a city unlocks a
// closer inspection floor, where the on-demand city imagery patch takes over.
const ZOOM_ORBIT_FLOOR = 1.9;
const ZOOM_FLOOR = 1.035;
const MIN_ZOOM_HEIGHT = 0.02;
const ZOOM_CEIL_FACTOR = 1.7;

// City imagery: on-demand 2048×2048 Esri World Imagery export, centred on the
// selected city and covering a physical square of roughly 440 km × 440 km.
// It is never bundled with the site; failures/offline leave the local globe.
const CITY_IMAGERY_SERVICE = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/export';
// Exact copyrightText reported by the World Imagery service metadata.
const CITY_IMAGERY_ATTRIBUTION = 'Source: Esri, Vantor, Earthstar Geographics, and the GIS User Community';
const CITY_IMAGERY_HALF_LAT = 2.0;
const CITY_IMAGERY_SIZE = 2048;
const CITY_IMAGERY_TIMEOUT = 20000;
const CITY_IMAGERY_CACHE = 2;
const cityImageryAllowed = !urlParams.has('nocity') && !navigator.connection?.saveData;

const CITIES = [
  {
    name: '北京', en: 'BEIJING', code: 'CN-01', lat: 39.9, lon: 116.4,
    tz: 'Asia/Shanghai', zone: 'UTC+8',
    desc: '中轴线的灯光穿过七百年的夜色。',
  },
  {
    name: '东京', en: 'TOKYO', code: 'JP-01', lat: 35.68, lon: 139.69,
    tz: 'Asia/Tokyo', zone: 'UTC+9',
    desc: '十字路口的每一次绿灯，都像一次小型潮汐。',
  },
  {
    name: '新加坡', en: 'SINGAPORE', code: 'SG-01', lat: 1.35, lon: 103.82,
    tz: 'Asia/Singapore', zone: 'UTC+8',
    desc: '雨林与玻璃幕墙，共享同一片湿热的风。',
  },
  {
    name: '悉尼', en: 'SYDNEY', code: 'AU-01', lat: -33.87, lon: 151.21,
    tz: 'Australia/Sydney', zone: 'UTC+11',
    desc: '海港的风把歌剧院的帆，轻轻吹向夜色。',
  },
  {
    name: '迪拜', en: 'DUBAI', code: 'AE-01', lat: 25.2, lon: 55.27,
    tz: 'Asia/Dubai', zone: 'UTC+4',
    desc: '沙丘的尽头，塔尖替城市触碰星空。',
  },
  {
    name: '开罗', en: 'CAIRO', code: 'EG-01', lat: 30.04, lon: 31.24,
    tz: 'Africa/Cairo', zone: 'UTC+2',
    desc: '尼罗河穿过沙漠，带着五千年的倒影。',
  },
  {
    name: '伦敦', en: 'LONDON', code: 'GB-01', lat: 51.5, lon: -0.12,
    tz: 'Europe/London', zone: 'UTC+0',
    desc: '泰晤士河把雾、钟声与灯光揉在一起。',
  },
  {
    name: '巴黎', en: 'PARIS', code: 'FR-01', lat: 48.85, lon: 2.35,
    tz: 'Europe/Paris', zone: 'UTC+1',
    desc: '塞纳河畔的夜色，永远比明信片慢半拍。',
  },
  {
    name: '纽约', en: 'NEW YORK', code: 'US-01', lat: 40.71, lon: -74,
    tz: 'America/New_York', zone: 'UTC-5',
    desc: '曼哈顿的网格里，夜晚从不真正熄灭。',
  },
  {
    name: '里约热内卢', en: 'RIO', code: 'BR-01', lat: -22.91, lon: -43.17,
    tz: 'America/Sao_Paulo', zone: 'UTC-3',
    desc: '基督像俯瞰着海湾，桑巴在街角继续。',
  },
  {
    name: '开普敦', en: 'CAPE TOWN', code: 'ZA-01', lat: -33.92, lon: 18.42,
    tz: 'Africa/Johannesburg', zone: 'UTC+2',
    desc: '桌山把云铺成桌布，大西洋在脚下翻页。',
  },
  {
    name: '旧金山', en: 'SAN FRANCISCO', code: 'US-02', lat: 37.77, lon: -122.42,
    tz: 'America/Los_Angeles', zone: 'UTC-8',
    desc: '雾从金门大桥上漫过，像一层缓慢的代码。',
  },
];

const state = {
  started: false,
  handsOn: false,
  handsStarting: false,
  autoSpin: true,
  handPaused: false,
  selected: null,
  focusTween: null,
  targetDistance: 5,
  baseDistance: 4.7,
  globeTarget: { x: 0, y: 0 },
  introHidden: false,
  guideOpen: false,
  deepZoom: false,
  pointerDrag: null,
  multiTouch: null,
  handCursorVisible: false,
};

const quality = {
  // WebGL pixel budget: DOM UI stays at native resolution, only the 3D canvas
  // is capped, which keeps large / high-DPI screens sharp without melting iGPUs.
  maxPixels: Number(urlParams.get('budget')) || (window.innerWidth < 900 ? 1.35e6 : 2.25e6),
  maxDpr: 2,
  scale: 1,
  minScale: 0.62,
  pixelRatio: 1,
  adaptive: !urlParams.has('nodrs'),
  frames: 0,
  elapsed: 0,
  slow: 0,
  fast: 0,
  cooldownUntil: 0,
  changes: 0,
  lastAvgMs: 0,
};

const hand = {
  active: false,
  smoothPalm: null,
  lastPalm: null,
  cursor: { x: window.innerWidth / 2, y: window.innerHeight / 2 },
  target: { x: window.innerWidth / 2, y: window.innerHeight / 2 },
  pinching: false,
  pinchTravel: 0,
  pinchLast: null,
  pinchDragged: false,
  zoomStart: null,
  lastFrameAt: 0,
  lastGesture: null,
  hoverCity: null,
};

let toastTimer = 0;
let clockAccum = 0;

/* ------------------------------------------------------------
   boot / hud helpers
   ------------------------------------------------------------ */

function bootProgress(ratio) {
  const pct = Math.round(clamp(ratio, 0, 1) * 100);
  const bar = $('bootBar');
  const label = $('bootPct');
  if (bar) bar.style.width = `${pct}%`;
  if (label) label.textContent = `${pct}%`;
}

function setBootSub(text) {
  const el = document.querySelector('.boot-sub');
  if (el) el.textContent = text;
}

function toast(message, duration = 2800) {
  const el = $('toast');
  if (!el) return;
  el.textContent = message;
  el.classList.add('is-visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('is-visible'), duration);
}

const uiCache = {
  statusText: '',
  statusKind: '',
  badge: '',
  gesture: undefined,
};

function setStatus(text, kind = 'ready') {
  const el = $('status');
  if (uiCache.statusText !== text) {
    const label = $('statusText');
    if (label) label.textContent = text;
    uiCache.statusText = text;
  }
  if (!el || uiCache.statusKind === kind) return;
  uiCache.statusKind = kind;
  el.classList.toggle('is-live', kind === 'live');
  el.classList.toggle('is-warn', kind === 'warn');
  el.classList.toggle('is-error', kind === 'error');
}

function setCamBadge(text) {
  if (uiCache.badge === text) return;
  uiCache.badge = text;
  const el = $('camBadge');
  if (el) el.textContent = text;
}

const GESTURE_TEXT = {
  palm: '手掌 · 旋转',
  zoom: '双手 · 缩放',
  pinch: '捏合 · 选择',
  fist: '握拳 · 暂停',
};
const gestureChips = document.querySelectorAll('.gesture-chip');

function setGestureChip(gesture) {
  if (uiCache.gesture === gesture) return;
  uiCache.gesture = gesture;
  gestureChips.forEach((el) => {
    el.classList.toggle('is-active', Boolean(gesture) && el.dataset.gesture === gesture);
  });
  const label = $('camGesture');
  if (label) label.textContent = gesture ? GESTURE_TEXT[gesture] : '—';
}

/* ------------------------------------------------------------
   scene
   ------------------------------------------------------------ */

const canvas = $('scene');
let renderer;
try {
  renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    powerPreference: 'high-performance',
  });
} catch (error) {
  setBootSub('当前设备无法启动 WebGL');
  bootProgress(0);
  throw error;
}

renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x02040a);

const camera = new THREE.PerspectiveCamera(
  38,
  window.innerWidth / window.innerHeight,
  0.1,
  220,
);
camera.position.set(0, 0, 6.6);

const globe = new THREE.Group();
scene.add(globe);

const tilt = new THREE.Group();
tilt.rotation.z = -23.4 * DEG;
globe.add(tilt);

const TILT_AXIS = new THREE.Vector3(0, 1, 0).applyQuaternion(tilt.quaternion).normalize();

const spin = new THREE.Group();
tilt.add(spin);

const halo = new THREE.Group();
scene.add(halo);

const maxAnisotropy = renderer.capabilities.getMaxAnisotropy();

/* ------------------------------------------------------------
   textures
   ------------------------------------------------------------ */

const manager = new THREE.LoadingManager();
const texLoader = new THREE.TextureLoader(manager);

function loadTexture(file, srgb = false) {
  const texture = texLoader.load(`./assets/textures/${file}`);
  texture.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  texture.anisotropy = Math.min(16, maxAnisotropy);
  return texture;
}

// High-res maps (8K day/night, 4K clouds) are used whenever the GPU accepts
// 8192px textures, phones included, so close-ups stay sharp. ?lod2k forces
// the lightweight 2K set for low-memory devices, and Data Saver does too.
const use8kDay = renderer.capabilities.maxTextureSize >= 8192
  && !urlParams.has('lod2k')
  && !navigator.connection?.saveData;

// Desktop, tablet and phone GPUs that report 8192px textures all receive the
// high-res WebP set; anything smaller (or ?lod2k) falls back to the 2K maps.
const maps = {
  day: loadTexture(use8kDay ? 'earth_day_8192.webp' : 'earth_day_2048.jpg', true),
  night: loadTexture(use8kDay ? 'earth_night_8192.webp' : 'earth_night_2048.png', true),
  clouds: loadTexture(use8kDay ? 'earth_clouds_4096.webp' : 'earth_clouds_2048.jpg'),
  normal: loadTexture('earth_normal_2048.jpg'),
  spec: loadTexture('earth_specular_2048.jpg'),
};

manager.onProgress = (_url, loaded, total) => {
  bootProgress(0.08 + (loaded / Math.max(total, 1)) * 0.82);
  setBootSub('正在编织大气层');
};
manager.onLoad = () => {
  bootProgress(1);
  setTimeout(finishBoot, 160);
};
manager.onError = (url) => {
  console.warn('[terra] texture failed', url);
  toast('部分地球贴图未能加载');
};

let bootFinished = false;
function finishBoot() {
  if (bootFinished) return;
  bootFinished = true;
  const boot = $('boot');
  if (boot) boot.classList.add('is-done');
  setStatus('准备就绪', 'ready');
  state.targetDistance = computeBaseDistance();
  setTimeout(() => {
    if (!state.started) setStatus('等待启动', 'ready');
  }, 1600);
}
setTimeout(() => {
  if (!bootFinished) {
    bootProgress(1);
    finishBoot();
  }
}, 12000);

/* ------------------------------------------------------------
   earth
   ------------------------------------------------------------ */

const cityFallbackTexture = new THREE.DataTexture(
  new Uint8Array([0, 0, 0, 255]),
  1,
  1,
  THREE.RGBAFormat,
);
cityFallbackTexture.needsUpdate = true;

const earthUniforms = {
  uDay: { value: maps.day },
  uNight: { value: maps.night },
  uSpec: { value: maps.spec },
  uNormal: { value: maps.normal },
  uSun: { value: SUN_DIR },
  uCityMap: { value: cityFallbackTexture },
  uCityRect: { value: new THREE.Vector4(0, 0, 1, 1) },
  uCityMix: { value: 0 },
};

const earthMaterial = new THREE.ShaderMaterial({
  uniforms: earthUniforms,
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    varying vec3 vNormalW;
    varying vec3 vPosW;

    void main() {
      vUv = uv;
      vec4 world = modelMatrix * vec4(position, 1.0);
      vPosW = world.xyz;
      vNormalW = normalize(mat3(modelMatrix) * normal);
      gl_Position = projectionMatrix * viewMatrix * world;
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D uDay;
    uniform sampler2D uNight;
    uniform sampler2D uSpec;
    uniform sampler2D uNormal;
    uniform vec3 uSun;
    uniform sampler2D uCityMap;
    uniform vec4 uCityRect; // lonMin, latMin, 1 / dLon, 1 / dLat
    uniform float uCityMix;

    varying vec2 vUv;
    varying vec3 vNormalW;
    varying vec3 vPosW;

    void main() {
      vec3 N = normalize(vNormalW);
      vec3 V = normalize(cameraPosition - vPosW);
      vec3 L = normalize(uSun);

      vec3 mapN = texture2D(uNormal, vUv).xyz * 2.0 - 1.0;
      vec3 dpdx = dFdx(vPosW);
      vec3 dpdy = dFdy(vPosW);
      vec2 duvdx = dFdx(vUv);
      vec2 duvdy = dFdy(vUv);
      vec3 T = normalize(dpdx * duvdy.y - dpdy * duvdx.y);
      vec3 B = normalize(-dpdx * duvdy.x + dpdy * duvdx.x);
      vec3 Nt = normalize(mat3(T, B, N) * mapN);
      N = normalize(mix(N, Nt, 0.72));

      float ndl = dot(N, L);
      float terminator = smoothstep(-0.16, 0.3, ndl);
      float diffuse = max(ndl, 0.0);

      vec3 dayC = texture2D(uDay, vUv).rgb;
      if (uCityMix > 0.001) {
        vec2 cityUv = vec2(
          (vUv.x * 360.0 - 180.0 - uCityRect.x) * uCityRect.z,
          (vUv.y * 180.0 - 90.0 - uCityRect.y) * uCityRect.w
        );
        float inside = step(0.0, cityUv.x) * step(cityUv.x, 1.0)
          * step(0.0, cityUv.y) * step(cityUv.y, 1.0);
        vec2 feather = smoothstep(vec2(0.0), vec2(0.16), min(cityUv, 1.0 - cityUv));
        float cityMask = inside * feather.x * feather.y * uCityMix;
        vec3 cityC = texture2D(uCityMap, clamp(cityUv, 0.0, 1.0)).rgb;
        dayC = mix(dayC, cityC, cityMask);
      }
      float luma = dot(dayC, vec3(0.2126, 0.7152, 0.0722));
      dayC = mix(vec3(luma), dayC, 1.28);
      dayC = pow(max(dayC, 0.0), vec3(1.05)) * 1.06;
      vec3 nightC = texture2D(uNight, vUv).rgb;
      nightC = pow(nightC, vec3(1.22)) * vec3(1.35, 1.0, 0.72) * 2.1;

      float specMask = smoothstep(0.32, 0.82, texture2D(uSpec, vUv).r);
      vec3 H = normalize(L + V);
      float spec = pow(max(dot(N, H), 0.0), 140.0) * specMask * 0.4 * terminator;
      vec3 R = reflect(-V, N);
      float sheen = pow(max(dot(R, L), 0.0), 9.0) * specMask * 0.008 * terminator;

      float fres = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 3.0);
      vec3 rimCol = mix(vec3(0.06, 0.2, 0.46), vec3(0.52, 0.82, 1.0), terminator);

      vec3 col = dayC * (diffuse * 1.16 + 0.014);
      col += nightC * (1.0 - smoothstep(-0.1, 0.32, ndl));
      col += spec * vec3(1.0, 0.93, 0.8);
      col += sheen * vec3(0.45, 0.72, 1.0);
      col += rimCol * fres * (0.38 + terminator * 0.52);
      col = mix(col, col * vec3(0.78, 0.92, 1.18), (1.0 - terminator) * 0.35);

      gl_FragColor = vec4(col, 1.0);
    }
  `,
});

const earth = new THREE.Mesh(new THREE.SphereGeometry(1, 128, 96), earthMaterial);
earth.rotation.y = 0;
spin.add(earth);

/* clouds */

const cloudMaterial = new THREE.ShaderMaterial({
  uniforms: {
    uMap: { value: maps.clouds },
    uSun: { value: SUN_DIR },
    uOpacity: { value: 0.3 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    varying vec3 vNormalW;
    varying vec3 vPosW;

    void main() {
      vUv = uv;
      vec4 world = modelMatrix * vec4(position, 1.0);
      vPosW = world.xyz;
      vNormalW = normalize(mat3(modelMatrix) * normal);
      gl_Position = projectionMatrix * viewMatrix * world;
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D uMap;
    uniform vec3 uSun;
    uniform float uOpacity;

    varying vec2 vUv;
    varying vec3 vNormalW;
    varying vec3 vPosW;

    void main() {
      // Cloud map is a grayscale JPEG: brightness = coverage.
      float cloud = texture2D(uMap, vUv).r;
      vec3 N = normalize(vNormalW);
      vec3 V = normalize(cameraPosition - vPosW);
      float ndl = dot(N, normalize(uSun));
      float lit = smoothstep(-0.22, 0.38, ndl);
      float rim = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 3.0);

      vec3 col = mix(vec3(0.02, 0.055, 0.11), vec3(0.9, 0.93, 0.97), lit);
      col += vec3(0.3, 0.6, 0.95) * rim * 0.24;

      float alpha = cloud * uOpacity * (0.55 + 0.45 * lit);
      gl_FragColor = vec4(col, alpha);
    }
  `,
  transparent: true,
  depthWrite: false,
  side: THREE.FrontSide,
});

const clouds = new THREE.Mesh(new THREE.SphereGeometry(1.006, 96, 64), cloudMaterial);
clouds.renderOrder = 1;
spin.add(clouds);

/* atmosphere */

const atmosphere = new THREE.Mesh(
  new THREE.SphereGeometry(1.062, 96, 64),
  new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(0x5a9fe0) },
      uIntensity: { value: 0.62 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vNormalW;
      varying vec3 vPosW;
      void main() {
        vec4 world = modelMatrix * vec4(position, 1.0);
        vPosW = world.xyz;
        vNormalW = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * world;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uIntensity;
      varying vec3 vNormalW;
      varying vec3 vPosW;
      void main() {
        vec3 N = normalize(vNormalW);
        vec3 V = normalize(cameraPosition - vPosW);
        float fres = pow(1.0 - abs(dot(N, V)), 3.4);
        float alpha = fres * uIntensity;
        gl_FragColor = vec4(uColor, alpha);
      }
    `,
    side: THREE.BackSide,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  }),
);
atmosphere.renderOrder = 3;
globe.add(atmosphere);

const rimGlow = new THREE.Mesh(
  new THREE.SphereGeometry(1.018, 96, 64),
  new THREE.ShaderMaterial({
    uniforms: { uColor: { value: new THREE.Color(0x8fdcff) } },
    vertexShader: /* glsl */ `
      varying vec3 vNormalW;
      varying vec3 vPosW;
      void main() {
        vec4 world = modelMatrix * vec4(position, 1.0);
        vPosW = world.xyz;
        vNormalW = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * world;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      varying vec3 vNormalW;
      varying vec3 vPosW;
      void main() {
        vec3 N = normalize(vNormalW);
        vec3 V = normalize(cameraPosition - vPosW);
        float fres = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 5.2);
        gl_FragColor = vec4(uColor, fres * 0.4);
      }
    `,
    side: THREE.FrontSide,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  }),
);
rimGlow.renderOrder = 2;
globe.add(rimGlow);

/* ------------------------------------------------------------
   stars, orbit, satellite
   ------------------------------------------------------------ */

function makeGlowTexture(inner = 'rgba(255,255,255,1)', outer = 'rgba(255,255,255,0)') {
  const size = 128;
  const el = document.createElement('canvas');
  el.width = size;
  el.height = size;
  const ctx = el.getContext('2d');
  const gradient = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  gradient.addColorStop(0, inner);
  gradient.addColorStop(0.28, inner);
  gradient.addColorStop(1, outer);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, size, size);
  const texture = new THREE.CanvasTexture(el);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

const starTexture = makeGlowTexture('rgba(255,255,255,1)', 'rgba(255,255,255,0)');

function makeStarField(count, minRadius, maxRadius, size, spread) {
  const group = new THREE.Group();
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const color = new THREE.Color();

  for (let i = 0; i < count; i++) {
    const u = Math.random() * 2 - 1;
    const theta = Math.random() * Math.PI * 2;
    const radius = minRadius + Math.random() * (maxRadius - minRadius);
    const s = Math.sqrt(1 - u * u);

    positions[i * 3] = Math.cos(theta) * s * radius;
    positions[i * 3 + 1] = u * radius;
    positions[i * 3 + 2] = Math.sin(theta) * s * radius;

    const warm = Math.random();
    if (warm > 0.78) color.setRGB(1.0, 0.86, 0.7);
    else if (warm > 0.45) color.setRGB(0.76, 0.9, 1.0);
    else color.setRGB(1, 1, 1);

    const brightness = 0.32 + Math.random() * spread;
    colors[i * 3] = color.r * brightness;
    colors[i * 3 + 1] = color.g * brightness;
    colors[i * 3 + 2] = color.b * brightness;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  const material = new THREE.PointsMaterial({
    size,
    map: starTexture,
    transparent: true,
    depthWrite: false,
    vertexColors: true,
    blending: THREE.AdditiveBlending,
    sizeAttenuation: true,
    opacity: 0.95,
  });

  group.add(new THREE.Points(geometry, material));
  return group;
}

const starsFar = makeStarField(2600, 34, 90, 0.16, 0.72);
const starsNear = makeStarField(180, 22, 52, 0.42, 0.9);
scene.add(starsFar, starsNear);

const glowCyan = makeGlowTexture('rgba(190,244,255,0.95)', 'rgba(71,151,207,0)');
const glowGold = makeGlowTexture('rgba(255,231,190,0.95)', 'rgba(255,170,80,0)');

function addOrbit(radius, tiltX, tiltY, opacity) {
  const points = [];
  for (let i = 0; i <= 128; i++) {
    const angle = (i / 128) * Math.PI * 2;
    points.push(new THREE.Vector3(Math.cos(angle) * radius, 0, Math.sin(angle) * radius));
  }
  const geometry = new THREE.BufferGeometry().setFromPoints(points);
  const line = new THREE.LineLoop(
    geometry,
    new THREE.LineBasicMaterial({
      color: 0x69b8dc,
      transparent: true,
      opacity,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
  );
  const group = new THREE.Group();
  group.rotation.x = tiltX;
  group.rotation.y = tiltY;
  group.add(line);
  halo.add(group);
  return group;
}

const orbitA = addOrbit(1.46, 74 * DEG, 0, 0.17);
const orbitB = addOrbit(1.66, 102 * DEG, 32 * DEG, 0.09);

const satellite = new THREE.Sprite(
  new THREE.SpriteMaterial({
    map: glowCyan,
    color: 0xbfefff,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  }),
);
satellite.scale.setScalar(0.055);
orbitA.add(satellite);

/* ------------------------------------------------------------
   cities
   ------------------------------------------------------------ */

const cityGroup = new THREE.Group();
spin.add(cityGroup);

const markersLayer = $('markers');
const cityObjects = [];
const tempWorld = new THREE.Vector3();
const tempGlobePos = new THREE.Vector3();
const tempNormal = new THREE.Vector3();
const tempToCam = new THREE.Vector3();
const tempProject = new THREE.Vector3();

function latLonToVector3(lat, lon, radius) {
  const phi = (90 - lat) * DEG;
  const theta = (lon + 180) * DEG;
  return new THREE.Vector3(
    -radius * Math.sin(phi) * Math.cos(theta),
    radius * Math.cos(phi),
    radius * Math.sin(phi) * Math.sin(theta),
  );
}

function formatCoord(lat, lon) {
  const latText = `${Math.abs(lat).toFixed(2)}°${lat >= 0 ? 'N' : 'S'}`;
  const lonText = `${Math.abs(lon).toFixed(2)}°${lon >= 0 ? 'E' : 'W'}`;
  return `${latText} · ${lonText}`;
}

for (const data of CITIES) {
  const anchorDir = latLonToVector3(data.lat, data.lon, 1).normalize();
  const anchor = new THREE.Object3D();
  anchor.position.copy(anchorDir).multiplyScalar(1.008);
  cityGroup.add(anchor);

  const sprite = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: glowGold,
      color: 0xffd39d,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      opacity: 0.9,
    }),
  );
  sprite.scale.setScalar(0.055);
  anchor.add(sprite);

  const button = document.createElement('button');
  button.className = 'marker';
  button.type = 'button';
  button.setAttribute('aria-label', `${data.name}，查看城市信息`);
  button.style.visibility = 'hidden';
  button.innerHTML = `
    <span class="marker-dot"></span>
    <span class="marker-label"><b>${data.name}</b><small>${data.en}</small></span>
  `;
  button.addEventListener('click', (event) => {
    event.stopPropagation();
    selectCity(city);
  });
  markersLayer.appendChild(button);

  const city = {
    ...data,
    anchor,
    anchorDir,
    sprite,
    el: button,
    screen: { x: 0, y: 0, facing: 0, visible: false },
    cache: { visible: false, opacity: 0, x: NaN, y: NaN, glow: null, lift: null },
  };
  cityObjects.push(city);
}

/* initial orientation: China facing the camera, north up */
globe.updateMatrixWorld(true);
globe.quaternion.copy(cityQuaternion(cityObjects[0]));
globe.updateMatrixWorld(true);

/* ------------------------------------------------------------
   city satellite imagery (on-demand, local globe fallback)
   ------------------------------------------------------------ */

const cityImagery = {
  enabled: cityImageryAllowed,
  cache: new Map(),
  activeCity: null,
  activeTexture: null,
  pendingCity: null,
  pendingTexture: null,
  pendingRect: null,
  loadingCity: null,
  controller: null,
  token: 0,
  mix: 0,
  targetMix: 0,
  state: 'idle',
  labelState: '',
  labelText: '',
  requests: 0,
  loaded: 0,
  failed: 0,
  lastError: '',
};

function cityPatch(city) {
  const halfLat = CITY_IMAGERY_HALF_LAT;
  const halfLon = halfLat / Math.max(Math.cos(city.lat * DEG), 0.2);
  const lonMin = city.lon - halfLon;
  const lonMax = city.lon + halfLon;
  const latMin = city.lat - halfLat;
  const latMax = city.lat + halfLat;
  const bbox = `${lonMin.toFixed(5)},${latMin.toFixed(5)},${lonMax.toFixed(5)},${latMax.toFixed(5)}`;
  const url = `${CITY_IMAGERY_SERVICE}?bbox=${bbox}&bboxSR=4326&imageSR=4326`
    + `&size=${CITY_IMAGERY_SIZE},${CITY_IMAGERY_SIZE}&format=jpg&f=image&quality=85`;
  return {
    url,
    bbox,
    rect: new THREE.Vector4(lonMin, latMin, 1 / (lonMax - lonMin), 1 / (latMax - latMin)),
  };
}

function setCityImageryLabel(stateName, text) {
  cityImagery.state = stateName;
  if (cityImagery.labelState === stateName && cityImagery.labelText === text) return;
  cityImagery.labelState = stateName;
  cityImagery.labelText = text;
  const box = $('cityImagery');
  const label = $('cityImageryText');
  if (box) box.dataset.state = stateName;
  if (label) label.textContent = text;
}

function evictCityTextures(protect) {
  while (cityImagery.cache.size > CITY_IMAGERY_CACHE) {
    let removed = false;
    for (const [city, texture] of cityImagery.cache) {
      if (texture === cityImagery.activeTexture
        || texture === cityImagery.pendingTexture
        || texture === protect) continue;
      cityImagery.cache.delete(city);
      texture.dispose();
      removed = true;
      break;
    }
    if (!removed) break;
  }
}

function cacheCityTexture(city, texture) {
  const previous = cityImagery.cache.get(city);
  if (previous && previous !== texture) {
    if (previous !== cityImagery.activeTexture && previous !== cityImagery.pendingTexture) {
      previous.dispose();
    }
  }
  cityImagery.cache.delete(city);
  cityImagery.cache.set(city, texture);
  evictCityTextures(texture);
}

function applyCityImagery(texture, city, rect) {
  earthUniforms.uCityMap.value = texture;
  earthUniforms.uCityRect.value.copy(rect);
  cityImagery.activeCity = city;
  cityImagery.activeTexture = texture;
  cityImagery.pendingCity = null;
  cityImagery.pendingTexture = null;
  cityImagery.pendingRect = null;
  cityImagery.targetMix = 1;
  setCityImageryLabel('ready', CITY_IMAGERY_ATTRIBUTION);
}

function queueCityImagery(texture, city, rect) {
  if (cityImagery.activeTexture === texture && cityImagery.activeCity === city) {
    cityImagery.targetMix = 1;
    setCityImageryLabel('ready', CITY_IMAGERY_ATTRIBUTION);
    return;
  }
  if (cityImagery.mix <= 0.05) {
    applyCityImagery(texture, city, rect);
    return;
  }
  // Fade the previous patch out before swapping textures so the change of
  // city never flashes mismatched imagery.
  cityImagery.pendingCity = city;
  cityImagery.pendingTexture = texture;
  cityImagery.pendingRect = rect;
  cityImagery.targetMix = 0;
  setCityImageryLabel('loading', '正在切换城市高清影像…');
}

async function requestCityImagery(city, patch, token, controller) {
  let timer = 0;
  let objectUrl = '';
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error('timeout'));
    }, CITY_IMAGERY_TIMEOUT);
  });
  try {
    const response = await Promise.race([
      fetch(patch.url, {
        mode: 'cors',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        signal: controller.signal,
      }),
      timeout,
    ]);
    if (!response.ok) throw new Error(`http ${response.status}`);
    const blob = await response.blob();
    if (!blob.size) throw new Error('empty image');
    objectUrl = URL.createObjectURL(blob);
    const image = new Image();
    image.decoding = 'async';
    image.src = objectUrl;
    await Promise.race([
      new Promise((resolve, reject) => {
        image.onload = resolve;
        image.onerror = () => reject(new Error('decode failed'));
      }),
      timeout,
    ]);
    if (token !== cityImagery.token || state.selected !== city) return;

    const texture = new THREE.Texture(image);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.wrapS = THREE.ClampToEdgeWrapping;
    texture.wrapT = THREE.ClampToEdgeWrapping;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.generateMipmaps = true;
    texture.anisotropy = Math.min(8, maxAnisotropy);
    texture.needsUpdate = true;

    cityImagery.controller = null;
    cityImagery.loadingCity = null;
    cityImagery.loaded++;
    cacheCityTexture(city, texture);
    queueCityImagery(texture, city, patch.rect);
  } catch (error) {
    if (token !== cityImagery.token || state.selected !== city) return;
    cityImagery.controller = null;
    cityImagery.loadingCity = null;
    cityImagery.failed++;
    cityImagery.lastError = error?.name === 'AbortError' ? 'timeout' : String(error?.message || error);
    cityImagery.targetMix = 0;
    cityImagery.pendingCity = null;
    cityImagery.pendingTexture = null;
    state.deepZoom = false;
    state.targetDistance = clamp(state.targetDistance, minDistance(), maxDistance());
    setCityImageryLabel('error', '城市影像暂不可用 · 已回退本地全球底图');
  } finally {
    clearTimeout(timer);
    if (objectUrl) URL.revokeObjectURL(objectUrl);
  }
}

function showCityImagery(city) {
  const patch = cityPatch(city);
  cityImagery.token++;
  cityImagery.controller?.abort();
  cityImagery.controller = null;
  cityImagery.loadingCity = null;
  cityImagery.pendingCity = null;
  cityImagery.pendingTexture = null;
  cityImagery.pendingRect = null;
  cityImagery.targetMix = 0;
  state.deepZoom = false;
  cityImagery.lastError = '';

  if (!cityImagery.enabled) {
    state.deepZoom = false;
    const why = navigator.connection?.saveData ? '数据节省模式已开启' : '已关闭在线影像';
    setCityImageryLabel('error', `${why} · 使用本地全球底图`);
    return;
  }
  if (navigator.onLine === false) {
    state.deepZoom = false;
    setCityImageryLabel('error', '当前离线 · 使用本地全球底图');
    return;
  }
  state.deepZoom = true;

  const cached = cityImagery.cache.get(city);
  if (cached) {
    cityImagery.cache.delete(city);
    cityImagery.cache.set(city, cached);
    queueCityImagery(cached, city, patch.rect);
    return;
  }

  setCityImageryLabel('loading', '正在加载城市高清影像…');
  const token = cityImagery.token;
  const controller = new AbortController();
  cityImagery.controller = controller;
  cityImagery.loadingCity = city;
  cityImagery.requests++;
  requestCityImagery(city, patch, token, controller);
}

function hideCityImagery() {
  cityImagery.token++;
  cityImagery.controller?.abort();
  cityImagery.controller = null;
  cityImagery.loadingCity = null;
  cityImagery.activeCity = null;
  cityImagery.pendingCity = null;
  cityImagery.pendingTexture = null;
  cityImagery.pendingRect = null;
  cityImagery.targetMix = 0;
  setCityImageryLabel('idle', '全球底图');
}

function updateCityImagery(dt) {
  if (cityImagery.pendingTexture && cityImagery.pendingCity && cityImagery.mix < 0.05) {
    applyCityImagery(cityImagery.pendingTexture, cityImagery.pendingCity, cityImagery.pendingRect);
  }
  const target = cityImagery.targetMix;
  if (Math.abs(cityImagery.mix - target) > 0.0005) {
    cityImagery.mix = damp(cityImagery.mix, target, target > cityImagery.mix ? 4.5 : 7.5, dt);
  } else {
    cityImagery.mix = target;
  }
  // Once a hidden/failed patch has fully faded, drop the GPU texture reference
  // so it becomes eligible for the LRU eviction.
  if (target === 0 && cityImagery.mix <= 0.0005 && !cityImagery.pendingTexture) {
    cityImagery.mix = 0;
    if (cityImagery.activeTexture) {
      earthUniforms.uCityMap.value = cityFallbackTexture;
      cityImagery.activeCity = null;
      cityImagery.activeTexture = null;
    }
  }
  earthUniforms.uCityMix.value = cityImagery.mix;
}

/* ------------------------------------------------------------
   post processing
   ------------------------------------------------------------ */

const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));

const bloom = new UnrealBloomPass(
  new THREE.Vector2(window.innerWidth, window.innerHeight),
  0.62,
  0.72,
  0.62,
);
composer.addPass(bloom);
composer.addPass(new OutputPass());

/* ------------------------------------------------------------
   camera / sizing
   ------------------------------------------------------------ */

function computeBaseDistance() {
  const halfV = Math.tan((camera.fov * DEG) / 2);
  const halfH = halfV * camera.aspect;
  return Math.max(4.7, 1.1 / halfH);
}

function focusDistance() {
  // Cities are framed close enough for their high-resolution patch to read
  // clearly, leaving a little room for the info card / phone panel.
  return window.innerWidth < 900 ? 1.16 : 1.10;
}

function computeGlobeTarget() {
  const w = window.innerWidth;
  const portrait = w < 900;
  if (!state.started) {
    return {
      x: portrait ? 0 : Math.min(0.58, Math.max(0.32, (w - 980) / 820)),
      y: portrait ? 0.52 : 0.05,
    };
  }
  // World-space offsets shrink with altitude so close city views keep the
  // same on-screen framing instead of sliding out of the viewport.
  const zoom = clamp((camera.position.z - 1) / Math.max(state.baseDistance - 1, 0.5), 0.001, 1);
  if (portrait) {
    return { x: 0, y: (state.selected ? 0.82 : 0.42) * zoom };
  }
  return { x: (state.selected ? -0.34 : 0.02) * zoom, y: 0.02 * zoom };
}

function minDistance() {
  return state.selected && state.deepZoom ? ZOOM_FLOOR : ZOOM_ORBIT_FLOOR;
}

function maxDistance() {
  return Math.max(state.baseDistance * ZOOM_CEIL_FACTOR, 7.4);
}

/** Pixel ratio that respects both the device DPR and the WebGL pixel budget. */
function targetPixelRatio() {
  const w = Math.max(1, window.innerWidth);
  const h = Math.max(1, window.innerHeight);
  const budgetRatio = Math.sqrt(quality.maxPixels / (w * h));
  const base = Math.min(window.devicePixelRatio || 1, quality.maxDpr, budgetRatio);
  return Math.max(0.5, base * quality.scale);
}

function applyRenderSize() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  const ratio = targetPixelRatio();
  quality.pixelRatio = ratio;
  renderer.setPixelRatio(ratio);
  renderer.setSize(w, h);
  composer.setPixelRatio(ratio);
  composer.setSize(w, h);
}

function updateLayout() {
  const w = window.innerWidth;
  const h = window.innerHeight;

  camera.aspect = w / h;
  camera.updateProjectionMatrix();

  state.baseDistance = computeBaseDistance();
  state.globeTarget = computeGlobeTarget();
  applyRenderSize();

  if (!state.started) {
    globe.position.set(state.globeTarget.x, state.globeTarget.y, 0);
    halo.position.copy(globe.position);
    state.targetDistance = state.baseDistance;
  }
  state.targetDistance = clamp(state.targetDistance, minDistance(), maxDistance());

  if (!state.started) camera.position.z = state.baseDistance * 1.32;
}

updateLayout();

/* ------------------------------------------------------------
   focus / selection
   ------------------------------------------------------------ */

const cityPanel = $('cityPanel');

function cityQuaternion(city) {
  globe.updateMatrixWorld(true);
  city.anchor.getWorldPosition(tempWorld);
  const zAxis = globe.worldToLocal(tempWorld.clone()).normalize();

  // Keep the earth's north axis pointing up while bringing the city forward.
  const yAxis = TILT_AXIS.clone().addScaledVector(zAxis, -TILT_AXIS.dot(zAxis));
  if (yAxis.lengthSq() < 1e-6) yAxis.set(0, 0, 1);
  yAxis.normalize();
  const xAxis = new THREE.Vector3().crossVectors(yAxis, zAxis).normalize();
  const basis = new THREE.Matrix4().makeBasis(xAxis, yAxis, zAxis).transpose();
  return new THREE.Quaternion().setFromRotationMatrix(basis);
}

function localHour(city) {
  try {
    const text = new Intl.DateTimeFormat('en-GB', {
      timeZone: city.tz,
      hour: '2-digit',
      hour12: false,
    }).format(new Date());
    return Number(text.replace(/[^0-9]/g, ''));
  } catch {
    return new Date().getHours();
  }
}

function updateCityMeta(city) {
  let time = '--:--';
  try {
    time = new Intl.DateTimeFormat('zh-CN', {
      timeZone: city.tz,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date()).replace('：', ':');
  } catch {
    time = new Date().toTimeString().slice(0, 5);
  }
  $('cityTime').textContent = time;
  const hour = localHour(city);
  $('cityDay').textContent = hour >= 6 && hour < 18 ? '日间' : '夜间';
}

function selectCity(city) {
  if (!city) return;
  if (state.selected === city) return;

  if (state.selected) state.selected.el.classList.remove('is-active');

  state.selected = city;
  city.el.classList.add('is-active');
  state.autoSpin = false;
  state.handPaused = false;
  hand.hoverCity = null;

  $('cityCode').textContent = city.code;
  $('cityCoord').textContent = formatCoord(city.lat, city.lon);
  $('cityName').textContent = city.name;
  $('cityEn').textContent = city.en;
  $('cityDesc').textContent = city.desc;
  $('cityZone').textContent = city.zone;
  updateCityMeta(city);
  cityPanel.classList.remove('is-hidden');
  showCityImagery(city);

  const to = cityQuaternion(city);
  state.focusTween = {
    from: globe.quaternion.clone(),
    to,
    t: 0,
    duration: 1.1,
  };
  // Only dive to the close-up framing when the city patch can actually load;
  // offline / disabled / failed imagery stays at the sharp 8K globe floor.
  state.targetDistance = state.deepZoom
    ? focusDistance()
    : Math.max(focusDistance(), ZOOM_ORBIT_FLOOR);
  clockAccum = 0;
}

function clearCity() {
  if (!state.selected) return;
  state.selected.el.classList.remove('is-active');
  state.selected = null;
  cityPanel.classList.add('is-hidden');
  state.focusTween = null;
  state.autoSpin = true;
  state.targetDistance = state.baseDistance;
  state.deepZoom = false;
  hideCityImagery();
}

function rotateGlobe(dx, dy) {
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return;
  if (Math.abs(dx) + Math.abs(dy) < 0.00001) return;

  if (state.selected) {
    // Dragging out of a city hands control back to the viewer. Keep the
    // current zoom, but never below the sharp globe floor (deep zoom is tied
    // to the city imagery patch that is fading out).
    const keep = state.targetDistance;
    clearCity();
    state.targetDistance = clamp(keep, minDistance(), maxDistance());
    state.autoSpin = false;
  }
  state.focusTween = null;

  // When zoomed close to the surface, slow the rotation so dragging stays
  // controllable instead of flinging the map across the screen.
  const zoomSlow = clamp((camera.position.z - 1) / Math.max(state.baseDistance - 1, 0.5), 0.14, 1);
  const ax = dx * zoomSlow;
  const ay = dy * zoomSlow;

  const qy = new THREE.Quaternion().setFromAxisAngle(UP, ax);
  const qx = new THREE.Quaternion().setFromAxisAngle(RIGHT, ay);
  globe.quaternion.premultiply(qy).premultiply(qx).normalize();

  // keep the planet from flipping completely upside down
  const euler = new THREE.Euler().setFromQuaternion(globe.quaternion, 'YXZ');
  if (euler.x > 1.22 || euler.x < -1.22) {
    euler.x = clamp(euler.x, -1.22, 1.22);
    globe.quaternion.setFromEuler(euler);
  }
}

/* ------------------------------------------------------------
   hands
   ------------------------------------------------------------ */

const tracker = new HandTracker({
  delegate: urlParams.get('mp') === 'cpu' ? 'CPU' : 'GPU',
  cadenceMs: Number(urlParams.get('cadence')) || undefined,
  searchCadenceMs: Number(urlParams.get('search')) || undefined,
  cameraWidth: Number(urlParams.get('camw')) || undefined,
  cameraHeight: Number(urlParams.get('camh')) || undefined,
  onFrame: handleHandFrame,
  onStatus: (text, kind) => {
    if (kind === 'error') {
      setStatus('摄像头不可用', 'error');
      return;
    }
    const map = { loading: 'warn', warn: 'warn', live: 'live' };
    setStatus(text, map[kind] || 'ready');
    setCamBadge(text);
    if (kind === 'loading') {
      $('cameraPanel').classList.remove('is-hidden');
      $('camReopen').classList.add('is-hidden');
    }
  },
  onError: () => {
    state.handsOn = false;
    document.body.classList.remove('camera-on');
    document.body.classList.add('mouse-mode');
    $('cameraPanel').classList.add('is-hidden');
    setStatus('摄像头不可用', 'error');
  },
});

function mapHandPoint(point) {
  const m = 0.045;
  return {
    x: clamp((point.x * (1 + m * 2) - m) * window.innerWidth, 0, window.innerWidth),
    y: clamp((point.y * (1 + m * 2) - m) * window.innerHeight, 0, window.innerHeight),
  };
}

function pickCityAt(x, y) {
  let best = null;
  let bestDistance = window.innerWidth < 900 ? 42 : 52;
  for (const city of cityObjects) {
    if (!city.screen.visible) continue;
    const distance = Math.hypot(city.screen.x - x, city.screen.y - y);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = city;
    }
  }
  return best;
}

function updateHoverCity(city) {
  if (hand.hoverCity === city) return;
  if (hand.hoverCity) hand.hoverCity.el.classList.remove('is-hover');
  hand.hoverCity = city;
  if (city) city.el.classList.add('is-hover');
}

function handleHandFrame(frame) {
  if (!state.started) return;

  hand.lastFrameAt = performance.now();
  hand.active = frame.count > 0;

  if (!frame.count) {
    if (hand.pinching) endPinch();
    hand.lastPalm = null;
    hand.smoothPalm = null;
    hand.zoomStart = null;
    hand.cursorVisible = false;
    updateHoverCity(null);
    state.handPaused = false;
    setGestureChip(null);
    setCamBadge('寻找手掌');
    return;
  }

  setGestureChip(frame.gesture);
  setCamBadge(frame.count > 1 ? `双手追踪 · ${frame.count}` : '手掌已锁定');

  if (frame.gesture === 'fist') {
    state.handPaused = true;
    hand.lastPalm = null;
  } else {
    state.handPaused = false;
  }

  /* two-hand pinch-to-zoom */
  if (frame.gesture === 'zoom' && frame.twoHandDistance) {
    if (!hand.zoomStart) {
      hand.zoomStart = {
        distance: frame.twoHandDistance,
        target: state.targetDistance,
      };
    } else {
      const ratio = hand.zoomStart.distance / Math.max(frame.twoHandDistance, 0.04);
      const height = Math.max(hand.zoomStart.target - 1, MIN_ZOOM_HEIGHT);
      const wanted = 1 + height * Math.pow(ratio, 1.25);
      state.targetDistance = clamp(wanted, minDistance(), maxDistance());
    }
    hand.lastPalm = null;
  } else {
    hand.zoomStart = null;
  }

  /* open palm rotates */
  if (frame.gesture === 'palm' && frame.primary && frame.count === 1) {
    const raw = frame.primary.screenPalm;
    if (!hand.smoothPalm) hand.smoothPalm = { ...raw };
    else {
      hand.smoothPalm.x = damp(hand.smoothPalm.x, raw.x, 16, 1 / 30);
      hand.smoothPalm.y = damp(hand.smoothPalm.y, raw.y, 16, 1 / 30);
    }

    if (hand.lastPalm) {
      const dx = hand.smoothPalm.x - hand.lastPalm.x;
      const dy = hand.smoothPalm.y - hand.lastPalm.y;
      if (Math.abs(dx) + Math.abs(dy) > 0.0012) {
        rotateGlobe(dx * 3.4, dy * 2.9);
      }
    }
    hand.lastPalm = { ...hand.smoothPalm };
    hand.cursorVisible = false;
    if (hand.pinching) endPinch();
    updateHoverCity(null);
  } else if (frame.gesture !== 'pinch' || frame.count > 1) {
    hand.lastPalm = null;
    hand.smoothPalm = null;
  }

  /* pinch selects + drags */
  if (frame.gesture === 'pinch' && frame.primary && frame.count === 1) {
    const p = frame.primary.screenPinch;
    const mapped = mapHandPoint(p);
    hand.target.x = mapped.x;
    hand.target.y = mapped.y;
    hand.cursorVisible = true;

    if (!hand.pinching) {
      hand.pinching = true;
      hand.pinchTravel = 0;
      hand.pinchLast = { ...p };
      hand.pinchDragged = false;
      $('handCursor').classList.add('is-pinching');
    } else {
      const dx = p.x - hand.pinchLast.x;
      const dy = p.y - hand.pinchLast.y;
      hand.pinchTravel += Math.hypot(dx * window.innerWidth, dy * window.innerHeight);
      if (hand.pinchTravel > 32) {
        hand.pinchDragged = true;
        rotateGlobe(dx * 4.2, dy * 3.4);
      }
      hand.pinchLast = { ...p };
    }
    hand.lastPalm = null;
    hand.smoothPalm = null;
  } else if (hand.pinching) {
    endPinch();
  }

  if (frame.gesture !== 'pinch') {
    hand.cursorVisible = false;
  }

  if (state.selected && frame.gesture === 'zoom') {
    // keep the selected city framed while zooming
    state.targetDistance = clamp(state.targetDistance, minDistance(), maxDistance());
  }
}

function endPinch() {
  if (!hand.pinching) return;
  hand.pinching = false;
  $('handCursor').classList.remove('is-pinching');

  if (!hand.pinchDragged) {
    const city = pickCityAt(hand.target.x, hand.target.y);
    if (city) selectCity(city);
  }
  hand.pinchDragged = false;
  hand.cursorVisible = false;
  updateHoverCity(null);
}

async function startHands() {
  if (state.handsOn || state.handsStarting) return;
  state.handsStarting = true;

  document.body.classList.remove('mouse-mode');
  $('cameraPanel').classList.remove('is-hidden');
  $('camReopen').classList.add('is-hidden');
  setStatus('正在连接摄像头', 'warn');

  try {
    await tracker.start($('cam'), $('camCanvas'));
    state.handsOn = true;
    document.body.classList.add('camera-on');
    setStatus('手势在线', 'live');
    toast('举起手掌，让地球跟着你转动');
  } catch (error) {
    state.handsOn = false;
    document.body.classList.remove('camera-on');
    document.body.classList.add('mouse-mode');
    $('cameraPanel').classList.add('is-hidden');
    setStatus('摄像头不可用', 'error');
    toast(error?.message || '摄像头不可用，已回退到鼠标模式', 4200);
  } finally {
    state.handsStarting = false;
    document.body.classList.add('started');
    state.started = true;
  }
}

/* ------------------------------------------------------------
   intro / ui events
   ------------------------------------------------------------ */

function hideIntro() {
  if (state.introHidden) return;
  state.introHidden = true;
  $('intro').classList.add('is-hidden');
  document.body.classList.add('started');
  state.started = true;
}

$('enableBtn').addEventListener('click', () => {
  hideIntro();
  startHands();
});

$('mouseBtn').addEventListener('click', () => {
  hideIntro();
  document.body.classList.add('mouse-mode');
  setStatus('鼠标模式', 'ready');
  toast('已切换到鼠标浏览');
});

$('cityClose').addEventListener('click', clearCity);
$('cityReturn').addEventListener('click', clearCity);

$('camCollapse').addEventListener('click', () => {
  $('cameraPanel').classList.add('is-hidden');
  $('camReopen').classList.remove('is-hidden');
});

$('camReopen').addEventListener('click', () => {
  $('cameraPanel').classList.remove('is-hidden');
  $('camReopen').classList.add('is-hidden');
});

const guide = $('guide');
function openGuide() {
  guide.classList.remove('is-hidden');
  state.guideOpen = true;
}
function closeGuide() {
  guide.classList.add('is-hidden');
  state.guideOpen = false;
}

$('guideBtn').addEventListener('click', openGuide);
$('guideClose').addEventListener('click', closeGuide);
guide.addEventListener('click', (event) => {
  if (event.target === guide) closeGuide();
});

$('guideCamBtn').addEventListener('click', () => {
  closeGuide();
  hideIntro();
  if (state.handsOn) {
    toast('手势控制已开启');
    return;
  }
  startHands();
});

window.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  if (state.guideOpen) {
    closeGuide();
    return;
  }
  if (state.selected) {
    clearCity();
    return;
  }
  if (state.handsOn) {
    toast('摄像头画面只在本地处理');
  }
});

/* ------------------------------------------------------------
   pointer fallback
   ------------------------------------------------------------ */

const pointers = new Map();

canvas.addEventListener('pointerdown', (event) => {
  if (event.pointerType === 'mouse' && event.button !== 0) return;
  canvas.setPointerCapture?.(event.pointerId);
  pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });

  if (pointers.size === 1) {
    state.pointerDrag = { x: event.clientX, y: event.clientY, moved: 0 };
  } else if (pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    state.multiTouch = {
      distance: Math.hypot(a.x - b.x, a.y - b.y),
      target: state.targetDistance,
    };
    state.pointerDrag = null;
  }
});

canvas.addEventListener('pointermove', (event) => {
  if (!pointers.has(event.pointerId)) return;
  pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });

  if (pointers.size === 2 && state.multiTouch) {
    const [a, b] = [...pointers.values()];
    const distance = Math.max(Math.hypot(a.x - b.x, a.y - b.y), 20);
    const ratio = state.multiTouch.distance / distance;
    const height = Math.max(state.multiTouch.target - 1, MIN_ZOOM_HEIGHT);
    state.targetDistance = clamp(1 + height * ratio, minDistance(), maxDistance());
    return;
  }

  if (state.pointerDrag && pointers.size === 1) {
    const dx = event.clientX - state.pointerDrag.x;
    const dy = event.clientY - state.pointerDrag.y;
    state.pointerDrag.x = event.clientX;
    state.pointerDrag.y = event.clientY;
    state.pointerDrag.moved += Math.abs(dx) + Math.abs(dy);
    rotateGlobe(dx * 0.0048, dy * 0.004);
    canvas.style.cursor = 'grabbing';
  }
});

function releasePointer(event) {
  pointers.delete(event.pointerId);
  if (pointers.size === 0) {
    state.pointerDrag = null;
    state.multiTouch = null;
    canvas.style.cursor = '';
  } else if (pointers.size === 1) {
    state.multiTouch = null;
    const [point] = [...pointers.values()];
    state.pointerDrag = { x: point.x, y: point.y, moved: 0 };
  }
}

canvas.addEventListener('pointerup', releasePointer);
canvas.addEventListener('pointercancel', releasePointer);
canvas.addEventListener('pointerleave', (event) => {
  if (event.pointerType === 'mouse' && event.buttons === 0 && pointers.size === 0) {
    canvas.style.cursor = '';
  }
});

// Listen on the window so the wheel still zooms when the pointer happens to be
// over a city marker (which sits in a separate layer above the canvas).
window.addEventListener('wheel', (event) => {
  if (state.guideOpen) return;
  event.preventDefault();
  // Zoom relative to the altitude above the surface, so each wheel notch feels
  // the same near the ground as it does from orbit.
  const factor = Math.exp(clamp(event.deltaY, -160, 160) * 0.0012);
  const height = Math.max(state.targetDistance - 1, MIN_ZOOM_HEIGHT);
  state.targetDistance = clamp(1 + height * factor, minDistance(), maxDistance());
}, { passive: false });

canvas.addEventListener('dblclick', () => {
  if (state.selected) clearCity();
  else state.targetDistance = state.baseDistance;
});

/* ------------------------------------------------------------
   per-frame updates
   ------------------------------------------------------------ */

const clock = new THREE.Clock();

function hideMarker(city) {
  if (!city.cache.visible) return;
  city.cache.visible = false;
  city.cache.opacity = 0;
  city.cache.x = NaN;
  city.cache.y = NaN;
  city.el.style.visibility = 'hidden';
  city.el.style.opacity = '0';
  if (hand.hoverCity === city) updateHoverCity(null);
}

function updateMarkers() {
  const width = window.innerWidth;
  const height = window.innerHeight;
  globe.getWorldPosition(tempGlobePos);
  // City glows shrink as the camera approaches and fade out near the surface
  // so close-ups stay clear. Anchors also settle onto the surface to avoid
  // parallax between a marker and the city imagery beneath it.
  const altitude = clamp((camera.position.z - 1) / Math.max(state.baseDistance - 1, 0.5), 0, 1);
  const glowScale = 0.055 * altitude * THREE.MathUtils.smoothstep(altitude, 0.03, 0.26);
  const lift = 1 + 0.008 * THREE.MathUtils.smoothstep(altitude, 0.02, 0.35);

  for (const city of cityObjects) {
    const cache = city.cache;
    if (!Number.isFinite(cache.glow) || Math.abs(cache.glow - glowScale) > 0.00002) {
      cache.glow = glowScale;
      city.sprite.scale.setScalar(glowScale);
      city.sprite.visible = glowScale > 0.00002;
    }
    if (!Number.isFinite(cache.lift) || Math.abs(cache.lift - lift) > 0.00002) {
      cache.lift = lift;
      city.anchor.position.copy(city.anchorDir).multiplyScalar(lift);
    }
    city.anchor.getWorldPosition(tempWorld);
    tempNormal.copy(tempWorld).sub(tempGlobePos).normalize();
    tempToCam.copy(camera.position).sub(tempWorld).normalize();
    const facing = tempNormal.dot(tempToCam);

    if (facing <= 0.055) {
      city.screen.visible = false;
      hideMarker(city);
      continue;
    }

    tempProject.copy(tempWorld).project(camera);
    if (tempProject.z > 1 || tempProject.z < -1) {
      city.screen.visible = false;
      hideMarker(city);
      continue;
    }

    const x = (tempProject.x * 0.5 + 0.5) * width;
    const y = (-tempProject.y * 0.5 + 0.5) * height;
    const opacity = Math.round(THREE.MathUtils.smoothstep(facing, 0.055, 0.34) * 0.96 * 100) / 100;
    const rx = Math.round(x * 2) / 2;
    const ry = Math.round(y * 2) / 2;

    city.screen.x = x;
    city.screen.y = y;
    city.screen.facing = facing;
    city.screen.visible = true;

    if (!cache.visible) {
      cache.visible = true;
      city.el.style.visibility = 'visible';
    }
    if (cache.opacity !== opacity) {
      cache.opacity = opacity;
      city.el.style.opacity = String(opacity);
    }
    if (cache.x !== rx || cache.y !== ry) {
      cache.x = rx;
      cache.y = ry;
      city.el.style.transform = `translate3d(${rx}px, ${ry}px, 0) translate(-50%, -50%)`;
    }
  }
}

const handCursorEl = $('handCursor');
const cursorLabel = $('cursorLabel');
const cursorUi = { shown: false, hover: false, label: '', x: NaN, y: NaN };

function updateCursor(dt) {
  if (!hand.cursorVisible) {
    if (cursorUi.shown) {
      cursorUi.shown = false;
      handCursorEl.classList.add('is-hidden');
    }
    return;
  }

  hand.cursor.x = damp(hand.cursor.x, hand.target.x, 18, dt);
  hand.cursor.y = damp(hand.cursor.y, hand.target.y, 18, dt);

  // GPU-composited transform instead of left/top (which triggers layout).
  const cx = Math.round(hand.cursor.x * 2) / 2;
  const cy = Math.round(hand.cursor.y * 2) / 2;
  if (cx !== cursorUi.x || cy !== cursorUi.y) {
    cursorUi.x = cx;
    cursorUi.y = cy;
    handCursorEl.style.transform = `translate3d(${cx}px, ${cy}px, 0) translate(-50%, -50%)`;
  }
  if (!cursorUi.shown) {
    cursorUi.shown = true;
    handCursorEl.classList.remove('is-hidden');
  }

  const city = pickCityAt(hand.cursor.x, hand.cursor.y);
  updateHoverCity(city);
  const hover = Boolean(city);
  if (cursorUi.hover !== hover) {
    cursorUi.hover = hover;
    handCursorEl.classList.toggle('is-hover', hover);
  }
  const label = hand.pinching
    ? (city ? `松开 · ${city.name}` : '拖动 · 旋转')
    : (city ? `捏合 · ${city.name}` : '捏合 · 选择');
  if (cursorUi.label !== label) {
    cursorUi.label = label;
    cursorLabel.textContent = label;
  }
}

function updateOrbit(dt, time) {
  halo.position.copy(globe.position);
  orbitA.rotation.y += dt * 0.024;
  orbitB.rotation.y -= dt * 0.018;

  const angle = time * 0.16;
  satellite.position.set(Math.cos(angle) * 1.46, 0, Math.sin(angle) * 1.46);
  satellite.material.opacity = 0.65 + Math.sin(time * 3.1) * 0.25;

  starsFar.rotation.y += dt * 0.0018;
  starsNear.rotation.y -= dt * 0.0012;
}

function updateGlobe(dt, time) {
  const placement = computeGlobeTarget();
  globe.position.x = damp(globe.position.x, placement.x, 2.3, dt);
  globe.position.y = damp(globe.position.y, placement.y, 2.3, dt);

  const altitude = clamp((camera.position.z - 1) / Math.max(state.baseDistance - 1, 0.5), 0, 1);
  // Thin the cloud veil during close surface inspection so the city patch reads.
  cloudMaterial.uniforms.uOpacity.value = 0.3 * (0.35 + 0.65 * THREE.MathUtils.smoothstep(altitude, 0.015, 0.22));

  if (state.autoSpin && !state.selected && !state.handPaused) {
    // Ambient spin fades out as the camera drops toward the surface so a
    // close-up map stays still enough to inspect.
    const drift = THREE.MathUtils.smoothstep(altitude, 0.45, 0.95);
    if (drift > 0) spin.rotation.y += dt * 0.016 * drift;
  }
  clouds.rotation.y += dt * 0.007;

  if (state.focusTween) {
    state.focusTween.t += dt / state.focusTween.duration;
    const t = clamp(state.focusTween.t, 0, 1);
    const eased = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
    globe.quaternion.slerpQuaternions(state.focusTween.from, state.focusTween.to, eased);
    if (t >= 1) state.focusTween = null;
  }

  // gentle breathing of the atmosphere
  const breathe = 1 + Math.sin(time * 0.55) * 0.0035;
  atmosphere.scale.setScalar(breathe);
}

function updateCamera(dt) {
  camera.position.z = damp(camera.position.z, state.targetDistance, 3.6, dt);
  // Pull the near plane in with the camera so the surface is never clipped
  // during city-level close-ups.
  const near = clamp((camera.position.z - 1) * 0.25, 0.002, 0.1);
  if (Math.abs(camera.near - near) > 0.0005) {
    camera.near = near;
    camera.updateProjectionMatrix();
  }
  camera.lookAt(0, 0, 0);
}

function updateCityClock(dt) {
  if (!state.selected) return;
  clockAccum += dt;
  if (clockAccum < 0.5) return;
  clockAccum = 0;
  updateCityMeta(state.selected);
}

function noteFrame(rawDt, now) {
  if (!quality.adaptive || !bootFinished || document.hidden) return;
  if (rawDt > 0.2) return; // ignore tab switches and debugger pauses

  quality.frames++;
  quality.elapsed += rawDt;
  if (quality.frames < 20 || quality.elapsed < 0.75) return;

  const avgMs = (quality.elapsed / quality.frames) * 1000;
  quality.frames = 0;
  quality.elapsed = 0;
  quality.lastAvgMs = +avgMs.toFixed(2);

  if (avgMs > 20.5) {
    quality.slow++;
    quality.fast = 0;
  } else if (avgMs < 12.5) {
    quality.fast++;
    quality.slow = 0;
  } else {
    quality.slow = 0;
    quality.fast = 0;
  }

  if (quality.slow >= 2 && quality.scale > quality.minScale + 1e-3) {
    // Sustained below ~49 fps: shed GPU pixels until we are back at speed.
    quality.scale = Math.max(quality.minScale, quality.scale * (avgMs > 30 ? 0.8 : 0.88));
    quality.slow = 0;
    quality.fast = 0;
    quality.cooldownUntil = now + 6000;
    quality.changes++;
    applyRenderSize();
  } else if (quality.fast >= 6 && quality.scale < 1 - 1e-3 && now > quality.cooldownUntil) {
    // Plenty of headroom for a while: gently recover resolution.
    quality.scale = Math.min(1, quality.scale * 1.07);
    quality.slow = 0;
    quality.fast = 0;
    quality.cooldownUntil = now + 4000;
    quality.changes++;
    applyRenderSize();
  }
}

function animate() {
  requestAnimationFrame(animate);
  const now = performance.now();
  const rawDt = clock.getDelta();
  noteFrame(rawDt, now);
  const dt = Math.min(rawDt, 0.05);
  const time = clock.elapsedTime;

  updateGlobe(dt, time);
  updateCamera(dt);
  updateCityImagery(dt);
  updateMarkers();
  updateCursor(dt);
  updateOrbit(dt, time);
  updateCityClock(dt);

  // if a pinch gesture has gone stale for a while, release it
  if (hand.pinching && performance.now() - hand.lastFrameAt > 700) {
    endPinch();
  }

  composer.render();
}

/* ------------------------------------------------------------
   resize / lifecycle
   ------------------------------------------------------------ */

let resizeTimer = 0;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    updateLayout();
    updateMarkers();
  }, 80);
});

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) clock.getDelta();
});

canvas.addEventListener('webglcontextlost', (event) => {
  event.preventDefault();
  toast('图形上下文已丢失，请刷新页面', 5000);
});

/* ------------------------------------------------------------
   debug hooks (add ?debug to the url)
   ------------------------------------------------------------ */

if (urlParams.has('debug')) {
  window.__terra = {
    state,
    hand,
    cities: cityObjects,
    globe,
    camera,
    earth,
    clouds,
    atmosphere,
    scene,
    renderer,
    composer,
    bloom,
    maps,
    tracker,
    quality,
    use8kDay,
    cityImagery,
    cityPatch,
    selectCity: (name) => selectCity(cityObjects.find((city) => city.name === name || city.en === name)),
    clearCity,
    rotate: rotateGlobe,
    gesture: handleHandFrame,
    pinching: () => hand.pinching,
    zoomBounds: () => ({ min: minDistance(), max: maxDistance() }),
    setScale: (s) => {
      quality.scale = clamp(Number(s) || 1, quality.minScale, 1);
      applyRenderSize();
    },
    modelBytes: MODEL_BYTES,
  };
}

/* ------------------------------------------------------------ */

setStatus('正在载入地球', 'warn');
bootProgress(0.04);
animate();
