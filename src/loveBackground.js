const PHRASE_POOL = [
  { text: "love u", lang: "en" },
  { text: "i love you", lang: "en" },
  { text: "love you", lang: "en" },
  { text: "i love u", lang: "en" },
  { text: "तुमसे प्यार है", lang: "hi", indic: true },
  { text: "मैं तुमसे प्यार करता हूँ", lang: "hi", indic: true },
  { text: "তোমাকে ভালোবাসি", lang: "bn", indic: true },
  { text: "ভালোবাসি", lang: "bn", indic: true },
  { text: "تم سے پیار ہے", lang: "ur", rtl: true },
  { text: "je t'aime", lang: "fr" },
  { text: "te amo", lang: "es" },
  { text: "愛してる", lang: "ja" },
  { text: "사랑해", lang: "ko" },
  { text: "أحبك", lang: "ar", rtl: true },
  { text: "ti amo", lang: "it" },
  { text: "я тебя люблю", lang: "ru" },
  { text: "ich liebe dich", lang: "de" },
  { text: "eu te amo", lang: "pt" },
  { text: "σε αγαπώ", lang: "el" },
  { text: "我爱你", lang: "zh" },
  { text: "te quiero", lang: "es" },
  { text: "seni seviyorum", lang: "tr" },
];

const ASCII_RAMP = " .':;-=+*#%W&M@$";
const GLITCH_SYMBOLS = "@#%*=+-:.";
const MAX_SLOTS = 64;

