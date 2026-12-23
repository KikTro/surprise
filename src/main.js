import { AudioBeatEngine } from "./audioEngine.js";
import { LoveBackgroundLayer } from "./loveBackground.js";
import { AsciiStageRenderer } from "./asciiRenderer.js";

const TIMELINE = {
  herEyesReveal: 0,
  asciiMorphStart: 4.28,
  loveBgStart: 22.51,
  zoomOutStart: 26.84,
  fullVideoReveal: 34.6,
  redShiftStart: 36,
  redShiftEnd: 52,
};

const LOVE_TEXT_CONFIG = {
  opacity: 1,
  color: "#991b1b",
  followRedShift: true,
  count: 38,
};

const VIDEO_CONFIG = {
  rotationDeg: 0,
  startZoom: 4.5,
  eyeAnchorX: 0.48,
  eyeAnchorY: 0.56,
  resolution: 0.8,
  brightness: 0.68,
  blackFloor: 0.015,
  whiteCeil: 0.56,
  gamma: 0.64,
  contrast: 1.08,
};

const ambientCanvas = document.getElementById("ambient-canvas");
const stageCanvas = document.getElementById("stage-canvas");
const entryScreen = document.getElementById("entry-screen");
const cornerControls = document.getElementById("corner-controls");
const muteBtn = document.getElementById("mute-btn");
const replayBtn = document.getElementById("replay-btn");
const audioEl = document.getElementById("audio-el");
const videoEl = document.getElementById("video-el");

const audioEngine = new AudioBeatEngine(audioEl);
const loveLayer = new LoveBackgroundLayer();
const renderer = new AsciiStageRenderer(ambientCanvas, stageCanvas, videoEl, VIDEO_CONFIG, loveLayer);

let hasStarted = false;
let experienceTime = 0;
let lastFrameMs = performance.now();
let cornerHideTimer = null;

function getRedMix(t) {
  if (t <= TIMELINE.redShiftStart) return 0;
  const span = TIMELINE.redShiftEnd - TIMELINE.redShiftStart;
  if (span <= 0.05) return 1;
  const u = Math.max(0, Math.min(1, (t - TIMELINE.redShiftStart) / span));
  return u * u * (3 - 2 * u);
}

async function ensureStarted() {
  if (hasStarted) return;
  hasStarted = true;
  entryScreen.classList.add("is-hidden");

  try {
    // Start Web Audio immediately inside the click gesture; warm up muted video in parallel
    const videoUnlock = videoEl
      .play()
      .then(() => {
        if (experienceTime < TIMELINE.zoomOutStart) {
          videoEl.pause();
          videoEl.currentTime = 0;
        }
      })
      .catch(() => {});

    await Promise.all([audioEngine.initAndPlay(), videoUnlock]);
  } catch (err) {
    console.error("Playback initialization failed:", err);
  }
}

async function replayExperience() {
  experienceTime = 0;
  audioEngine.resetEnvelope();
  renderer.resetChoreography();
  if (!hasStarted) {
    await ensureStarted();
    return;
  }
  audioEl.currentTime = 0;
  await audioEl.play().catch(() => {});
}

entryScreen.addEventListener("click", () => {
  ensureStarted();
});

// Barely-visible bottom-right controls shown only near bottom-right corner
function updateCornerHotzone(clientX, clientY) {
  if (!hasStarted) return;
  const nearRight = window.innerWidth - clientX <= 200;
  const nearBottom = window.innerHeight - clientY <= 140;

  if (nearRight && nearBottom) {
    cornerControls.classList.add("is-visible");
    if (cornerHideTimer) {
      clearTimeout(cornerHideTimer);
      cornerHideTimer = null;
    }
  } else if (cornerControls.classList.contains("is-visible") && !cornerHideTimer) {
    cornerHideTimer = setTimeout(() => {
      cornerControls.classList.remove("is-visible");
      cornerHideTimer = null;
    }, 1200);
  }
}

window.addEventListener("mousemove", (e) => {
  updateCornerHotzone(e.clientX, e.clientY);
});

window.addEventListener(
  "touchstart",
  (e) => {
    const touch = e.touches && e.touches[0];
    if (touch) {
      updateCornerHotzone(touch.clientX, touch.clientY);
    }
  },
  { passive: true }
);

document.addEventListener("mouseleave", () => {
  cornerControls.classList.remove("is-visible");
});

muteBtn.addEventListener("click", () => {
  const nextMuted = !audioEngine.isMuted;
  audioEngine.setMuted(nextMuted);
  muteBtn.textContent = nextMuted ? "unmute" : "mute";
});

replayBtn.addEventListener("click", () => {
  replayExperience();
});

window.addEventListener("resize", () => {
  renderer.resize();
});

videoEl.addEventListener("loadedmetadata", () => {
  renderer.setVideoRotation(VIDEO_CONFIG.rotationDeg);
});

if (document.fonts && document.fonts.ready) {
  document.fonts.ready.then(() => {
    renderer.rebuildForFonts();
  });
}

function tick(nowMs) {
  const dt = Math.min(0.05, Math.max(0.001, (nowMs - lastFrameMs) / 1000));
  lastFrameMs = nowMs;

  if (hasStarted) {
    if (!audioEl.ended && !audioEl.paused) {
      experienceTime = audioEl.currentTime;
    } else if (audioEl.ended) {
      experienceTime += dt;
    }
  }

  audioEngine.update(dt, experienceTime);
  const redMix = getRedMix(experienceTime);

  renderer.render(
    experienceTime,
    TIMELINE,
    LOVE_TEXT_CONFIG,
    audioEngine,
    hasStarted,
    redMix
  );

  requestAnimationFrame(tick);
}

requestAnimationFrame(tick);
