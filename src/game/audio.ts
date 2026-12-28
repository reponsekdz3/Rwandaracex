/**
 * Procedural Web Audio sound engine for Rwanda Racing X.
 * Engine harmonics, nitro whoosh, drift screech, rain ambience, thunder cracks, and footsteps.
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private engineOsc: OscillatorNode | null = null;
  private engineSub: OscillatorNode | null = null;
  private engineGain: GainNode | null = null;
  private nitroGain: GainNode | null = null;
  private driftGain: GainNode | null = null;
  private rainGain: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private muted = false;
  private unlocked = false;

  constructor(initialMuted = false) {
    this.muted = initialMuted;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    if (muted) {
      this.engineGain?.gain.setTargetAtTime(0, now, 0.05);
      this.nitroGain?.gain.setTargetAtTime(0, now, 0.05);
      this.driftGain?.gain.setTargetAtTime(0, now, 0.05);
      this.rainGain?.gain.setTargetAtTime(0, now, 0.08);
    }
  }

  unlock(): void {
    if (this.unlocked) return;
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      this.ctx = ctx;

      // Engine harmonic sawtooth + sub triangle
      const osc = ctx.createOscillator();
      const sub = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      sub.type = 'triangle';
      osc.frequency.value = 65;
      sub.frequency.value = 32.5;
      filter.type = 'lowpass';
      filter.frequency.value = 460;
      gain.gain.value = 0;
      osc.connect(filter);
      sub.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      sub.start();

      // Shared filtered white noise buffer
      const buf = ctx.createBuffer(1, ctx.sampleRate * 2.0, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
      this.noiseBuf = buf;

      // Nitro whoosh
      const nitroSrc = ctx.createBufferSource();
      nitroSrc.buffer = buf;
      nitroSrc.loop = true;
      const nitroFilter = ctx.createBiquadFilter();
      nitroFilter.type = 'bandpass';
      nitroFilter.frequency.value = 1100;
      nitroFilter.Q.value = 1.4;
      const nitroGain = ctx.createGain();
      nitroGain.gain.value = 0;
      nitroSrc.connect(nitroFilter);
      nitroFilter.connect(nitroGain);
      nitroGain.connect(ctx.destination);
      nitroSrc.start();

      // Drift tire screech
      const driftSrc = ctx.createBufferSource();
      driftSrc.buffer = buf;
      driftSrc.loop = true;
      const driftFilter = ctx.createBiquadFilter();
      driftFilter.type = 'bandpass';
      driftFilter.frequency.value = 1750;
      driftFilter.Q.value = 6;
      const driftGain = ctx.createGain();
      driftGain.gain.value = 0;
      driftSrc.connect(driftFilter);
      driftFilter.connect(driftGain);
      driftGain.connect(ctx.destination);
      driftSrc.start();

      // Rain / monsoon ambient hiss
      const rainSrc = ctx.createBufferSource();
      rainSrc.buffer = buf;
      rainSrc.loop = true;
      const rainFilter = ctx.createBiquadFilter();
      rainFilter.type = 'lowpass';
      rainFilter.frequency.value = 2400;
      const rainGain = ctx.createGain();
      rainGain.gain.value = 0;
      rainSrc.connect(rainFilter);
      rainFilter.connect(rainGain);
      rainGain.connect(ctx.destination);
      rainSrc.start();

      this.engineOsc = osc;
      this.engineSub = sub;
      this.engineGain = gain;
      this.nitroGain = nitroGain;
      this.driftGain = driftGain;
      this.rainGain = rainGain;
      this.unlocked = true;
    } catch {
      // Audio unavailable
    }
  }

  updateContinuous(
    active: boolean,
    isCar: boolean,
    speedKmh: number,
    rpmRatio: number,
    isBoosting: boolean,
    isDrifting: boolean,
    rainLevel = 0
  ): void {
    if (!this.ctx || !this.engineOsc || !this.engineSub || !this.engineGain) return;
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    const now = this.ctx.currentTime;
    this.rainGain?.gain.setTargetAtTime(this.muted || !active ? 0 : rainLevel * 0.045, now, 0.25);
    if (!active || this.muted || !isCar) {
      this.engineGain.gain.setTargetAtTime(0, now, 0.08);
      this.nitroGain?.gain.setTargetAtTime(0, now, 0.06);
      this.driftGain?.gain.setTargetAtTime(0, now, 0.06);
      return;
    }
    const baseFreq = 58 + rpmRatio * 155 + Math.min(88, speedKmh * 0.28);
    this.engineOsc.frequency.setTargetAtTime(baseFreq, now, 0.04);
    this.engineSub.frequency.setTargetAtTime(baseFreq * 0.5, now, 0.04);
    this.engineGain.gain.setTargetAtTime(isBoosting ? 0.095 : 0.045 + rpmRatio * 0.032, now, 0.06);
    this.nitroGain?.gain.setTargetAtTime(isBoosting ? 0.085 : 0, now, 0.05);
    this.driftGain?.gain.setTargetAtTime(isDrifting ? 0.055 : 0, now, 0.05);
  }

  playThunder(): void {
    if (this.muted || !this.ctx || !this.noiseBuf) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(220, now);
    filter.frequency.exponentialRampToValueAtTime(60, now + 1.8);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.24, now + 0.08);
    g.gain.exponentialRampToValueAtTime(0.001, now + 2.2);
    src.connect(filter);
    filter.connect(g);
    g.connect(this.ctx.destination);
    src.start(now);
    src.stop(now + 2.3);
  }

  playFootstep(climbing: boolean): void {
    if (this.muted || !this.ctx) return;
    this.playTone(climbing ? 88 : 112, 0.055, 'sine', 0.045);
  }

  playTone(freq: number, duration = 0.14, type: OscillatorType = 'triangle', volume = 0.12): void {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    g.gain.setValueAtTime(volume, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + duration);
    osc.connect(g);
    g.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + duration);
  }

  playCollision(strength = 1): void {
    if (this.muted || !this.ctx) return;
    const vol = Math.min(0.22, 0.05 + strength * 0.015);
    this.playTone(95, 0.16, 'sawtooth', vol);
    this.playTone(55, 0.22, 'square', vol * 0.7);
  }

  playJump(): void {
    this.playTone(220, 0.1, 'sine', 0.08);
    setTimeout(() => this.playTone(340, 0.1, 'sine', 0.06), 40);
  }

  playCountdown(go: boolean): void {
    this.playTone(go ? 880 : 440, go ? 0.35 : 0.16, 'triangle', 0.14);
  }

  playChime(): void {
    this.playTone(523.25, 0.14, 'triangle', 0.12);
    setTimeout(() => this.playTone(659.25, 0.16, 'triangle', 0.12), 90);
    setTimeout(() => this.playTone(783.99, 0.26, 'triangle', 0.14), 180);
  }

  dispose(): void {
    try {
      this.ctx?.close();
    } catch {
      // ignore
    }
    this.ctx = null;
    this.unlocked = false;
  }
}