const clamp = (v, min, max) => (v < min ? min : v > max ? max : v);
const smoothstep = (e0, e1, x) => {
  const t = clamp((x - e0) / Math.max(1e-6, e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};
const easeInOutSine = (t) => 0.5 * (1 - Math.cos(Math.PI * clamp(t, 0, 1)));

function fastHash(a, b, c) {
  let h = (a * 374761393 + b * 668265263 + c * 2147483647) | 0;
  h = ((h ^ (h >> 13)) * 1274126177) | 0;
  return ((h ^ (h >> 16)) >>> 0) / 4294967295;
}

export function hexToRgb(hex) {
  const clean = String(hex || "#ffffff").replace("#", "");
  if (clean.length === 3) {
    return [
      parseInt(clean[0] + clean[0], 16),
      parseInt(clean[1] + clean[1], 16),
      parseInt(clean[2] + clean[2], 16),
    ];
  }
  const num = parseInt(clean.slice(0, 6), 16);
  if (Number.isNaN(num)) return [255, 255, 255];
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

export class LoveBackgroundLayer {
  constructor() {
    this.sprites = new Map();
    this.slots = [];

    this.crispCanvas = document.createElement("canvas");
    this.crispCtx = this.crispCanvas.getContext("2d");

    this.gridCanvas = document.createElement("canvas");
    this.gridCtx = this.gridCanvas.getContext("2d", { willReadFrequently: true });

    this.width = window.innerWidth;
    this.height = window.innerHeight;
    this.cols = 1;
    this.rows = 1;

    this.cachedParticles = null;
    this.cachedParticleKey = "";

    this._buildSlots();
    this.rebuildSprites();
  }

  _buildSlots() {
    // Quasi-random R2 sequence distributes ANY chosen count (6..64) evenly across the screen
    const a1 = 0.7548776662466927;
    const a2 = 0.5698402909980532;
    this.slots = [];

    for (let idx = 0; idx < MAX_SLOTS; idx++) {
      const rx = ((idx + 1) * a1) % 1;
      const ry = ((idx + 1) * a2) % 1;
      let xNorm = 0.09 + rx * 0.82;
      let yNorm = 0.09 + ry * 0.82;

      // Gently nudge out of dead-center title box so "her eyes" remains legible early on
      if (Math.abs(xNorm - 0.5) < 0.16 && Math.abs(yNorm - 0.5) < 0.1) {
        yNorm += yNorm < 0.5 ? -0.11 : 0.11;
      }

      let phrase;
      if (idx % 3 === 0) {
        phrase = PHRASE_POOL[idx % 4];
      } else {
        phrase = PHRASE_POOL[4 + ((idx * 5) % (PHRASE_POOL.length - 4))];
      }

      const sizeScale = 0.82 + fastHash(idx, 53, 29) * 0.42;
      const factor = 0.68 + fastHash(idx, 67, 37) * 0.32;

      this.slots.push({
        id: idx,
        phrase,
        xNorm,
        yNorm,
        sizeScale,
        factor,
        driftSpeedX: 0.16 + fastHash(idx, 97, 5) * 0.2,
        driftSpeedY: 0.14 + fastHash(idx, 101, 9) * 0.18,
        driftPhase: fastHash(idx, 113, 17) * Math.PI * 2,
      });
    }
  }

  invalidateCache() {
    this.cachedParticles = null;
  }

  rebuildSprites() {
    this.sprites.clear();
    const basePx = 22;
    const measureCanvas = document.createElement("canvas");
    const mctx = measureCanvas.getContext("2d");

    for (const item of PHRASE_POOL) {
      if (this.sprites.has(item.text)) continue;
      const font = `400 ${basePx}px "JetBrains Mono", "IBM Plex Mono", "Noto Sans Devanagari", "Noto Sans Bengali", "Noto Sans Arabic", system-ui, sans-serif`;
      mctx.font = font;
      const metrics = mctx.measureText(item.text);
      const pad = 12;
      const w = Math.max(24, Math.ceil(metrics.width + pad * 2));
      const h = Math.ceil(basePx * 1.9 + pad);

      const c = document.createElement("canvas");
      c.width = w;
      c.height = h;
      const ctx = c.getContext("2d");
      ctx.font = font;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = "#ffffff";
      if (item.rtl) ctx.direction = "rtl";
      ctx.fillText(item.text, w / 2, h / 2);

      this.sprites.set(item.text, c);
    }

    this.cachedParticles = null;
  }

  resize(width, height, cols, rows) {
    this.width = width;
    this.height = height;
    this.cols = Math.max(1, cols);
    this.rows = Math.max(1, rows);

    this.crispCanvas.width = Math.max(1, Math.floor(width));
    this.crispCanvas.height = Math.max(1, Math.floor(height));

    this.gridCanvas.width = this.cols;
    this.gridCanvas.height = this.rows;

    this.cachedParticles = null;
  }

  getActiveColor(config, redMix) {
    const [baseR, baseG, baseB] = hexToRgb(config.color);
    const shift = config.followRedShift ? redMix : 0;
    return [
      Math.round(baseR + (220 - baseR) * shift),
      Math.round(baseG + (30 - baseG) * shift),
      Math.round(baseB + (38 - baseB) * shift),
    ];
  }

  _drawCrispFieldToBuffer(t, timeline, config, bassEnergy, beatPulse, redMix) {
    const cctx = this.crispCtx;
    const w = this.crispCanvas.width;
    const h = this.crispCanvas.height;
    cctx.clearRect(0, 0, w, h);

    const activeCount = clamp(Math.round(Number(config.count ?? 22)), 1, this.slots.length);
    const loveSpan = Math.max(0.8, timeline.zoomOutStart - timeline.loveBgStart);
    const appearWindow = loveSpan * 0.56;
    const fadeDur = Math.max(0.9, loveSpan * 0.36);
    const elapsed = Math.max(0, t - timeline.loveBgStart);
    const baseScale = clamp(Math.min(w, h) / 900, 0.65, 1.35);
    const baseOpacity = clamp(Number(config.opacity ?? 1), 0, 1);

    for (let i = 0; i < activeCount; i++) {
      const slot = this.slots[i];
      const sprite = this.sprites.get(slot.phrase.text);
      if (!sprite) continue;

      const order = activeCount > 1 ? i / (activeCount - 1) : 0;
      const delay = order * appearWindow;
      const localElapsed = elapsed - delay;
      if (localElapsed <= 0) continue;

      const fadeIn = easeInOutSine(localElapsed / fadeDur);
      const pulseLift = 0.88 + bassEnergy * 0.16 + beatPulse * 0.12;
      const alpha = clamp(baseOpacity * slot.factor * fadeIn * pulseLift, 0, 1);
      if (alpha < 0.01) continue;

      const dx = Math.sin(t * slot.driftSpeedX + slot.driftPhase) * 12;
      const dy = Math.cos(t * slot.driftSpeedY + slot.driftPhase * 0.8) * 8;
      const drawW = sprite.width * slot.sizeScale * baseScale;
      const drawH = sprite.height * slot.sizeScale * baseScale;

      cctx.globalAlpha = alpha;
      cctx.drawImage(
        sprite,
        slot.xNorm * w - drawW / 2 + dx,
        slot.yNorm * h - drawH / 2 + dy,
        drawW,
        drawH
      );
    }

    cctx.globalAlpha = 1;
    const [r, g, b] = this.getActiveColor(config, redMix);
    cctx.save();
    cctx.globalCompositeOperation = "source-in";
    cctx.fillStyle = `rgb(${r}, ${g}, ${b})`;
    cctx.fillRect(0, 0, w, h);
    cctx.restore();
  }

  _sampleGridFromCrisp(t, timeline, config, bassEnergy, beatPulse, redMix) {
    this._drawCrispFieldToBuffer(t, timeline, config, bassEnergy, beatPulse, redMix);
    const gctx = this.gridCtx;
    gctx.clearRect(0, 0, this.cols, this.rows);
    gctx.drawImage(this.crispCanvas, 0, 0, this.cols, this.rows);
    return gctx.getImageData(0, 0, this.cols, this.rows).data;
  }

  renderPreZoom(stageCtx, t, timeline, config, audio, redMix, blitTintedGlyph, beatSeed, cellW, cellH) {
    if (t < timeline.loveBgStart || t >= timeline.zoomOutStart) return;

    const loveSpan = Math.max(0.8, timeline.zoomOutStart - timeline.loveBgStart);
    const morphStart = timeline.loveBgStart + loveSpan * 0.44;
    const asciiMorphT = t <= morphStart ? 0 : easeInOutSine((t - morphStart) / Math.max(0.3, timeline.zoomOutStart - morphStart));

    // Smoothly dissolve crisp multilingual texts into ASCII glyphs (no sudden switch)
    const crispAlpha = 1 - smoothstep(0.05, 0.88, asciiMorphT);
    if (crispAlpha > 0.015) {
      this._drawCrispFieldToBuffer(t, timeline, config, audio.bassEnergy, audio.beatPulse, redMix);
      stageCtx.save();
      stageCtx.globalAlpha = crispAlpha;
      stageCtx.drawImage(this.crispCanvas, 0, 0);
      stageCtx.restore();
    }

    if (asciiMorphT > 0.015) {
      const gridData = this._sampleGridFromCrisp(t, timeline, config, audio.bassEnergy, audio.beatPulse, redMix);
      const maxRamp = ASCII_RAMP.length - 1;
      const glitchIndices = GLITCH_SYMBOLS.split("").map((ch) => {
        const idx = ASCII_RAMP.indexOf(ch);
        return idx >= 0 ? idx : 4;
      });

      // Calm 7Hz step cadence for organic morphing instead of frantic 60Hz jitter
      const slowStep = Math.floor(t * 7);
      const jitterAmp = audio.beatPulse * asciiMorphT * 1.8;

      stageCtx.save();
      stageCtx.globalAlpha = clamp(smoothstep(0.0, 0.55, asciiMorphT) * clamp(config.opacity, 0.08, 1), 0, 1);

      for (let r = 0; r < this.rows; r++) {
        for (let c = 0; c < this.cols; c++) {
          const idx = (r * this.cols + c) * 4;
          const a = gridData[idx + 3] / 255;
          if (a < 0.05) continue;

          const intensity = clamp(Math.pow(a * 2.1, 0.72), 0, 1);
          let rampIdx = Math.max(1, Math.min(maxRamp, Math.round(intensity * maxRamp)));
          let tier = Math.min(7, Math.floor(intensity * 8));

          const glitchChance = 0.08 + asciiMorphT * 0.42 + audio.beatPulse * 0.28;
          if (fastHash(c + 19, r + 31, slowStep + beatSeed) < glitchChance) {
            const gPick = Math.floor(fastHash(r, c, slowStep + beatSeed) * glitchIndices.length);
            rampIdx = glitchIndices[gPick];
            if (audio.beatPulse > 0.5) {
              tier = Math.min(7, tier + 1);
            }
          }

          const jx = jitterAmp > 0.15 ? (fastHash(c, r, slowStep) - 0.5) * jitterAmp : 0;
          const jy = jitterAmp > 0.15 ? (fastHash(r + 5, c + 13, slowStep) - 0.5) * jitterAmp : 0;

          blitTintedGlyph(stageCtx, rampIdx, tier, c * cellW + jx, r * cellH + jy);
        }
      }

      stageCtx.restore();
    }
  }

  getRearrangeParticles(timeline, config) {
    const activeCount = clamp(Math.round(Number(config.count ?? 22)), 1, this.slots.length);
    const key = `${this.cols}x${this.rows}:${activeCount}:${Number(config.opacity).toFixed(2)}`;
    if (this.cachedParticles && this.cachedParticleKey === key) {
      return this.cachedParticles;
    }

    const snapshotT = Math.max(timeline.loveBgStart + 0.5, timeline.zoomOutStart);
    const gridData = this._sampleGridFromCrisp(snapshotT, timeline, config, 0.35, 0.3, 0);

    const raw = [];
    const maxRamp = ASCII_RAMP.length - 1;
    for (let r = 0; r < this.rows; r++) {
      for (let c = 0; c < this.cols; c++) {
        const idx = (r * this.cols + c) * 4;
        const a = gridData[idx + 3] / 255;
        if (a < 0.045) continue;
        const intensity = clamp(Math.pow(a * 2.15, 0.72), 0, 1);
        const rampIdx = Math.max(1, Math.min(maxRamp, Math.round(intensity * maxRamp)));
        const tier = Math.min(7, Math.floor(intensity * 8));
        raw.push({
          col: c,
          row: r,
          rampIdx,
          tier,
          seed: fastHash(c, r, 73),
        });
      }
    }

    if (raw.length === 0) {
      for (let i = 0; i < activeCount; i++) {
        const s = this.slots[i];
        const baseC = Math.floor(s.xNorm * this.cols);
        const baseR = Math.floor(s.yNorm * this.rows);
        for (let dc = -3; dc <= 3; dc++) {
          const c = clamp(baseC + dc, 0, this.cols - 1);
          const r = clamp(baseR, 0, this.rows - 1);
          raw.push({
            col: c,
            row: r,
            rampIdx: 6 + (Math.abs(dc) % 8),
            tier: 4,
            seed: fastHash(c, r, 73),
          });
        }
      }
    }

    // Deterministic interleave so adjacent letters fan out in gentle streams
    raw.sort((a, b) => a.seed - b.seed);
    this.cachedParticles = raw;
    this.cachedParticleKey = key;
    return raw;
  }
}
