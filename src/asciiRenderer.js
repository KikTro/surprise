const ASCII_RAMP = " .':;-=+*#%W&M@$";
const GLITCH_SYMBOLS = "@#%*=+-:.";

const clamp = (v, min, max) => (v < min ? min : v > max ? max : v);
const lerp = (a, b, t) => a + (b - a) * t;
const smoothstep = (e0, e1, x) => {
  const t = clamp((x - e0) / Math.max(1e-6, e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};
const easeInOutSine = (t) => 0.5 * (1 - Math.cos(Math.PI * clamp(t, 0, 1)));
const easeInOutCubic = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

function fastHash(a, b, c) {
  let h = (a * 374761393 + b * 668265263 + c * 2147483647) | 0;
  h = ((h ^ (h >> 13)) * 1274126177) | 0;
  return ((h ^ (h >> 16)) >>> 0) / 4294967295;
}

export class AsciiStageRenderer {
  constructor(ambientCanvas, stageCanvas, videoEl, videoConfig, loveLayer) {
    this.ambientCanvas = ambientCanvas;
    this.ambientCtx = ambientCanvas.getContext("2d", { alpha: false });

    this.stageCanvas = stageCanvas;
    this.stageCtx = stageCanvas.getContext("2d", { alpha: true });

    this.video = videoEl;
    this.videoConfig = videoConfig;
    this.loveLayer = loveLayer;

    this.sampleCanvas = document.createElement("canvas");
    this.sampleCtx = this.sampleCanvas.getContext("2d", { willReadFrequently: true });

    this.morphCanvas = document.createElement("canvas");
    this.morphCtx = this.morphCanvas.getContext("2d", { willReadFrequently: true });

    this.atlasCanvas = document.createElement("canvas");
    this.atlasCtx = this.atlasCanvas.getContext("2d");

    this.redAtlasCanvas = document.createElement("canvas");
    this.redAtlasCtx = this.redAtlasCanvas.getContext("2d");

    this.blendedAtlasCanvas = document.createElement("canvas");
    this.blendedAtlasCtx = this.blendedAtlasCanvas.getContext("2d");

    this.loveTintedAtlasCanvas = document.createElement("canvas");
    this.loveTintedAtlasCtx = this.loveTintedAtlasCanvas.getContext("2d");

    this.flightAtlasCanvas = document.createElement("canvas");
    this.flightAtlasCtx = this.flightAtlasCanvas.getContext("2d");

    this.activeAtlasCanvas = this.atlasCanvas;
    this.lastRedMix = -1;
    this.lastLoveColorKey = "";
    this.lastFlightBlendKey = "";

    this.grainTiles = [];
    this._buildGrainTiles();

    this.width = window.innerWidth;
    this.height = window.innerHeight;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);

    this.cellW = 8;
    this.cellH = 14;
    this.fontSize = 12;
    this.cols = 0;
    this.rows = 0;

    this.brightnessTiers = 8;
    this.rampChars = ASCII_RAMP.split("");
    this.glitchIndices = GLITCH_SYMBOLS.split("").map((ch) => {
      const idx = ASCII_RAMP.indexOf(ch);
      return idx >= 0 ? idx : 1;
    });

    this.morphGridData = null;
    this.morphGridW = 0;
    this.morphGridH = 0;

    this.frameCounter = 0;
    this.beatSeed = 0;
    this.activeTearBands = [];
    this.lastVideoPlayTrigger = false;

    this.cellAssignment = null;
    this.cellAssignmentKey = "";

    this.resize();
  }

  _buildGrainTiles() {
    const size = 160;
    for (let t = 0; t < 4; t++) {
      const c = document.createElement("canvas");
      c.width = size;
      c.height = size;
      const g = c.getContext("2d");
      const img = g.createImageData(size, size);
      const d = img.data;
      for (let i = 0; i < d.length; i += 4) {
        const r = Math.random();
        if (r > 0.72) {
          const v = r > 0.94 ? 220 : 120;
          d[i] = v;
          d[i + 1] = v;
          d[i + 2] = v;
          d[i + 3] = Math.floor((r - 0.72) * 90);
        } else {
          d[i + 3] = 0;
        }
      }
      g.putImageData(img, 0, 0);
      this.grainTiles.push(c);
    }
  }

  resize() {
    this.width = window.innerWidth;
    this.height = window.innerHeight;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);

    this.ambientCanvas.width = Math.floor(this.width * this.dpr);
    this.ambientCanvas.height = Math.floor(this.height * this.dpr);
    this.ambientCtx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    this.stageCanvas.width = Math.floor(this.width * this.dpr);
    this.stageCanvas.height = Math.floor(this.height * this.dpr);
    this.stageCtx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    const minDim = Math.min(this.width, this.height);
    const resScale = clamp(Number(this.videoConfig.resolution || 0.6), 0.45, 1.5);
    let fontSize = clamp(Math.round((minDim * 0.0085) / resScale), 5, 14);
    let cellW = Math.max(4, Math.round(fontSize * 0.6));
    let cellH = Math.max(7, Math.round(fontSize * 1.05));

    const maxCells = 34000;
    while (Math.ceil(this.width / cellW) * Math.ceil(this.height / cellH) > maxCells && fontSize < 15) {
      fontSize += 1;
      cellW = Math.max(4, Math.round(fontSize * 0.6));
      cellH = Math.max(7, Math.round(fontSize * 1.05));
    }

    this.fontSize = fontSize;
    this.cellW = cellW;
    this.cellH = cellH;
    this.cols = Math.ceil(this.width / this.cellW);
    this.rows = Math.ceil(this.height / this.cellH);

    this._buildGlyphAtlas();
    this._rasterizeHerEyesMask();
    this._configureSampleBuffer();
    this.cellAssignment = null;
    if (this.loveLayer) {
      this.loveLayer.resize(this.width, this.height, this.cols, this.rows);
    }
  }

  rebuildForFonts() {
    this._buildGlyphAtlas();
    this._rasterizeHerEyesMask();
    if (this.loveLayer) {
      this.loveLayer.rebuildSprites();
    }
  }

  invalidateTargets() {
    this.cellAssignment = null;
  }

  setVideoRotation(deg) {
    this.videoConfig.rotationDeg = deg;
    this._configureSampleBuffer();
    this.cellAssignment = null;
  }

  _configureSampleBuffer() {
    const rawW = this.video.videoWidth || 478;
    const rawH = this.video.videoHeight || 850;
    const rotated = Math.abs(this.videoConfig.rotationDeg % 180) === 90;
    const orientedW = rotated ? rawH : rawW;
    const orientedH = rotated ? rawW : rawH;

    const targetW = Math.min(640, orientedW);
    const targetH = Math.max(180, Math.round(targetW * (orientedH / orientedW)));
    this.sampleCanvas.width = targetW;
    this.sampleCanvas.height = targetH;
  }

  _buildGlyphAtlas() {
    const cw = Math.ceil(this.cellW * this.dpr);
    const ch = Math.ceil(this.cellH * this.dpr);
    this.atlasCellW = cw;
    this.atlasCellH = ch;

    const w = cw * this.rampChars.length;
    const h = ch * this.brightnessTiers;

    this.atlasCanvas.width = w;
    this.atlasCanvas.height = h;
    this.redAtlasCanvas.width = w;
    this.redAtlasCanvas.height = h;
    this.blendedAtlasCanvas.width = w;
    this.blendedAtlasCanvas.height = h;
    this.loveTintedAtlasCanvas.width = w;
    this.loveTintedAtlasCanvas.height = h;
    this.flightAtlasCanvas.width = w;
    this.flightAtlasCanvas.height = h;

    const monoTiers = [
      "rgba(112, 112, 122, 0.82)",
      "rgba(142, 142, 152, 0.88)",
      "rgba(168, 168, 178, 0.92)",
      "rgba(192, 192, 200, 0.95)",
      "rgba(214, 214, 222, 0.97)",
      "rgba(234, 234, 240, 0.99)",
      "rgba(246, 246, 250, 1.0)",
      "rgba(255, 255, 255, 1.0)",
    ];

    const redTiers = [
      "rgba(128, 22, 26, 0.84)",
      "rgba(158, 26, 32, 0.90)",
      "rgba(186, 30, 36, 0.93)",
      "rgba(210, 34, 40, 0.96)",
      "rgba(230, 42, 46, 0.98)",
      "rgba(246, 54, 54, 0.99)",
      "rgba(255, 72, 64, 1.0)",
      "rgba(255, 106, 98, 1.0)",
    ];

    const renderAtlas = (canvas, ctx, tiers) => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.font = `500 ${this.fontSize * this.dpr}px "JetBrains Mono", "IBM Plex Mono", monospace`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";

      for (let tier = 0; tier < this.brightnessTiers; tier++) {
        ctx.fillStyle = tiers[tier];
        const y = tier * ch + ch * 0.54;
        for (let i = 1; i < this.rampChars.length; i++) {
          const x = i * cw + cw * 0.5;
          ctx.fillText(this.rampChars[i], x, y);
        }
      }
    };

    renderAtlas(this.atlasCanvas, this.atlasCtx, monoTiers);
    renderAtlas(this.redAtlasCanvas, this.redAtlasCtx, redTiers);
    this.lastRedMix = -1;
    this.lastLoveColorKey = "";
    this.lastFlightBlendKey = "";
  }

  _updateActiveAtlas(redMix) {
    if (redMix <= 0.004) {
      this.activeAtlasCanvas = this.atlasCanvas;
      this.lastRedMix = 0;
      return;
    }
    if (redMix >= 0.996) {
      this.activeAtlasCanvas = this.redAtlasCanvas;
      this.lastRedMix = 1;
      return;
    }
    if (Math.abs(redMix - this.lastRedMix) < 0.005) {
      return;
    }
    this.lastRedMix = redMix;
    const bctx = this.blendedAtlasCtx;
    bctx.save();
    bctx.setTransform(1, 0, 0, 1, 0, 0);
    bctx.clearRect(0, 0, this.blendedAtlasCanvas.width, this.blendedAtlasCanvas.height);
    bctx.globalCompositeOperation = "source-over";
    bctx.globalAlpha = 1 - redMix;
    bctx.drawImage(this.atlasCanvas, 0, 0);
    bctx.globalCompositeOperation = "lighter";
    bctx.globalAlpha = redMix;
    bctx.drawImage(this.redAtlasCanvas, 0, 0);
    bctx.restore();
    this.activeAtlasCanvas = this.blendedAtlasCanvas;
  }

  _updateLoveTintedAtlas(rgb) {
    const key = `${rgb[0]},${rgb[1]},${rgb[2]}`;
    if (key === this.lastLoveColorKey) return;
    this.lastLoveColorKey = key;

    const lctx = this.loveTintedAtlasCtx;
    const w = this.loveTintedAtlasCanvas.width;
    const h = this.loveTintedAtlasCanvas.height;
    lctx.save();
    lctx.setTransform(1, 0, 0, 1, 0, 0);
    lctx.clearRect(0, 0, w, h);
    lctx.globalCompositeOperation = "source-over";
    lctx.drawImage(this.atlasCanvas, 0, 0);
    lctx.globalCompositeOperation = "source-in";
    lctx.fillStyle = `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`;
    lctx.fillRect(0, 0, w, h);
    lctx.restore();
    this.lastFlightBlendKey = "";
  }

  _updateFlightAtlas(colorBlend) {
    const quantized = Math.round(colorBlend * 100);
    const key = `${this.lastLoveColorKey}:${Math.round(this.lastRedMix * 100)}:${quantized}`;
    if (key === this.lastFlightBlendKey) return;
    this.lastFlightBlendKey = key;

    const fctx = this.flightAtlasCtx;
    const w = this.flightAtlasCanvas.width;
    const h = this.flightAtlasCanvas.height;
    fctx.save();
    fctx.setTransform(1, 0, 0, 1, 0, 0);
    fctx.clearRect(0, 0, w, h);
    fctx.globalCompositeOperation = "source-over";
    fctx.globalAlpha = 1 - colorBlend;
    fctx.drawImage(this.loveTintedAtlasCanvas, 0, 0);
    fctx.globalCompositeOperation = "lighter";
    fctx.globalAlpha = colorBlend;
    fctx.drawImage(this.activeAtlasCanvas, 0, 0);
    fctx.restore();
  }

  _getTitleMetrics() {
    const size = clamp(Math.round(Math.min(this.width, this.height) * 0.052), 24, 52);
    const letterSpacing = Math.round(size * 0.5);
    return { size, letterSpacing };
  }

  _drawSpacedTitle(ctx, text, cx, cy, size, letterSpacing) {
    ctx.font = `300 ${size}px "JetBrains Mono", "IBM Plex Mono", monospace`;
    ctx.textBaseline = "middle";
    ctx.textAlign = "center";

    const chars = text.split("");
    const widths = chars.map((ch) => ctx.measureText(ch).width);
    const totalW = widths.reduce((acc, w) => acc + w, 0) + letterSpacing * Math.max(0, chars.length - 1);

    let x = cx - totalW / 2;
    for (let i = 0; i < chars.length; i++) {
      const w = widths[i];
      ctx.fillText(chars[i], x + w / 2, cy);
      x += w + letterSpacing;
    }
  }

  _rasterizeHerEyesMask() {
    this.morphGridW = this.cols;
    this.morphGridH = this.rows;
    this.morphCanvas.width = this.morphGridW;
    this.morphCanvas.height = this.morphGridH;

    const mctx = this.morphCtx;
    mctx.clearRect(0, 0, this.morphGridW, this.morphGridH);

    const temp = document.createElement("canvas");
    temp.width = this.width;
    temp.height = this.height;
    const tctx = temp.getContext("2d");
    const { size, letterSpacing } = this._getTitleMetrics();

    tctx.fillStyle = "#ffffff";
    tctx.shadowColor = "rgba(255, 255, 255, 0.85)";
    tctx.shadowBlur = 4;
    this._drawSpacedTitle(tctx, "her eyes", this.width / 2, this.height / 2, size, letterSpacing);

    mctx.drawImage(temp, 0, 0, this.morphGridW, this.morphGridH);
    this.morphGridData = mctx.getImageData(0, 0, this.morphGridW, this.morphGridH).data;
  }

  resetChoreography() {
    this.beatSeed = 0;
    this.activeTearBands = [];
    this.lastVideoPlayTrigger = false;
    this.cellAssignment = null;
    if (!this.video.paused) {
      this.video.pause();
    }
    this.video.currentTime = 0;
  }

  syncVideoToTime(t, timeline, isPlaying) {
    // Video begins playing immediately at zoomOutStart so there is ZERO pause during formation
    if (t < timeline.zoomOutStart) {
      if (!this.video.paused) this.video.pause();
      if (Math.abs(this.video.currentTime) > 0.05) {
        try {
          this.video.currentTime = 0;
        } catch {
          // Ignore seek before metadata loaded
        }
      }
      this.lastVideoPlayTrigger = false;
      return;
    }

    const dur = this.video.duration;
    if (Number.isFinite(dur) && dur > 0) {
      const targetVideoTime = (t - timeline.zoomOutStart) % dur;
      if (Math.abs(this.video.currentTime - targetVideoTime) > 0.35 || !isPlaying) {
        try {
          this.video.currentTime = targetVideoTime;
        } catch {
          // Ignore seek error while loading
        }
      }
    }

    if (isPlaying && this.video.paused) {
      this.video.play().catch(() => {});
    } else if (!isPlaying && !this.video.paused) {
      this.video.pause();
    }
    this.lastVideoPlayTrigger = true;
  }

  render(t, timeline, loveConfig, audio, isPlaying, redMix = 0) {
    this.frameCounter++;

    if (audio.isBeat) {
      this.beatSeed = (this.beatSeed + 1) | 0;
    }

    this._updateActiveAtlas(redMix);
    if (this.loveLayer) {
      this._updateLoveTintedAtlas(this.loveLayer.getActiveColor(loveConfig, redMix));
    }

    this._renderAmbient(audio, redMix);

    const ctx = this.stageCtx;
    ctx.clearRect(0, 0, this.width, this.height);

    if (
      this.video.videoWidth > 0 &&
      Math.abs(
        this.sampleCanvas.width / this.sampleCanvas.height -
          (Math.abs(this.videoConfig.rotationDeg % 180) === 90
            ? this.video.videoHeight / this.video.videoWidth
            : this.video.videoWidth / this.video.videoHeight)
      ) > 0.05
    ) {
      this._configureSampleBuffer();
      this.cellAssignment = null;
    }

    // Play her.mp4 continuously starting right at zoomOutStart (26.84s) with zero pause
    if (t >= timeline.zoomOutStart) {
      if (!this.lastVideoPlayTrigger) {
        this.lastVideoPlayTrigger = true;
        try {
          if (Math.abs(this.video.currentTime - ((t - timeline.zoomOutStart) % (this.video.duration || 15))) > 0.35) {
            this.video.currentTime = 0;
          }
        } catch {
          // ignore
        }
      }
      if (isPlaying && this.video.paused) {
        this.video.play().catch(() => {});
      } else if (!isPlaying && !this.video.paused) {
        this.video.pause();
      }
    } else if (this.lastVideoPlayTrigger) {
      this.lastVideoPlayTrigger = false;
      if (!this.video.paused) this.video.pause();
      if (this.video.readyState >= 2 && this.video.currentTime > 0.08) {
        try {
          this.video.currentTime = 0;
        } catch {
          // ignore
        }
      }
    }

    if (t < timeline.herEyesReveal) {
      return;
    }

    // Phases 1-3: "her eyes" smooth morph + controlled "love u" texts dissolving into ASCII
    if (t < timeline.zoomOutStart) {
      if (this.loveLayer && t >= timeline.loveBgStart) {
        this.loveLayer.renderPreZoom(
          ctx,
          t,
          timeline,
          loveConfig,
          audio,
          redMix,
          (gctx, rIdx, tier, dx, dy) => this._blitFromAtlas(gctx, this.loveTintedAtlasCanvas, rIdx, tier, dx, dy),
          this.beatSeed,
          this.cellW,
          this.cellH
        );
      }

      const loveFade =
        t < timeline.loveBgStart
          ? 1
          : 1 - easeInOutSine((t - timeline.loveBgStart) / Math.max(0.8, timeline.zoomOutStart - timeline.loveBgStart)) * 0.65;
      this._renderTypographyAndMorph(t, timeline, audio, redMix, loveFade);
      return;
    }

    // Phase 4: Particles rearrange directly into the LIVE playing, LIVE zooming ASCII video
    const zoomSpan = Math.max(0.8, timeline.fullVideoReveal - timeline.zoomOutStart);
    const rearrangeSpan = clamp(zoomSpan * 0.52, 2.5, 4.2);
    const rearrangeT = clamp((t - timeline.zoomOutStart) / rearrangeSpan, 0, 1);

    if (rearrangeT < 0.45) {
      const remFade = (1 - easeInOutSine(rearrangeT / 0.45)) * 0.35;
      this._renderMorphField(1.0, remFade, audio, t);
    }

    this._renderLiveSwarmAndVideo(t, timeline, loveConfig, audio, rearrangeT);
  }

  _renderAmbient(audio, redMix = 0) {
    const actx = this.ambientCtx;
    actx.fillStyle = "#000000";
    actx.fillRect(0, 0, this.width, this.height);

    const cx = this.width * 0.5;
    const cy = this.height * 0.5;
    const radius = Math.max(this.width, this.height) * (0.42 + audio.bassEnergy * 0.14);
    const centerAlpha = 0.018 + audio.bassEnergy * 0.048 + audio.beatPulse * 0.025 + redMix * 0.032;

    const r0 = Math.round(lerp(255, 205, redMix));
    const g0 = Math.round(lerp(255, 20, redMix));
    const b0 = Math.round(lerp(255, 28, redMix));
    const r1 = Math.round(lerp(161, 120, redMix));
    const g1 = Math.round(lerp(161, 10, redMix));
    const b1 = Math.round(lerp(170, 16, redMix));

    const grad = actx.createRadialGradient(cx, cy, 0, cx, cy, radius);
    grad.addColorStop(0, `rgba(${r0}, ${g0}, ${b0}, ${centerAlpha.toFixed(4)})`);
    grad.addColorStop(0.55, `rgba(${r1}, ${g1}, ${b1}, ${(centerAlpha * 0.34).toFixed(4)})`);
    grad.addColorStop(1, "rgba(0, 0, 0, 0)");
    actx.fillStyle = grad;
    actx.fillRect(0, 0, this.width, this.height);

    const tile = this.grainTiles[this.frameCounter % this.grainTiles.length];
    const pattern = actx.createPattern(tile, "repeat");
    if (pattern) {
      actx.save();
      actx.globalAlpha = 0.22 + audio.bassEnergy * 0.25;
      const ox = ((this.frameCounter * 37) % tile.width) - tile.width;
      const oy = ((this.frameCounter * 53) % tile.height) - tile.height;
      actx.translate(ox, oy);
      actx.fillStyle = pattern;
      actx.fillRect(-ox, -oy, this.width + tile.width, this.height + tile.height);
      actx.restore();
    }
  }

  _renderTypographyAndMorph(t, timeline, audio, redMix = 0, masterAlpha = 1) {
    const ctx = this.stageCtx;
    const { size, letterSpacing } = this._getTitleMetrics();

    const tr = Math.round(lerp(255, 240, redMix));
    const tg = Math.round(lerp(255, 42, redMix));
    const tb = Math.round(lerp(255, 46, redMix));

    if (t < timeline.asciiMorphStart) {
      const fadeIn = easeInOutSine((t - timeline.herEyesReveal) / 1.5);
      const scale = 1 + audio.bassEnergy * 0.015 + audio.beatPulse * 0.01;
      const alpha = fadeIn * (0.88 + audio.bassEnergy * 0.12) * masterAlpha;

      ctx.save();
      ctx.translate(this.width / 2, this.height / 2);
      ctx.scale(scale, scale);
      ctx.fillStyle = `rgba(${tr}, ${tg}, ${tb}, ${alpha.toFixed(4)})`;
      ctx.shadowColor = `rgba(${tr}, ${tg}, ${tb}, ${(0.25 + audio.bassEnergy * 0.35).toFixed(3)})`;
      ctx.shadowBlur = 10 + audio.bassEnergy * 22 + audio.beatPulse * 12;
      this._drawSpacedTitle(ctx, "her eyes", 0, 0, size, letterSpacing);
      ctx.restore();
      return;
    }

    const morphSpan = Math.max(0.5, timeline.zoomOutStart - timeline.asciiMorphStart);
    const morphT = clamp((t - timeline.asciiMorphStart) / morphSpan, 0, 1);
    const morphOnset = easeInOutSine(clamp(morphT / 0.32, 0, 1));
    const slowStep = Math.floor(t * 7);

    const cleanAlpha = (1 - smoothstep(0.06, 0.56, morphT)) * masterAlpha;
    if (cleanAlpha > 0.015) {
      const base = "her eyes";
      let display = "";
      for (let i = 0; i < base.length; i++) {
        if (base[i] === " ") {
          display += " ";
          continue;
        }
        const glitchProb = morphOnset * (0.28 + morphT * 0.48 + audio.beatPulse * 0.24);
        const h = fastHash(i + 1, this.beatSeed, slowStep);
        if (h < glitchProb) {
          const symIdx = Math.floor(fastHash(i + 17, slowStep, this.beatSeed) * GLITCH_SYMBOLS.length);
          display += GLITCH_SYMBOLS[symIdx];
        } else {
          display += base[i];
        }
      }

      const jx = (fastHash(1, slowStep, this.beatSeed) - 0.5) * audio.beatPulse * morphOnset * 3.5;
      const jy = (fastHash(2, slowStep, this.beatSeed) - 0.5) * audio.beatPulse * morphOnset * 2.5;

      ctx.save();
      ctx.fillStyle = `rgba(${tr}, ${tg}, ${tb}, ${cleanAlpha.toFixed(4)})`;
      ctx.shadowColor = `rgba(${tr}, ${tg}, ${tb}, ${(0.22 + audio.beatPulse * 0.35).toFixed(3)})`;
      ctx.shadowBlur = 8 + audio.beatPulse * 16;
      this._drawSpacedTitle(ctx, display, this.width / 2 + jx, this.height / 2 + jy, size, letterSpacing);
      ctx.restore();
    }

    const asciiAlpha = easeInOutSine(clamp(morphT / 0.38, 0, 1)) * masterAlpha;
    this._renderMorphField(morphT, asciiAlpha, audio, t);
  }

  _renderMorphField(morphT, alphaScale, audio, t = 0) {
    if (!this.morphGridData || alphaScale <= 0.01) return;

    const ctx = this.stageCtx;
    const cols = this.cols;
    const rows = this.rows;
    const centerCol = cols * 0.5;
    const centerRow = rows * 0.5;

    const onset = easeInOutSine(clamp(morphT / 0.3, 0, 1));
    const slowStep = Math.floor(t * 7);
    const maxRadiusCols = Math.max(cols, rows) * (0.12 + easeInOutSine(morphT) * 0.36) + audio.beatPulse * onset * 3.2;
    const jitterAmp = audio.beatPulse * onset * (1.0 + morphT * 2.2);
    const data = this.morphGridData;

    ctx.save();
    ctx.globalAlpha = clamp(alphaScale, 0, 1);

    for (let r = 0; r < rows; r++) {
      const dyNorm = (r - centerRow) / Math.max(1, rows * 0.28);
      for (let c = 0; c < cols; c++) {
        const dxNorm = (c - centerCol) / Math.max(1, cols * 0.36);
        const dist = Math.hypot(dxNorm, dyNorm);

        const idx = (r * this.morphGridW + c) * 4;
        const rawMaskAlpha = data[idx + 3] / 255;
        const maskAlpha = rawMaskAlpha > 0 ? clamp(Math.pow(rawMaskAlpha * 2.8, 0.78), 0, 1) : 0;

        const haloReach = (0.24 + easeInOutSine(morphT) * 0.95) * (maxRadiusCols / Math.max(1, cols * 0.36));
        let intensity = maskAlpha;

        if (intensity < 0.08 && dist < haloReach) {
          const falloff = 1 - dist / haloReach;
          const n = fastHash(c, r, this.beatSeed);
          const dynamicThresh = 0.96 - morphT * 0.36 - audio.beatPulse * onset * 0.14;
          if (n > dynamicThresh) {
            intensity = falloff * (0.25 + morphT * 0.52 + audio.beatPulse * 0.2);
          }
        }

        if (intensity < 0.06) continue;

        let rampIdx = Math.min(
          this.rampChars.length - 1,
          Math.max(1, Math.round(intensity * (this.rampChars.length - 1)))
        );
        let tier = Math.min(this.brightnessTiers - 1, Math.floor(intensity * this.brightnessTiers));

        const mutateChance = onset * (0.08 + morphT * 0.38 + audio.beatPulse * 0.35);
        if (fastHash(c + 13, r + 29, slowStep + this.beatSeed) < mutateChance) {
          const gPick = Math.floor(fastHash(r, c, slowStep + this.beatSeed) * this.glitchIndices.length);
          rampIdx = this.glitchIndices[gPick];
          if (audio.beatPulse > 0.55) {
            tier = Math.min(this.brightnessTiers - 1, tier + 1);
          }
        }

        const jx = jitterAmp > 0.15 ? (fastHash(c, r, slowStep) - 0.5) * jitterAmp : 0;
        const jy = jitterAmp > 0.15 ? (fastHash(r + 7, c + 11, slowStep) - 0.5) * jitterAmp : 0;

        this._blitGlyph(ctx, rampIdx, tier, c * this.cellW + jx, r * this.cellH + jy);
      }
    }

    ctx.restore();
  }

  _drawRotatedVideoToSample() {
    if (this.video.readyState < 2) return null;

    const sw = this.sampleCanvas.width;
    const sh = this.sampleCanvas.height;
    const sctx = this.sampleCtx;
    const deg = ((this.videoConfig.rotationDeg % 360) + 360) % 360;

    sctx.save();
    sctx.setTransform(1, 0, 0, 1, 0, 0);
    sctx.fillStyle = "#000000";
    sctx.fillRect(0, 0, sw, sh);
    sctx.translate(sw / 2, sh / 2);
    if (deg !== 0) {
      sctx.rotate((deg * Math.PI) / 180);
    }

    if (deg === 90 || deg === 270) {
      sctx.drawImage(this.video, -sh / 2, -sw / 2, sh, sw);
    } else {
      sctx.drawImage(this.video, -sw / 2, -sh / 2, sw, sh);
    }
    sctx.restore();

    return sctx.getImageData(0, 0, sw, sh).data;
  }

  _computeFrameGeometry(zoom) {
    const sw = this.sampleCanvas.width;
    const sh = this.sampleCanvas.height;
    const videoAspect = sw / sh;
    const vw = this.width;
    const vh = this.height;

    let drawW;
    let drawH;
    if (vw / vh > videoAspect) {
      drawH = vh * 0.92;
      drawW = drawH * videoAspect;
    } else {
      drawW = vw * 0.94;
      drawH = drawW / videoAspect;
    }

    const startZoom = this.videoConfig.startZoom || 4.5;
    const zoomNorm = (zoom - 1) / Math.max(0.001, startZoom - 1);
    const frameW = drawW * zoom;
    const frameH = drawH * zoom;
    const focusX = lerp(0.5, this.videoConfig.eyeAnchorX, zoomNorm);
    const focusY = lerp(0.5, this.videoConfig.eyeAnchorY, zoomNorm);

    return { drawW, drawH, frameW, frameH, focusX, focusY, cx: vw * 0.5, cy: vh * 0.5 };
  }

  _getSwarmCellAssignment(srcParticles) {
    const srcCount = srcParticles.length;
    const key = `${this.cols}x${this.rows}:${srcCount}:${this.videoConfig.rotationDeg}`;
    if (this.cellAssignment && this.cellAssignmentKey === key) {
      return this.cellAssignment;
    }

    // Core 2.0x zoomed video rectangle (inside live video throughout the entire rearrangement window)
    const { frameW, frameH, focusX, focusY, cx, cy } = this._computeFrameGeometry(Math.min(this.videoConfig.startZoom || 4.5, 2.0));
    const boxCStart = Math.max(0, Math.floor((cx - focusX * frameW) / this.cellW));
    const boxCEnd = Math.min(this.cols - 1, Math.ceil((cx + (1 - focusX) * frameW) / this.cellW));
    const boxRStart = Math.max(0, Math.floor((cy - focusY * frameH) / this.cellH));
    const boxREnd = Math.min(this.rows - 1, Math.ceil((cy + (1 - focusY) * frameH) / this.cellH));

    const coreCells = [];
    for (let r = boxRStart; r <= boxREnd; r++) {
      for (let c = boxCStart; c <= boxCEnd; c++) {
        coreCells.push({ idx: r * this.cols + c, seed: fastHash(c + 3, r + 9, 131) });
      }
    }
    coreCells.sort((a, b) => a.seed - b.seed);

    const totalCells = this.cols * this.rows;
    const srcIndexPerCell = new Int32Array(totalCells);
    const isPrimaryCell = new Uint8Array(totalCells);
    const cellSeed = new Float32Array(totalCells);

    // Default trailing branch mapping for peripheral cells
    for (let r = 0; r < this.rows; r++) {
      for (let c = 0; c < this.cols; c++) {
        const idx = r * this.cols + c;
        const h = fastHash(c + 17, r + 23, 59);
        srcIndexPerCell[idx] = Math.floor(h * srcCount);
        cellSeed[idx] = h;
      }
    }

    // Guarantee EVERY source particle from "love u" phrases lands in the core eye box
    const primaryCount = Math.min(srcCount, coreCells.length);
    for (let k = 0; k < primaryCount; k++) {
      const cellIdx = coreCells[k].idx;
      srcIndexPerCell[cellIdx] = k;
      isPrimaryCell[cellIdx] = 1;
    }

    this.cellAssignment = {
      srcIndexPerCell,
      isPrimaryCell,
      cellSeed,
      primaryCount,
      coreCells,
    };
    this.cellAssignmentKey = key;
    return this.cellAssignment;
  }

  _renderLiveSwarmAndVideo(t, timeline, loveConfig, audio, rearrangeT) {
    const pixels = this._drawRotatedVideoToSample();
    if (!pixels) return;

    const sw = this.sampleCanvas.width;
    const sh = this.sampleCanvas.height;

    // Continuous zoom-out starting smoothly right at zoomOutStart (zero pause!)
    const zoomSpan = Math.max(0.5, timeline.fullVideoReveal - timeline.zoomOutStart);
    const zoomU = clamp((t - timeline.zoomOutStart) / zoomSpan, 0, 1);
    const easedU = easeInOutSine(zoomU);

    const startZoom = this.videoConfig.startZoom || 4.5;
    const zoom = startZoom * Math.pow(1 / startZoom, easedU);

    const bassOnset = smoothstep(timeline.zoomOutStart, timeline.zoomOutStart + 2.5, t);
    const bassZoomBump = 1 + bassOnset * (audio.bassEnergy * 0.02 + audio.beatPulse * 0.012);

    const { frameW: baseW, frameH: baseH, focusX, focusY, cx, cy } = this._computeFrameGeometry(zoom);
    const frameW = baseW * bassZoomBump;
    const frameH = baseH * bassZoomBump;

    this.activeTearBands = [];
    if (rearrangeT >= 0.85 && (audio.isSnare || (audio.isBeat && fastHash(this.frameCounter, this.beatSeed, 99) < 0.22))) {
      const tearCount = audio.isSnare && audio.isBeat ? 2 : 1;
      for (let i = 0; i < tearCount; i++) {
        const startRow = Math.floor(fastHash(i, this.frameCounter, 31) * this.rows);
        const heightRows = 1 + Math.floor(fastHash(i + 5, this.frameCounter, 47) * 3);
        const shiftCols =
          (fastHash(i + 9, this.frameCounter, 61) > 0.5 ? 1 : -1) *
          (2 + Math.floor(fastHash(i, this.beatSeed, 17) * 4));
        this.activeTearBands.push({ startRow, endRow: startRow + heightRows, shiftCols });
      }
    }

    const blackFloor = this.videoConfig.blackFloor;
    const whiteCeil = this.videoConfig.whiteCeil;
    const lumaSpan = Math.max(0.15, whiteCeil - blackFloor);
    const gamma = this.videoConfig.gamma;
    const contrast = this.videoConfig.contrast + bassOnset * (audio.bassEnergy * 0.14 + audio.beatPulse * 0.16);
    const lumGain = (this.videoConfig.brightness || 0.7) + bassOnset * (audio.bassEnergy * 0.07 + audio.beatPulse * 0.09);

    const maxRampIdx = this.rampChars.length - 1;
    const cellW = this.cellW;
    const cellH = this.cellH;
    const halfCellW = cellW * 0.5;
    const halfCellH = cellH * 0.5;

    const minSy = cy - focusY * frameH;
    const maxSy = cy + (1 - focusY) * frameH;
    const rStart = Math.max(0, Math.floor((minSy - halfCellH) / cellH));
    const rEnd = Math.min(this.rows - 1, Math.ceil((maxSy - halfCellH) / cellH));

    const minSx = cx - focusX * frameW;
    const maxSx = cx + (1 - focusX) * frameW;
    const cBaseStart = Math.floor((minSx - halfCellW) / cellW);
    const cBaseEnd = Math.ceil((maxSx - halfCellW) / cellW);

    const ctx = this.stageCtx;
    const isRearranging = rearrangeT < 0.999 && this.loveLayer;

    if (!isRearranging) {
      // Pure 60fps direct blit once particles have finished forming the live moving video
      for (let r = rStart; r <= rEnd; r++) {
        const sy = r * cellH + halfCellH;
        const v = focusY + (sy - cy) / frameH;
        if (v < 0 || v >= 1) continue;

        let rowColOffset = 0;
        let isTearRow = false;
        for (let b = 0; b < this.activeTearBands.length; b++) {
          const band = this.activeTearBands[b];
          if (r >= band.startRow && r < band.endRow) {
            rowColOffset = band.shiftCols;
            isTearRow = true;
            break;
          }
        }

        const py = Math.min(sh - 1, Math.max(0, Math.floor(v * sh)));
        const rowPixelOffset = py * sw;
        const cStart = Math.max(0, cBaseStart - Math.abs(rowColOffset));
        const cEnd = Math.min(this.cols - 1, cBaseEnd + Math.abs(rowColOffset));

        for (let c = cStart; c <= cEnd; c++) {
          const sx = (c + rowColOffset) * cellW + halfCellW;
          const u = focusX + (sx - cx) / frameW;
          if (u < 0 || u >= 1) continue;

          const px = Math.min(sw - 1, Math.max(0, Math.floor(u * sw)));
          const idx = (rowPixelOffset + px) * 4;

          const luma = (0.2126 * pixels[idx] + 0.7152 * pixels[idx + 1] + 0.0722 * pixels[idx + 2]) / 255;
          if (luma <= blackFloor) continue;

          const norm = clamp((luma - blackFloor) / lumaSpan, 0, 1);
          const gammaAdj = Math.pow(norm, gamma);
          const enhanced = clamp(((gammaAdj - 0.5) * contrast + 0.5) * lumGain, 0, 1);
          if (enhanced < 0.02) continue;

          let rampIdx = Math.round(enhanced * maxRampIdx);
          let tier = Math.min(this.brightnessTiers - 1, Math.floor(enhanced * this.brightnessTiers));

          if (audio.beatPulse > 0.25) {
            const h = fastHash(c, r, this.frameCounter);
            if (h < 0.028) {
              rampIdx = clamp(rampIdx + (h < 0.014 ? 2 : -1), 1, maxRampIdx);
              tier = Math.min(this.brightnessTiers - 1, tier + 1);
            }
          }

          if (isTearRow && fastHash(c, r, this.frameCounter) < 0.35) {
            const gIdx = Math.floor(fastHash(r, c, this.beatSeed) * this.glitchIndices.length);
            rampIdx = this.glitchIndices[gIdx];
            tier = Math.min(this.brightnessTiers - 1, tier + 2);
          }

          if (rampIdx <= 0) continue;
          this._blitGlyph(ctx, rampIdx, tier, c * cellW, r * cellH);
        }
      }
      return;
    }

    // Live particle formation: particles move directly from "love u" phrases to the LIVE moving video cells
    const srcParticles = this.loveLayer.getRearrangeParticles(timeline, loveConfig);
    if (!srcParticles || srcParticles.length === 0) return;

    const assign = this._getSwarmCellAssignment(srcParticles);
    const colorBlend = easeInOutSine(smoothstep(0.28, 0.96, rearrangeT));
    this._updateFlightAtlas(colorBlend);

    const slowStep = Math.floor(t * 7);
    const baseOpacity = clamp(lerp(clamp(Number(loveConfig.opacity ?? 1), 0.15, 1), 1.0, colorBlend), 0, 1);

    ctx.save();

    for (let r = rStart; r <= rEnd; r++) {
      const sy = r * cellH + halfCellH;
      const v = focusY + (sy - cy) / frameH;
      if (v < 0 || v >= 1) continue;
      const py = Math.min(sh - 1, Math.max(0, Math.floor(v * sh)));
      const rowPixelOffset = py * sw;
      const cStart = Math.max(0, cBaseStart);
      const cEnd = Math.min(this.cols - 1, cBaseEnd);

      for (let c = cStart; c <= cEnd; c++) {
        const sx = c * cellW + halfCellW;
        const u = focusX + (sx - cx) / frameW;
        if (u < 0 || u >= 1) continue;

        const cellIdx = r * this.cols + c;
        const isPrimary = assign.isPrimaryCell[cellIdx] === 1;

        const px = Math.min(sw - 1, Math.max(0, Math.floor(u * sw)));
        const idx = (rowPixelOffset + px) * 4;
        const luma = (0.2126 * pixels[idx] + 0.7152 * pixels[idx + 1] + 0.0722 * pixels[idx + 2]) / 255;

        let dstRamp = 0;
        let dstTier = 0;
        if (luma > blackFloor) {
          const norm = clamp((luma - blackFloor) / lumaSpan, 0, 1);
          const gammaAdj = Math.pow(norm, gamma);
          const enhanced = clamp(((gammaAdj - 0.5) * contrast + 0.5) * lumGain, 0, 1);
          if (enhanced >= 0.02) {
            dstRamp = Math.round(enhanced * maxRampIdx);
            dstTier = Math.min(this.brightnessTiers - 1, Math.floor(enhanced * this.brightnessTiers));
          }
        }

        // Trailing cells only exist where the live video has visible ink; primary cells always start from "love u"
        if (!isPrimary && dstRamp <= 0) continue;

        const src = srcParticles[assign.srcIndexPerCell[cellIdx]];
        const stagger = src.seed * 0.24;
        const localP = clamp((rearrangeT - stagger) / (1 - stagger), 0, 1);
        const eased = easeInOutCubic(localP);

        let cellAlpha = baseOpacity;
        if (!isPrimary) {
          const branchFade = smoothstep(0.04, 0.36, localP);
          if (branchFade <= 0.01) continue;
          cellAlpha *= branchFade;
        } else if (dstRamp <= 0) {
          // If a primary "love u" particle lands on a dark pupil/shadow pixel, dissolve smoothly as it arrives
          cellAlpha *= 1 - eased;
          if (cellAlpha <= 0.01) continue;
        }

        const startX = src.col * cellW;
        const startY = src.row * cellH;
        const destX = c * cellW;
        const destY = r * cellH;

        const vx = destX - startX;
        const vy = destY - startY;
        const dist = Math.hypot(vx, vy) || 1;
        const perpX = -vy / dist;
        const perpY = vx / dist;
        const arcDir = cellIdx % 2 === 0 ? 1 : -1;
        const swirl =
          Math.sin(eased * Math.PI) * Math.min(90, dist * 0.2 + 10) * arcDir * (0.5 + assign.cellSeed[cellIdx] * 0.6);

        const drawX = lerp(startX, destX, eased) + perpX * swirl;
        const drawY = lerp(startY, destY, eased) + perpY * swirl;

        let rampIdx = eased < 0.55 || dstRamp <= 0 ? src.rampIdx : dstRamp;
        if (eased > 0.14 && eased < 0.78 && fastHash(cellIdx, slowStep, this.beatSeed) < 0.14) {
          const gPick = Math.floor(fastHash(c + 7, r + 13, slowStep + this.beatSeed) * this.glitchIndices.length);
          rampIdx = this.glitchIndices[gPick];
        }
        const tier = eased < 0.45 || dstRamp <= 0 ? src.tier : dstTier;

        ctx.globalAlpha = cellAlpha;
        this._blitFromAtlas(ctx, this.flightAtlasCanvas, rampIdx, tier, drawX, drawY);
      }
    }

    ctx.restore();
  }

  _blitGlyph(ctx, rampIdx, tier, dx, dy) {
    this._blitFromAtlas(ctx, this.activeAtlasCanvas, rampIdx, tier, dx, dy);
  }

  _blitFromAtlas(ctx, atlas, rampIdx, tier, dx, dy) {
    const sx = rampIdx * this.atlasCellW;
    const sy = tier * this.atlasCellH;
    ctx.drawImage(
      atlas,
      sx,
      sy,
      this.atlasCellW,
      this.atlasCellH,
      dx,
      dy,
      this.cellW,
      this.cellH
    );
  }
}
