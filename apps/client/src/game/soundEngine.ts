import type { TankClass } from '@irongrid/shared';

// 100% procedural Web Audio API sound effects (0 KB external audio assets, WoTB feel!)
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private muted = false;
  private engineOsc: OscillatorNode | null = null;
  private engineSubOsc: OscillatorNode | null = null;
  private engineGain: GainNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private trackNoiseGain: GainNode | null = null;
  private trackNoiseSrc: AudioBufferSourceNode | null = null;

  public unlock(): void {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        this.ctx = new AudioCtx();
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
  }

  public setMuted(m: boolean): void {
    this.muted = m;
    if (this.ctx) {
      const now = this.ctx.currentTime;
      if (this.engineGain) this.engineGain.gain.setTargetAtTime(m ? 0 : 0.02, now, 0.08);
      if (this.trackNoiseGain) this.trackNoiseGain.gain.setTargetAtTime(0, now, 0.08);
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public updateEngine(
    speedRatio: number,
    turning: boolean,
    tankClass: TankClass = 'medium',
    tracksBroken = false
  ): void {
    if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
    if (!this.engineOsc || !this.engineGain || !this.engineFilter || !this.engineSubOsc) {
      const osc = this.ctx.createOscillator();
      const sub = this.ctx.createOscillator();
      const filter = this.ctx.createBiquadFilter();
      const gain = this.ctx.createGain();
      osc.type = 'sawtooth';
      sub.type = 'triangle';
      osc.frequency.value = 34;
      sub.frequency.value = 18;
      filter.type = 'lowpass';
      filter.frequency.value = 120;
      filter.Q.value = 2.2;
      gain.gain.value = 0.018;
      osc.connect(filter);
      sub.connect(filter);
      filter.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start();
      sub.start();
      this.engineOsc = osc;
      this.engineSubOsc = sub;
      this.engineFilter = filter;
      this.engineGain = gain;

      // Subtle rhythmic steel track clatter loop
      const sr = this.ctx.sampleRate;
      const buf = this.ctx.createBuffer(1, sr * 1, sr);
      const ch = buf.getChannelData(0);
      for (let i = 0; i < ch.length; i++) {
        const pulse = Math.sin((i / sr) * Math.PI * 2 * 14) > 0.65 ? 1 : 0.18;
        ch[i] = (Math.random() * 2 - 1) * pulse;
      }
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 340;
      bp.Q.value = 1.6;
      const tGain = this.ctx.createGain();
      tGain.gain.value = 0;
      src.connect(bp);
      bp.connect(tGain);
      tGain.connect(this.ctx.destination);
      src.start();
      this.trackNoiseSrc = src;
      this.trackNoiseGain = tGain;
    }

    const now = this.ctx.currentTime;
    const baseHz =
      tankClass === 'heavy' ? 28 : tankClass === 'light' ? 46 : tankClass === 'td' ? 34 : 36;
    const active = tracksBroken ? 0 : Math.min(1, Math.max(speedRatio, turning ? 0.35 : 0));

    this.engineOsc.frequency.setTargetAtTime(baseHz + active * 36, now, 0.1);
    this.engineSubOsc.frequency.setTargetAtTime((baseHz + active * 36) * 0.5, now, 0.1);
    this.engineFilter.frequency.setTargetAtTime(95 + active * 170, now, 0.12);
    this.engineGain.gain.setTargetAtTime(0.016 + active * 0.028, now, 0.12);

    if (this.trackNoiseGain) {
      this.trackNoiseGain.gain.setTargetAtTime(active > 0.08 ? active * 0.026 : 0, now, 0.1);
    }
  }

  public stopEngine(): void {
    for (const node of [this.engineOsc, this.engineSubOsc, this.trackNoiseSrc]) {
      if (node) {
        try {
          node.stop();
          node.disconnect();
        } catch {
          // ignore
        }
      }
    }
    this.engineOsc = null;
    this.engineSubOsc = null;
    this.engineGain = null;
    this.engineFilter = null;
    this.trackNoiseSrc = null;
    this.trackNoiseGain = null;
  }

  public playCannonFire(volume = 0.38, tankClass: TankClass = 'medium'): void {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime;

    const isHeavy = tankClass === 'heavy';
    const isTd = tankClass === 'td';
    const isLight = tankClass === 'light';

    // Sub-bass cannon chest thump
    const osc = this.ctx.createOscillator();
    const oscGain = this.ctx.createGain();
    osc.type = isLight ? 'triangle' : 'sine';
    osc.frequency.setValueAtTime(isHeavy ? 115 : isTd ? 175 : isLight ? 230 : 145, now);
    osc.frequency.exponentialRampToValueAtTime(isHeavy ? 20 : isLight ? 48 : 26, now + (isHeavy ? 0.42 : 0.28));
    oscGain.gain.setValueAtTime(volume * (isHeavy ? 1.25 : isLight ? 0.72 : 1.0), now);
    oscGain.gain.exponentialRampToValueAtTime(0.001, now + (isHeavy ? 0.46 : 0.32));
    osc.connect(oscGain);
    oscGain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.48);

    // High-pressure muzzle crack + echo
    this.playNoiseBurst(
      isHeavy ? 0.42 : isLight ? 0.14 : 0.28,
      isTd ? 2200 : isHeavy ? 680 : isLight ? 1600 : 1050,
      volume * (isHeavy ? 0.95 : 0.75)
    );

    // Subtle metallic breech / shell casing ring (for own tank)
    if (volume >= 0.3 && !isLight) {
      const clink = this.ctx.createOscillator();
      const cGain = this.ctx.createGain();
      clink.type = 'triangle';
      clink.frequency.setValueAtTime(1180, now + 0.22);
      clink.frequency.exponentialRampToValueAtTime(760, now + 0.36);
      cGain.gain.setValueAtTime(0.0001, now);
      cGain.gain.setValueAtTime(0.06, now + 0.22);
      cGain.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
      clink.connect(cGain);
      cGain.connect(this.ctx.destination);
      clink.start(now + 0.21);
      clink.stop(now + 0.39);
    }
  }

  public playRocketLaunch(volume = 0.24): void {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(190, now);
    osc.frequency.exponentialRampToValueAtTime(560, now + 0.2);
    gain.gain.setValueAtTime(volume * 0.55, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.26);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.28);

    this.playNoiseBurst(0.28, 2800, volume * 1.05);
  }

  public playRicochet(): void {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime;

    // Iconic metallic whining ricochet!
    const osc = this.ctx.createOscillator();
    const osc2 = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc2.type = 'sine';
    osc.frequency.setValueAtTime(2650, now);
    osc.frequency.exponentialRampToValueAtTime(680, now + 0.38);
    osc2.frequency.setValueAtTime(3800, now);
    osc2.frequency.exponentialRampToValueAtTime(1020, now + 0.34);

    gain.gain.setValueAtTime(0.24, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.4);

    osc.connect(gain);
    osc2.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc2.start(now);
    osc.stop(now + 0.42);
    osc2.stop(now + 0.42);
  }

  public playNonPen(): void {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime;

    // Heavy dull steel impact thud
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(210, now);
    osc.frequency.exponentialRampToValueAtTime(62, now + 0.18);
    gain.gain.setValueAtTime(0.19, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.22);
  }

  public playPenetration(critical: boolean): void {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime;

    // Armor crunch + internal detonation
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(critical ? 460 : 320, now);
    osc.frequency.exponentialRampToValueAtTime(48, now + 0.26);
    gain.gain.setValueAtTime(critical ? 0.3 : 0.22, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.3);

    this.playNoiseBurst(0.18, 1750, critical ? 0.28 : 0.18);
  }

  public playModuleBroken(isTracks: boolean): void {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime;

    // Heavy mechanical snap/crunch
    this.playNoiseBurst(0.22, isTracks ? 900 : 1400, 0.28);

    // Urgent WoTB-style warning double-beep
    const freqs = isTracks ? [520, 390] : [680, 520];
    freqs.forEach((f, idx) => {
      const start = now + idx * 0.13;
      const osc = this.ctx!.createOscillator();
      const gain = this.ctx!.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(f, start);
      gain.gain.setValueAtTime(0.13, start);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.11);
      osc.connect(gain);
      gain.connect(this.ctx!.destination);
      osc.start(start);
      osc.stop(start + 0.12);
    });
  }

  public playExplosion(): void {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime;

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(105, now);
    osc.frequency.exponentialRampToValueAtTime(18, now + 0.78);
    gain.gain.setValueAtTime(0.48, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.85);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.86);

    this.playNoiseBurst(0.75, 480, 0.38);
  }

  public playReloadReady(): void {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime;
    // Mechanical breech lock clack + ready tone
    this.playNoiseBurst(0.045, 2200, 0.12);

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(580, now + 0.03);
    osc.frequency.setValueAtTime(880, now + 0.085);
    gain.gain.setValueAtTime(0.12, now + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.17);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now + 0.03);
    osc.stop(now + 0.18);
  }

  public playRepair(): void {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(440, now);
    osc.frequency.exponentialRampToValueAtTime(1040, now + 0.22);
    gain.gain.setValueAtTime(0.16, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.26);
  }

  public playZoomToggle(entering: boolean): void {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(entering ? 760 : 520, now);
    osc.frequency.exponentialRampToValueAtTime(entering ? 1120 : 380, now + 0.06);
    gain.gain.setValueAtTime(0.07, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.07);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.08);
  }

  public playFlagCaptured(): void {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime;
    [523.25, 659.25, 783.99].forEach((freq, i) => {
      const start = now + i * 0.09;
      const osc = this.ctx!.createOscillator();
      const gain = this.ctx!.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.14, start);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.22);
      osc.connect(gain);
      gain.connect(this.ctx!.destination);
      osc.start(start);
      osc.stop(start + 0.24);
    });
  }

  public playCountdownTick(isStartHorn = false): void {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime;
    if (isStartHorn) {
      // Deep heroic brass battle horn on "¡FUEGO!"
      [196, 293.66, 392].forEach((freq) => {
        const osc = this.ctx!.createOscillator();
        const gain = this.ctx!.createGain();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(freq, now);
        const filter = this.ctx!.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.value = 920;
        gain.gain.setValueAtTime(0.08, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.55);
        osc.connect(filter);
        filter.connect(gain);
        gain.connect(this.ctx!.destination);
        osc.start(now);
        osc.stop(now + 0.58);
      });
    } else {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(660, now);
      gain.gain.setValueAtTime(0.09, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + 0.12);
    }
  }

  public playMatchResult(outcome: 'win' | 'loss' | 'draw'): void {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime;
    const notes =
      outcome === 'win'
        ? [392, 493.88, 587.33, 783.99]
        : outcome === 'loss'
          ? [329.63, 293.66, 261.63, 220]
          : [440, 440, 523.25];
    notes.forEach((freq, i) => {
      const start = now + i * 0.13;
      const osc = this.ctx!.createOscillator();
      const gain = this.ctx!.createGain();
      osc.type = outcome === 'win' ? 'triangle' : 'sawtooth';
      const filter = this.ctx!.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = outcome === 'win' ? 1800 : 750;
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.11, start);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.36);
      osc.connect(filter);
      filter.connect(gain);
      gain.connect(this.ctx!.destination);
      osc.start(start);
      osc.stop(start + 0.38);
    });
  }

  private playNoiseBurst(duration: number, cutoffHz: number, volume: number): void {
    if (!this.ctx) return;
    const sampleRate = this.ctx.sampleRate;
    const length = Math.floor(sampleRate * duration);
    const buffer = this.ctx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / length, 1.5);
    }

    const src = this.ctx.createBufferSource();
    src.buffer = buffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = cutoffHz;

    const gain = this.ctx.createGain();
    gain.gain.value = volume;

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.ctx.destination);
    src.start();
  }
}
