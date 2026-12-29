class SoundEngine {
  constructor() {
    this.ctx = null;
    this.muted = false;
  }

  ensureCtx() {
    if (!this.ctx && typeof window !== "undefined") {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) {
        this.ctx = new AudioCtx();
      }
    }
    if (this.ctx && this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  isMuted() {
    return this.muted;
  }

  toggleMute() {
    this.muted = !this.muted;
    if (!this.muted) this.ensureCtx();
  }

  tone(freq, endFreq, duration, type = "triangle", gainPeak = 0.14, delay = 0) {
    if (this.muted) return;
    const ctx = this.ensureCtx();
    if (!ctx) return;

    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (endFreq !== null) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + duration);
    }

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(gainPeak, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  click() {
    this.tone(520, 680, 0.055, "sine", 0.09);
  }

  timerTick(urgent = false) {
    this.tone(urgent ? 880 : 620, urgent ? 740 : 520, 0.06, "square", urgent ? 0.07 : 0.04);
  }

  ballRelease() {
    this.tone(340, 160, 0.14, "sine", 0.08);
  }

  batHit(power = 1) {
    this.tone(190 * power, 85, 0.11, "triangle", 0.22);
  }

  boundaryCheer(isMax = false) {
    this.tone(440, 660, 0.18, "triangle", 0.12, 0.04);
    this.tone(554, 880, 0.22, "triangle", 0.12, 0.11);
    if (isMax) {
      this.tone(659, 1046, 0.28, "sine", 0.14, 0.18);
    }
  }

  wicketClatter() {
    this.tone(240, 95, 0.1, "sawtooth", 0.16, 0);
    this.tone(190, 75, 0.12, "sawtooth", 0.15, 0.07);
    this.tone(145, 60, 0.15, "sawtooth", 0.14, 0.14);
  }

  matchResult(won) {
    if (won) {
      this.tone(523.25, 523.25, 0.14, "triangle", 0.14, 0);
      this.tone(659.25, 659.25, 0.14, "triangle", 0.14, 0.14);
      this.tone(783.99, 1046.5, 0.32, "triangle", 0.16, 0.28);
    } else {
      this.tone(392, 349, 0.18, "sine", 0.12, 0);
      this.tone(329, 246, 0.28, "sine", 0.12, 0.18);
    }
  }
}

export const sound = new SoundEngine();