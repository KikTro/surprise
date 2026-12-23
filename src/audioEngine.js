export class AudioBeatEngine {
  constructor(audioElement) {
    this.audio = audioElement;
    this.ctx = null;
    this.source = null;
    this.analyser = null;
    this.gainNode = null;
    this.freqData = null;

    this.bassBinStart = 2;
    this.bassBinEnd = 12;
    this.snareBinStart = 128;
    this.snareBinEnd = 470;

    this.isInitialized = false;
    this.isMuted = false;

    this.rawBass = 0;
    this.prevRawBass = 0;
    this.bassEnergy = 0;
    this.avgBass = 0.16;
    this.peakBass = 0;

    this.rawSnare = 0;
    this.prevRawSnare = 0;
    this.avgSnare = 0.1;

    this.isBeat = false;
    this.isSnare = false;
    this.beatPulse = 0;
    this.snarePulse = 0;

    this.lastBeatTime = -1;
    this.lastSnareTime = -1;
    this.beatCooldown = 0.21;
    this.snareCooldown = 0.34;
  }

  async initAndPlay() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AudioCtx();
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 4096;
      this.analyser.smoothingTimeConstant = 0.52;
      this.analyser.minDecibels = -95;
      this.analyser.maxDecibels = -18;

      this.gainNode = this.ctx.createGain();
      this.gainNode.gain.value = this.isMuted ? 0 : 1;

      this.source = this.ctx.createMediaElementSource(this.audio);
      // Analyser sits BEFORE gainNode so muting audio keeps visual beat reactivity alive
      this.source.connect(this.analyser);
      this.analyser.connect(this.gainNode);
      this.gainNode.connect(this.ctx.destination);

      this.freqData = new Uint8Array(this.analyser.frequencyBinCount);
      this._computeFrequencyBins();
      this.isInitialized = true;
    }

    if (this.ctx.state === "suspended") {
      await this.ctx.resume();
    }

    await this.audio.play();
  }

  _computeFrequencyBins() {
    const nyquist = this.ctx.sampleRate / 2;
    const binHz = nyquist / this.analyser.frequencyBinCount;

    // 20Hz - 140Hz low-frequency band for heavy sub-bass & kick hits
    this.bassBinStart = Math.max(1, Math.floor(20 / binHz));
    this.bassBinEnd = Math.min(this.analyser.frequencyBinCount - 1, Math.ceil(140 / binHz));

    // 1500Hz - 5500Hz mid-high transient band for snare / distortion hits
    this.snareBinStart = Math.max(this.bassBinEnd + 1, Math.floor(1500 / binHz));
    this.snareBinEnd = Math.min(this.analyser.frequencyBinCount - 1, Math.ceil(5500 / binHz));
  }

  setMuted(muted) {
    this.isMuted = Boolean(muted);
    if (this.gainNode && this.ctx) {
      this.gainNode.gain.setTargetAtTime(this.isMuted ? 0 : 1, this.ctx.currentTime, 0.02);
    }
  }

  resetEnvelope() {
    this.rawBass = 0;
    this.prevRawBass = 0;
    this.bassEnergy = 0;
    this.avgBass = 0.16;
    this.peakBass = 0;
    this.rawSnare = 0;
    this.prevRawSnare = 0;
    this.avgSnare = 0.1;
    this.isBeat = false;
    this.isSnare = false;
    this.beatPulse = 0;
    this.snarePulse = 0;
    this.lastBeatTime = -1;
    this.lastSnareTime = -1;
  }

  update(dt, clockSeconds) {
    this.isBeat = false;
    this.isSnare = false;

    if (!this.isInitialized || !this.analyser || this.audio.paused || this.audio.ended) {
      this.bassEnergy = Math.max(0, this.bassEnergy - dt * 2.2);
      this.beatPulse = Math.max(0, this.beatPulse * Math.exp(-dt * 8.0));
      this.snarePulse = Math.max(0, this.snarePulse * Math.exp(-dt * 10.0));
      this.peakBass = Math.max(0, this.peakBass - dt * 0.25);
      return;
    }

    this.analyser.getByteFrequencyData(this.freqData);

    // Weighted low-frequency average (emphasize sub/kick weight)
    let bassSum = 0;
    let bassWeight = 0;
    for (let i = this.bassBinStart; i <= this.bassBinEnd; i++) {
      const val = this.freqData[i] / 255;
      const w = i <= this.bassBinStart + 3 ? 1.35 : 1.0;
      bassSum += val * val * w;
      bassWeight += w;
    }
    this.prevRawBass = this.rawBass;
    this.rawBass = bassWeight > 0 ? Math.sqrt(bassSum / bassWeight) : 0;

    // Smooth bassEnergy with fast attack and controlled decay
    const attack = this.rawBass > this.bassEnergy ? 0.42 : 0.14;
    this.bassEnergy = this.bassEnergy + (this.rawBass - this.bassEnergy) * Math.min(1, attack * (dt * 60 || 1));
    this.bassEnergy = Math.max(0, Math.min(1, this.bassEnergy));

    // Rolling adaptive baseline
    this.avgBass = this.avgBass * 0.965 + this.rawBass * 0.035;
    this.peakBass = Math.max(this.bassEnergy, this.peakBass - dt * 0.18);

    const bassRise = this.rawBass - this.prevRawBass;
    const bassThreshold = Math.max(0.24, this.avgBass * 1.24);
    const elapsedSinceBeat = this.lastBeatTime < 0 ? 99 : clockSeconds - this.lastBeatTime;

    if (
      this.rawBass > bassThreshold &&
      bassRise > 0.032 &&
      elapsedSinceBeat >= this.beatCooldown
    ) {
      this.isBeat = true;
      this.beatPulse = 1.0;
      this.lastBeatTime = clockSeconds;
    } else {
      this.beatPulse *= Math.exp(-dt * 8.2);
    }

    // Mid-high snare / edge transient detector
    let snareSum = 0;
    const snareCount = Math.max(1, this.snareBinEnd - this.snareBinStart + 1);
    for (let i = this.snareBinStart; i <= this.snareBinEnd; i++) {
      snareSum += this.freqData[i] / 255;
    }
    this.prevRawSnare = this.rawSnare;
    this.rawSnare = snareSum / snareCount;
    this.avgSnare = this.avgSnare * 0.97 + this.rawSnare * 0.03;

    const snareRise = this.rawSnare - this.prevRawSnare;
    const elapsedSinceSnare = this.lastSnareTime < 0 ? 99 : clockSeconds - this.lastSnareTime;
    if (
      this.rawSnare > Math.max(0.18, this.avgSnare * 1.45) &&
      snareRise > 0.028 &&
      elapsedSinceSnare >= this.snareCooldown
    ) {
      this.isSnare = true;
      this.snarePulse = 1.0;
      this.lastSnareTime = clockSeconds;
    } else {
      this.snarePulse *= Math.exp(-dt * 11.0);
    }
  }
}
