const VICTORY_VOICE_URL =
  '/assets/aistudio/gojo-saying-_don_t-worry_-i_m-the-strongest._-made-with-Voicemod_7e7a6355.mp3';
const VICTORY_EXTRACT_URL = '/assets/aistudio/victory_extract.mp3';

/**
 * Clean, speaker-safe layered tactical shooter Web Audio engine.
 * Designed specifically for mobile, tablet, and laptop speakers as well as headphones:
 * - True 24 dB/oct Butterworth high-pass at 145 Hz removes sub-bass excursion energy
 *   that makes small speakers mechanically "burp" or rattle.
 * - Single transparent soft-knee compressor (no harsh brickwall limiter modulation or waveshaper mud).
 * - DC-blocked, band-limited noise buffer & non-normalized short canyon convolution reverb.
 * - Strict voice throttling & smooth attack ramps on every transient.
 */
export class TacticalAudio {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private hp1: BiquadFilterNode | null = null;
  private hp2: BiquadFilterNode | null = null;
  private lowShelf: BiquadFilterNode | null = null;
  private lowpass: BiquadFilterNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private reverbNode: ConvolverNode | null = null;
  private reverbSend: GainNode | null = null;
  private reverbHp: BiquadFilterNode | null = null;
  private reverbLp: BiquadFilterNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private muted = false;
  private sfxVolume = 1;
  private winSoundVolume = 0.75;
  private victoryVoice: HTMLAudioElement | null = null;
  private extractAudio: HTMLAudioElement | null = null;
  private extractFadeTimer: number | null = null;
  private rotorNodes: { gain: GainNode; src: AudioBufferSourceNode; lfo: OscillatorNode; lfoGain: GainNode; filter: BiquadFilterNode } | null = null;
  private introNodes: Array<{ stop?: () => void; disconnect: () => void }> = [];
  private lastEnemyGunshotMs = 0;
  private lastAnyGunshotMs = 0;
  private lastFootstepMs = 0;

  private readonly masterLevel = 0.42;

  public unlock(): void {
    if (!this.victoryVoice && typeof Audio !== 'undefined') {
      try {
        const el = new Audio(VICTORY_VOICE_URL);
        el.preload = 'auto';
        el.volume = Math.max(0, Math.min(1, this.winSoundVolume));
        el.load();
        this.victoryVoice = el;
      } catch {
        // Ignore unsupported environments
      }
    }
    if (!this.extractAudio && typeof Audio !== 'undefined') {
      try {
        const ex = new Audio(VICTORY_EXTRACT_URL);
        ex.preload = 'auto';
        ex.volume = Math.max(0, Math.min(1, this.winSoundVolume));
        ex.load();
        this.extractAudio = ex;
      } catch {
        // Ignore unsupported environments
      }
    }
    if (this.ctx) {
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return;
    }
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    this.ctx = ctx;

    // Master speaker-safe chain:
    // masterGain -> hp1 (145Hz) -> hp2 (145Hz) [24dB/oct Butterworth] -> lowShelf (-3dB @ 240Hz)
    //   -> lowpass (10.5kHz) -> gentle glue compressor -> destination
    const hp1 = ctx.createBiquadFilter();
    hp1.type = 'highpass';
    hp1.frequency.setValueAtTime(145, ctx.currentTime);
    hp1.Q.setValueAtTime(0.541, ctx.currentTime);

    const hp2 = ctx.createBiquadFilter();
    hp2.type = 'highpass';
    hp2.frequency.setValueAtTime(145, ctx.currentTime);
    hp2.Q.setValueAtTime(1.307, ctx.currentTime);

    const lowShelf = ctx.createBiquadFilter();
    lowShelf.type = 'lowshelf';
    lowShelf.frequency.setValueAtTime(240, ctx.currentTime);
    lowShelf.gain.setValueAtTime(-3.0, ctx.currentTime);

    const lowpass = ctx.createBiquadFilter();
    lowpass.type = 'lowpass';
    lowpass.frequency.setValueAtTime(10500, ctx.currentTime);
    lowpass.Q.setValueAtTime(0.707, ctx.currentTime);

    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.setValueAtTime(-14, ctx.currentTime);
    compressor.knee.setValueAtTime(24, ctx.currentTime);
    compressor.ratio.setValueAtTime(3.0, ctx.currentTime);
    compressor.attack.setValueAtTime(0.008, ctx.currentTime);
    compressor.release.setValueAtTime(0.18, ctx.currentTime);

    const masterGain = ctx.createGain();
    masterGain.gain.setValueAtTime(
      this.muted ? 0 : this.masterLevel * this.sfxVolume,
      ctx.currentTime
    );

    masterGain.connect(hp1);
    hp1.connect(hp2);
    hp2.connect(lowShelf);
    lowShelf.connect(lowpass);
    lowpass.connect(compressor);
    compressor.connect(ctx.destination);

    this.masterGain = masterGain;
    this.hp1 = hp1;
    this.hp2 = hp2;
    this.lowShelf = lowShelf;
    this.lowpass = lowpass;
    this.compressor = compressor;

    // Clean short desert slapback reverb (normalize = false so Web Audio never boosts tail RMS!)
    const reverb = ctx.createConvolver();
    reverb.normalize = false;
    reverb.buffer = this.buildCanyonImpulse(ctx);

    const reverbSend = ctx.createGain();
    reverbSend.gain.setValueAtTime(0.14, ctx.currentTime);

    const reverbHp = ctx.createBiquadFilter();
    reverbHp.type = 'highpass';
    reverbHp.frequency.setValueAtTime(480, ctx.currentTime);

    const reverbLp = ctx.createBiquadFilter();
    reverbLp.type = 'lowpass';
    reverbLp.frequency.setValueAtTime(2800, ctx.currentTime);

    reverbSend.connect(reverbHp);
    reverbHp.connect(reverbLp);
    reverbLp.connect(reverb);
    reverb.connect(masterGain);

    this.reverbNode = reverb;
    this.reverbSend = reverbSend;
    this.reverbHp = reverbHp;
    this.reverbLp = reverbLp;
    this.buildNoiseBuffer();
  }

  private buildCanyonImpulse(ctx: AudioContext): AudioBuffer {
    const duration = 0.52;
    const len = Math.floor(ctx.sampleRate * duration);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buf.getChannelData(ch);
      let prev = 0;
      for (let i = 0; i < len; i++) {
        const t = i / len;
        // Smooth Gaussian slapbacks instead of hard step clicks
        const slap1 = Math.exp(-Math.pow((t - 0.14) / 0.028, 2)) * 0.42;
        const slap2 = Math.exp(-Math.pow((t - 0.28) / 0.04, 2)) * 0.2;
        const fadeIn = Math.min(1, i / 128);
        const env = fadeIn * (Math.pow(1 - t, 3.2) + slap1 * (1 - t) + slap2 * (1 - t));
        const white = Math.random() * 2 - 1;
        // Gentle 1-pole high-pass removes DC offset & low mud inside the impulse
        const hp = white - prev * 0.85;
        prev = white;
        data[i] = hp * env * 0.055;
      }
    }
    return buf;
  }

  private buildNoiseBuffer(): void {
    if (!this.ctx) return;
    const len = Math.floor(this.ctx.sampleRate * 1.4);
    const buffer = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    // Warm, DC-blocked, band-balanced noise with zero low-frequency wander
    let lp = 0;
    let dcPrevIn = 0;
    let dcPrevOut = 0;
    let peak = 0.001;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      lp = 0.72 * lp + 0.28 * white;
      const mixed = white * 0.62 + lp * 0.38;
      // DC blocker (~55Hz corner) guarantees zero offset clicks or rumble drift
      const dcOut = mixed - dcPrevIn + 0.992 * dcPrevOut;
      dcPrevIn = mixed;
      dcPrevOut = dcOut;
      // Smooth loop ends so looping sources never click at wraparound
      const edge = Math.min(1, i / 256, (len - 1 - i) / 256);
      data[i] = dcOut * edge;
      const abs = Math.abs(data[i]);
      if (abs > peak) peak = abs;
    }
    const norm = 0.7 / peak;
    for (let i = 0; i < len; i++) {
      data[i] *= norm;
    }
    this.noiseBuffer = buffer;
  }

  public setMuted(m: boolean): void {
    this.muted = m;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(
        m ? 0 : this.masterLevel * this.sfxVolume,
        this.ctx.currentTime,
        0.015
      );
    }
    if (m) {
      this.stopVictoryVoice();
      this.stopJeepIntro();
      this.stopExtractionMusic();
      this.stopHelicopterRotor();
    }
  }

  public setSfxVolume(vol: number): void {
    const clean = Math.max(0, Math.min(1, Number.isFinite(vol) ? vol : 1));
    this.sfxVolume = clean;
    if (this.masterGain && this.ctx && !this.muted) {
      this.masterGain.gain.setTargetAtTime(this.masterLevel * clean, this.ctx.currentTime, 0.015);
    }
  }

  public setWinSoundVolume(vol: number): void {
    const clean = Math.max(0, Math.min(1, Number.isFinite(vol) ? vol : 0.75));
    this.winSoundVolume = clean;
    if (this.victoryVoice) {
      try {
        this.victoryVoice.volume = clean;
      } catch {
        // Ignore unsupported volume mutation
      }
    }
    if (this.extractAudio) {
      try {
        this.extractAudio.volume = clean;
      } catch {
        // Ignore unsupported volume mutation
      }
    }
  }

  public previewSfx(vol?: number): void {
    if (typeof vol === 'number') this.setSfxVolume(vol);
    this.unlock();
    if (!this.ready() || !this.ctx || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    this.scheduleMetalClick(now, 1480, 620, 0.045, 0.16, 'triangle');
    this.scheduleNoiseBurst(now + 0.01, 0.06, 2100, 760, 1.8, 0.18, 'bandpass', 0.1);
  }

  public previewWinSound(vol?: number): void {
    if (typeof vol === 'number') this.setWinSoundVolume(vol);
    this.unlock();
    if (this.muted || this.winSoundVolume <= 0.001) return;
    this.stopVictoryVoice();
    this.playOutcome(true);
  }

  public stopJeepIntro(): void {
    for (let i = 0; i < this.introNodes.length; i++) {
      const n = this.introNodes[i];
      try {
        n.stop?.();
      } catch {
        // Ignore already-stopped nodes
      }
      try {
        n.disconnect();
      } catch {
        // Ignore disconnect errors
      }
    }
    this.introNodes = [];
  }

  /**
   * Clean 4.2s desert jeep insertion audio tuned above micro-speaker bottom-out frequencies:
   * crisp diesel engine harmonic -> gravel drift -> brake hiss -> door latch clunk.
   */
  public playJeepIntro(): void {
    this.stopJeepIntro();
    if (!this.ready() || !this.ctx || !this.noiseBuffer || !this.masterGain) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    const track = <T extends { stop?: () => void; disconnect: () => void }>(node: T): T => {
      this.introNodes.push(node);
      return node;
    };

    const engGain = track(ctx.createGain());
    engGain.gain.setValueAtTime(0.0001, now);
    engGain.gain.linearRampToValueAtTime(0.08, now + 0.38);
    engGain.gain.linearRampToValueAtTime(0.11, now + 1.65);
    engGain.gain.linearRampToValueAtTime(0.07, now + 2.65);
    engGain.gain.linearRampToValueAtTime(0.03, now + 3.15);
    engGain.gain.exponentialRampToValueAtTime(0.0005, now + 4.15);

    // Wide non-resonant bandpass keeps diesel growl punchy on small speakers without buzzing
    const engFilter = track(ctx.createBiquadFilter());
    engFilter.type = 'bandpass';
    engFilter.frequency.setValueAtTime(340, now);
    engFilter.frequency.exponentialRampToValueAtTime(580, now + 1.55);
    engFilter.frequency.exponentialRampToValueAtTime(410, now + 2.45);
    engFilter.frequency.exponentialRampToValueAtTime(260, now + 3.6);
    engFilter.Q.setValueAtTime(0.65, now);
    engFilter.connect(engGain);
    engGain.connect(this.masterGain);

    const engA = track(ctx.createOscillator());
    engA.type = 'triangle';
    engA.frequency.setValueAtTime(118, now);
    engA.frequency.exponentialRampToValueAtTime(178, now + 1.5);
    engA.frequency.exponentialRampToValueAtTime(142, now + 2.35);
    engA.frequency.exponentialRampToValueAtTime(112, now + 3.5);
    engA.connect(engFilter);
    engA.start(now);
    engA.stop(now + 4.2);

    const engB = track(ctx.createOscillator());
    engB.type = 'sawtooth';
    engB.frequency.setValueAtTime(177, now);
    engB.frequency.exponentialRampToValueAtTime(267, now + 1.5);
    engB.frequency.exponentialRampToValueAtTime(213, now + 2.35);
    engB.frequency.exponentialRampToValueAtTime(168, now + 3.5);
    const engBGain = track(ctx.createGain());
    engBGain.gain.setValueAtTime(0.35, now);
    engB.connect(engBGain).connect(engFilter);
    engB.start(now);
    engB.stop(now + 4.2);

    const roar = track(ctx.createBufferSource());
    roar.buffer = this.noiseBuffer;
    roar.loop = true;
    const roarFilter = track(ctx.createBiquadFilter());
    roarFilter.type = 'bandpass';
    roarFilter.frequency.setValueAtTime(460, now);
    roarFilter.frequency.exponentialRampToValueAtTime(880, now + 1.7);
    roarFilter.frequency.exponentialRampToValueAtTime(340, now + 3.0);
    roarFilter.Q.setValueAtTime(0.75, now);
    const roarGain = track(ctx.createGain());
    roarGain.gain.setValueAtTime(0.0001, now);
    roarGain.gain.linearRampToValueAtTime(0.08, now + 0.5);
    roarGain.gain.linearRampToValueAtTime(0.11, now + 1.75);
    roarGain.gain.exponentialRampToValueAtTime(0.0005, now + 3.2);
    roar.connect(roarFilter);
    roarFilter.connect(roarGain);
    roarGain.connect(this.masterGain);
    roar.start(now);
    roar.stop(now + 3.25);

    const driftStart = now + 1.8;
    const skid = track(ctx.createBufferSource());
    skid.buffer = this.noiseBuffer;
    skid.loop = true;
    const skidFilter = track(ctx.createBiquadFilter());
    skidFilter.type = 'bandpass';
    skidFilter.frequency.setValueAtTime(1520, driftStart);
    skidFilter.frequency.exponentialRampToValueAtTime(920, driftStart + 1.15);
    skidFilter.Q.setValueAtTime(2.4, driftStart);
    const skidGain = track(ctx.createGain());
    skidGain.gain.setValueAtTime(0.0001, driftStart);
    skidGain.gain.linearRampToValueAtTime(0.18, driftStart + 0.14);
    skidGain.gain.linearRampToValueAtTime(0.14, driftStart + 0.78);
    skidGain.gain.exponentialRampToValueAtTime(0.0005, driftStart + 1.25);
    skid.connect(skidFilter);
    skidFilter.connect(skidGain);
    skidGain.connect(this.masterGain);
    skid.start(driftStart);
    skid.stop(driftStart + 1.3);

    const gravel = track(ctx.createBufferSource());
    gravel.buffer = this.noiseBuffer;
    gravel.loop = true;
    const gFilter = track(ctx.createBiquadFilter());
    gFilter.type = 'highpass';
    gFilter.frequency.setValueAtTime(1850, driftStart);
    const gGain = track(ctx.createGain());
    gGain.gain.setValueAtTime(0.0001, driftStart);
    gGain.gain.linearRampToValueAtTime(0.1, driftStart + 0.16);
    gGain.gain.exponentialRampToValueAtTime(0.0005, driftStart + 1.18);
    gravel.connect(gFilter);
    gFilter.connect(gGain);
    gGain.connect(this.masterGain);
    gravel.start(driftStart);
    gravel.stop(driftStart + 1.22);

    this.scheduleMetalClick(now + 3.05, 420, 160, 0.08, 0.18, 'triangle');
    this.scheduleNoiseBurst(now + 3.05, 0.06, 1450, 480, 1.6, 0.13, 'bandpass');
    this.scheduleMetalClick(now + 3.45, 210, 118, 0.11, 0.2, 'triangle');
    this.scheduleNoiseBurst(now + 3.45, 0.09, 780, 310, 1.1, 0.15, 'bandpass');
  }

  public stopVictoryVoice(): void {
    if (!this.victoryVoice) return;
    try {
      this.victoryVoice.pause();
      this.victoryVoice.currentTime = 0;
    } catch {
      // Ignore media errors
    }
  }

  public playExtractionMusic(): void {
    if (this.extractFadeTimer !== null) {
      window.clearInterval(this.extractFadeTimer);
      this.extractFadeTimer = null;
    }
    if (this.muted || this.winSoundVolume <= 0.001) return;
    this.stopVictoryVoice();
    if (!this.extractAudio && typeof Audio !== 'undefined') {
      try {
        const ex = new Audio(VICTORY_EXTRACT_URL);
        ex.preload = 'auto';
        this.extractAudio = ex;
      } catch {
        return;
      }
    }
    if (!this.extractAudio) return;
    try {
      this.extractAudio.volume = Math.max(0, Math.min(1, this.winSoundVolume));
      this.extractAudio.currentTime = 0;
      const p = this.extractAudio.play();
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } catch {
      // Ignore autoplay errors
    }
  }

  /** Returns live media playback time (seconds) for frame-exact beat-drop sync, or null if not actively advancing. */
  public getExtractionMusicTime(): number | null {
    const el = this.extractAudio;
    if (!el || el.paused || el.ended) return null;
    return Number.isFinite(el.currentTime) ? el.currentTime : null;
  }

  public stopExtractionMusic(): void {
    if (this.extractFadeTimer !== null) {
      window.clearInterval(this.extractFadeTimer);
      this.extractFadeTimer = null;
    }
    if (!this.extractAudio) return;
    try {
      this.extractAudio.pause();
      this.extractAudio.currentTime = 0;
    } catch {
      // Ignore media errors
    }
  }

  /** Softly starts speaker-safe helicopter rotor chop (bandpass-filtered air thump >= 160 Hz, zero bass burp). */
  public startHelicopterRotor(): void {
    this.stopHelicopterRotor();
    if (!this.ready() || !this.ctx || !this.noiseBuffer || !this.masterGain) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(240, now);
    filter.Q.setValueAtTime(1.15, now);

    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.setValueAtTime(11.5, now); // Authentic ~4-blade twin-turbine chop cadence

    const lfoGain = ctx.createGain();
    lfoGain.gain.setValueAtTime(0.055, now);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);

    src.connect(filter);
    filter.connect(gain);
    lfo.connect(lfoGain);
    lfoGain.connect(gain.gain);
    gain.connect(this.masterGain);

    src.start(now);
    lfo.start(now);
    this.rotorNodes = { gain, src, lfo, lfoGain, filter };
  }

  public updateHelicopterRotor(intensity: number): void {
    if (!this.rotorNodes || !this.ctx) return;
    const k = Math.max(0, Math.min(1, intensity));
    const now = this.ctx.currentTime;
    this.rotorNodes.gain.gain.setTargetAtTime(0.085 * k, now, 0.08);
    this.rotorNodes.lfoGain.gain.setTargetAtTime(0.06 * k, now, 0.08);
    this.rotorNodes.filter.frequency.setTargetAtTime(195 + 210 * k, now, 0.1);
  }

  public stopHelicopterRotor(): void {
    const r = this.rotorNodes;
    if (!r) return;
    this.rotorNodes = null;
    try {
      r.src.stop();
      r.lfo.stop();
    } catch {
      // Ignore already-stopped nodes
    }
    try {
      r.src.disconnect();
      r.lfo.disconnect();
      r.lfoGain.disconnect();
      r.filter.disconnect();
      r.gain.disconnect();
    } catch {
      // Ignore disconnect errors
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  private ready(): boolean {
    return (
      !this.muted &&
      this.ctx !== null &&
      this.masterGain !== null &&
      this.ctx.state === 'running' &&
      this.noiseBuffer !== null
    );
  }

  private connectOutput(node: AudioNode, wetAmount = 0): void {
    if (!this.masterGain) return;
    node.connect(this.masterGain);
    if (wetAmount > 0 && this.reverbSend && this.ctx) {
      const send = this.ctx.createGain();
      send.gain.setValueAtTime(Math.min(0.45, wetAmount), this.ctx.currentTime);
      node.connect(send);
      send.connect(this.reverbSend);
    }
  }

  /**
   * Clean, crisp 4-layer ballistic gunshot synthesis tuned for zero speaker burping:
   * - Tight upper-bass punch (>= 118 Hz) that hits hard without flapping small drivers.
   * - Supersonic crack + band-limited powder tail + mechanical bolt snap.
   * - Strict enemy/total polyphony throttling keeps dense firefights crystal clear.
   */
  public playGunshot(
    kind: boolean | 'smg' | 'rifle' | 'dmr' | 'sniper' = 'rifle',
    distanceFactor = 1
  ): void {
    if (!this.ready() || !this.ctx || !this.noiseBuffer || !this.masterGain) return;
    const nowMs = performance.now();
    const isPlayer = distanceFactor >= 0.99;
    // Prevent overlapping enemy bursts from stacking into mud/distortion
    if (!isPlayer && nowMs - this.lastEnemyGunshotMs < 90) return;
    if (nowMs - this.lastAnyGunshotMs < 42) return;
    if (!isPlayer) this.lastEnemyGunshotMs = nowMs;
    this.lastAnyGunshotMs = nowMs;

    const mode = typeof kind === 'boolean' ? (kind ? 'dmr' : 'rifle') : kind;
    const now = this.ctx.currentTime;
    const dist = Math.max(0.06, Math.min(1, distanceFactor));
    const baseGain = mode === 'sniper' ? 0.36 : mode === 'dmr' ? 0.28 : mode === 'smg' ? 0.17 : 0.22;
    const vol = dist * baseGain;
    const pitchVar = 0.95 + Math.random() * 0.1;
    const wet = mode === 'sniper' ? 0.32 : mode === 'dmr' ? 0.22 : mode === 'smg' ? 0.08 : 0.15;

    const bus = this.ctx.createGain();
    bus.gain.setValueAtTime(1.0, now);
    this.connectOutput(bus, wet * Math.min(1, dist + 0.15));

    // Layer 1: Tight upper-bass chest punch (stays cleanly in 118–290 Hz micro-speaker sweet spot)
    const bodyOsc = this.ctx.createOscillator();
    const bodyGain = this.ctx.createGain();
    bodyOsc.type = 'triangle';
    const startFreq = mode === 'sniper' ? 215 : mode === 'dmr' ? 235 : mode === 'smg' ? 290 : 255;
    const endFreq = mode === 'sniper' ? 118 : mode === 'dmr' ? 128 : mode === 'smg' ? 152 : 138;
    const bodyDecay = mode === 'sniper' ? 0.17 : mode === 'dmr' ? 0.11 : mode === 'smg' ? 0.055 : 0.075;
    bodyOsc.frequency.setValueAtTime(startFreq * pitchVar, now);
    bodyOsc.frequency.exponentialRampToValueAtTime(endFreq, now + bodyDecay);
    bodyGain.gain.setValueAtTime(0.0001, now);
    bodyGain.gain.linearRampToValueAtTime(vol * 0.62, now + 0.005);
    bodyGain.gain.exponentialRampToValueAtTime(0.0008, now + bodyDecay + 0.02);
    bodyOsc.connect(bodyGain).connect(bus);
    bodyOsc.start(now);
    bodyOsc.stop(now + bodyDecay + 0.03);

    // Layer 2: Crisp muzzle crack transient (high-mid snap with 4ms anti-click ramp)
    const crack = this.ctx.createBufferSource();
    crack.buffer = this.noiseBuffer;
    const crackFilter = this.ctx.createBiquadFilter();
    crackFilter.type = 'bandpass';
    const crackFreq = (mode === 'sniper' ? 1850 : mode === 'dmr' ? 2150 : mode === 'smg' ? 3000 : 2550) * pitchVar;
    crackFilter.frequency.setValueAtTime(crackFreq * (0.6 + dist * 0.4), now);
    crackFilter.Q.setValueAtTime(0.95, now);
    const crackGain = this.ctx.createGain();
    crackGain.gain.setValueAtTime(0.0001, now);
    crackGain.gain.linearRampToValueAtTime(vol * (0.68 + dist * 0.2), now + 0.004);
    crackGain.gain.exponentialRampToValueAtTime(0.0008, now + (mode === 'sniper' ? 0.065 : 0.038));
    crack.connect(crackFilter).connect(crackGain).connect(bus);
    crack.start(now);
    crack.stop(now + 0.08);

    // Layer 3: Band-passed powder blast tail (centered in 320–1650 Hz, zero sub-bass rumble)
    const roar = this.ctx.createBufferSource();
    roar.buffer = this.noiseBuffer;
    const roarFilter = this.ctx.createBiquadFilter();
    roarFilter.type = 'bandpass';
    const roarStart = (mode === 'sniper' ? 920 : mode === 'dmr' ? 1150 : mode === 'smg' ? 1650 : 1320) * (0.65 + dist * 0.35);
    const roarDecay = mode === 'sniper' ? 0.28 : mode === 'dmr' ? 0.17 : mode === 'smg' ? 0.085 : 0.12;
    roarFilter.frequency.setValueAtTime(roarStart * pitchVar, now);
    roarFilter.frequency.exponentialRampToValueAtTime(340, now + roarDecay);
    roarFilter.Q.setValueAtTime(0.65, now);
    const roarGain = this.ctx.createGain();
    roarGain.gain.setValueAtTime(0.0001, now);
    roarGain.gain.linearRampToValueAtTime(vol * 0.6, now + 0.006);
    roarGain.gain.exponentialRampToValueAtTime(0.0008, now + roarDecay);
    roar.connect(roarFilter).connect(roarGain).connect(bus);
    roar.start(now);
    roar.stop(now + roarDecay + 0.03);

    // Layer 4: Mechanical bolt/carrier click for close-up player weapon feel
    if (isPlayer) {
      this.scheduleMetalClick(now + 0.02, mode === 'smg' ? 2200 : 1600, 620, 0.025, vol * 0.14, 'triangle');
    }

    // Crisp bolt-action cycle for sniper rifle
    if (mode === 'sniper' && isPlayer) {
      this.scheduleNoiseBurst(now + 0.34, 0.11, 2150, 1200, 2.4, 0.11, 'bandpass', 0.1);
      this.scheduleMetalClick(now + 0.34, 640, 280, 0.06, 0.09);
      this.scheduleMetalClick(now + 0.52, 420, 165, 0.075, 0.12);
    }

    // Cleanly detach temporary bus node after tail finishes
    roar.onended = () => {
      try {
        bus.disconnect();
      } catch {
        // Ignore already-disconnected nodes
      }
    };
  }

  /** Tight tactical armor/flesh tick + crisp metallic headshot ping. */
  public playHitMarker(headshot: boolean): void {
    if (!this.ready() || !this.ctx || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    if (headshot) {
      this.scheduleMetalClick(now, 1980, 1180, 0.085, 0.18, 'triangle');
      this.scheduleMetalClick(now, 240, 128, 0.095, 0.18, 'sine');
      this.scheduleNoiseBurst(now, 0.04, 4000, 1800, 2.2, 0.13, 'bandpass', 0.08);
    } else {
      this.scheduleNoiseBurst(now, 0.026, 2600, 950, 2.0, 0.14, 'bandpass');
      this.scheduleMetalClick(now, 360, 165, 0.032, 0.1, 'triangle');
    }
  }

  public playKillCamStart(): void {
    if (!this.ready() || !this.ctx || !this.noiseBuffer || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(195, now);
    osc.frequency.exponentialRampToValueAtTime(118, now + 0.62);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.22, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.72);
    osc.connect(gain);
    this.connectOutput(gain, 0.22);
    osc.start(now);
    osc.stop(now + 0.76);

    this.scheduleNoiseBurst(now, 0.48, 920, 320, 1.0, 0.12, 'bandpass', 0.18);
  }

  public playKillCamImpact(): void {
    if (!this.ready() || !this.ctx || !this.noiseBuffer || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(225, now);
    osc.frequency.exponentialRampToValueAtTime(122, now + 0.24);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.24, now + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.28);
    osc.connect(gain);
    this.connectOutput(gain, 0.24);
    osc.start(now);
    osc.stop(now + 0.32);

    this.scheduleNoiseBurst(now, 0.2, 1050, 320, 1.0, 0.18, 'bandpass', 0.2);
  }

  private scheduleNoiseBurst(
    startTime: number,
    duration: number,
    freqStart: number,
    freqEnd: number,
    Q: number,
    gainPeak: number,
    filterType: BiquadFilterType = 'bandpass',
    wetAmount = 0
  ): void {
    if (!this.ctx || !this.noiseBuffer || !this.masterGain) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.setValueAtTime(Math.max(220, freqStart), startTime);
    filter.frequency.exponentialRampToValueAtTime(Math.max(220, freqEnd), startTime + duration);
    filter.Q.setValueAtTime(Q, startTime);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, startTime);
    g.gain.linearRampToValueAtTime(gainPeak, startTime + Math.min(0.008, Math.max(0.004, duration * 0.2)));
    g.gain.exponentialRampToValueAtTime(0.0008, startTime + duration);
    src.connect(filter).connect(g);
    this.connectOutput(g, wetAmount);
    src.start(startTime);
    src.stop(startTime + duration + 0.025);
  }

  private scheduleMetalClick(
    startTime: number,
    f1: number,
    f2: number,
    duration: number,
    gainPeak: number,
    type: OscillatorType = 'triangle',
    wetAmount = 0
  ): void {
    if (!this.ctx || !this.masterGain) return;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(115, f1), startTime);
    osc.frequency.exponentialRampToValueAtTime(Math.max(115, f2), startTime + duration);
    g.gain.setValueAtTime(0.0001, startTime);
    g.gain.linearRampToValueAtTime(gainPeak, startTime + Math.min(0.006, Math.max(0.004, duration * 0.2)));
    g.gain.exponentialRampToValueAtTime(0.0008, startTime + duration);
    osc.connect(g);
    this.connectOutput(g, wetAmount);
    osc.start(startTime);
    osc.stop(startTime + duration + 0.025);
  }

  /** Realistic 4-stage synthesized tactical rifle reload sequence. */
  public playReload(heavy = false): void {
    if (!this.ready() || !this.ctx || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const scale = heavy ? 1.18 : 1.0;

    this.scheduleNoiseBurst(now, 0.032, 3200, 1400, 2.2, 0.14, 'highpass');
    this.scheduleMetalClick(now, heavy ? 780 : 1080, 320, 0.038, 0.09);

    const outAt = now + 0.07 * scale;
    this.scheduleNoiseBurst(outAt, 0.19 * scale, heavy ? 1250 : 1650, 680, 2.4, 0.12, 'bandpass');
    this.scheduleMetalClick(outAt + 0.14 * scale, 420, 200, 0.055, 0.05, 'sine');

    const inAt = now + 0.56 * scale;
    this.scheduleNoiseBurst(inAt, 0.14 * scale, 680, heavy ? 1150 : 1480, 2.0, 0.13, 'bandpass');
    const seatAt = inAt + 0.12 * scale;
    this.scheduleMetalClick(seatAt, heavy ? 240 : 280, 130, 0.085, 0.22, 'triangle');
    this.scheduleNoiseBurst(seatAt, 0.042, 2400, 900, 1.8, 0.15, 'bandpass');

    const pullAt = now + 0.96 * scale;
    this.scheduleNoiseBurst(pullAt, 0.13 * scale, heavy ? 1450 : 1950, 1100, 2.6, 0.14, 'bandpass');
    this.scheduleMetalClick(pullAt, heavy ? 520 : 690, 340, 0.09 * scale, 0.06, 'triangle');

    const snapAt = pullAt + 0.17 * scale;
    this.scheduleMetalClick(snapAt, heavy ? 300 : 360, 145, 0.078, 0.22, 'triangle');
    this.scheduleNoiseBurst(snapAt, 0.055, heavy ? 2200 : 2900, 950, 2.2, 0.18, 'highpass', 0.08);
    this.scheduleMetalClick(snapAt + 0.01, heavy ? 1180 : 1540, 480, 0.045, 0.1, 'triangle');
  }

  public playShieldDeploy(): void {
    if (!this.ready() || !this.ctx || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    this.scheduleNoiseBurst(now, 0.22, 420, 2100, 1.1, 0.18, 'bandpass', 0.14);
    this.scheduleMetalClick(now, 190, 480, 0.18, 0.14, 'sine');
    this.scheduleMetalClick(now + 0.14, 240, 130, 0.12, 0.22, 'triangle');
    this.scheduleNoiseBurst(now + 0.14, 0.07, 1750, 580, 1.8, 0.14, 'bandpass', 0.12);
  }

  public playShieldHit(): void {
    if (!this.ready() || !this.ctx || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    this.scheduleMetalClick(now, 680 + Math.random() * 140, 240, 0.075, 0.15, 'triangle');
    this.scheduleNoiseBurst(now, 0.05, 2400, 920, 2.2, 0.11, 'highpass');
  }

  public playShieldBreak(): void {
    if (!this.ready() || !this.ctx || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    this.scheduleNoiseBurst(now, 0.32, 2600, 440, 1.2, 0.22, 'bandpass', 0.22);
    this.scheduleMetalClick(now, 460, 155, 0.22, 0.18, 'triangle');
    this.scheduleMetalClick(now + 0.04, 1620, 520, 0.18, 0.1, 'sine');
  }

  public playPickup(): void {
    if (!this.ready() || !this.ctx) return;
    const now = this.ctx.currentTime;
    this.scheduleNoiseBurst(now, 0.055, 1900, 920, 2.0, 0.14, 'bandpass');
    this.scheduleMetalClick(now, 460, 240, 0.06, 0.14, 'triangle');
    this.scheduleMetalClick(now + 0.065, 840, 380, 0.07, 0.12, 'triangle');
  }

  public playThrow(): void {
    if (!this.ready() || !this.ctx || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    this.scheduleNoiseBurst(now, 0.15, 480, 2100, 1.0, 0.2, 'bandpass', 0.14);
    this.scheduleNoiseBurst(now + 0.07, 0.2, 1850, 420, 1.1, 0.18, 'bandpass', 0.15);
    this.scheduleMetalClick(now + 0.03, 520, 190, 0.11, 0.14, 'triangle');
  }

  public playThrowImpact(): void {
    if (!this.ready() || !this.ctx || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    this.scheduleMetalClick(now, 240, 122, 0.22, 0.26, 'triangle', 0.22);
    this.scheduleMetalClick(now, 360, 155, 0.16, 0.16, 'triangle', 0.16);
    this.scheduleNoiseBurst(now, 0.18, 1600, 440, 1.2, 0.22, 'bandpass', 0.2);
    this.scheduleMetalClick(now + 0.015, 1480, 580, 0.11, 0.12, 'triangle', 0.14);
  }

  public playCoverSnap(): void {
    if (!this.ready() || !this.ctx || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    this.scheduleNoiseBurst(now, 0.075, 680, 290, 1.1, 0.12, 'bandpass');
    this.scheduleMetalClick(now, 220, 130, 0.065, 0.11, 'triangle');
  }

  public playExplosion(): void {
    if (!this.ready() || !this.ctx || !this.noiseBuffer || !this.masterGain) return;
    const now = this.ctx.currentTime;
    // Tight cinematic shockwave punch tuned cleanly above micro-speaker bottom-out
    const osc = this.ctx.createOscillator();
    const oGain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(195, now);
    osc.frequency.exponentialRampToValueAtTime(112, now + 0.42);
    oGain.gain.setValueAtTime(0.0001, now);
    oGain.gain.linearRampToValueAtTime(0.28, now + 0.01);
    oGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.48);
    osc.connect(oGain);
    this.connectOutput(oGain, 0.26);
    osc.start(now);
    osc.stop(now + 0.52);

    this.scheduleNoiseBurst(now, 0.72, 1350, 280, 0.75, 0.28, 'bandpass', 0.28);
    this.scheduleNoiseBurst(now + 0.12, 0.38, 2200, 680, 1.4, 0.14, 'bandpass', 0.2);
    this.scheduleMetalClick(now + 0.08, 360, 155, 0.18, 0.12, 'triangle', 0.14);
  }

  public playFootstep(): void {
    if (!this.ready() || !this.ctx || !this.noiseBuffer) return;
    const nowMs = performance.now();
    if (nowMs - this.lastFootstepMs < 130) return;
    this.lastFootstepMs = nowMs;

    const now = this.ctx.currentTime;
    const pitch = 0.9 + Math.random() * 0.2;
    this.scheduleMetalClick(now, 185 * pitch, 118, 0.045, 0.055, 'triangle');
    this.scheduleNoiseBurst(now + 0.008, 0.06, 920 * pitch, 380, 1.3, 0.055, 'bandpass');
    this.scheduleNoiseBurst(now + 0.014, 0.036, 2900 * pitch, 1400, 1.9, 0.032, 'highpass');
  }

  public playOutcome(victory: boolean): void {
    if (this.muted) return;
    if (victory && this.winSoundVolume <= 0.001) return;
    if (victory && this.victoryVoice) {
      try {
        this.victoryVoice.volume = Math.max(0, Math.min(1, this.winSoundVolume));
        this.victoryVoice.currentTime = 0;
        const p = this.victoryVoice.play();
        if (p && typeof p.catch === 'function') p.catch(() => {});
        return;
      } catch {
        // Fall through to chime fallback
      }
    }
    if (!this.ready() || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const notes = victory ? [196, 293.66, 392] : [196, 174.61, 146.83];
    const peakGain = victory ? 0.13 * Math.max(0.05, this.winSoundVolume) : 0.11;
    notes.forEach((freq, i) => {
      if (!this.ctx) return;
      const osc = this.ctx.createOscillator();
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(760, now + i * 0.18);
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now + i * 0.18);
      g.gain.setValueAtTime(0.0001, now + i * 0.18);
      g.gain.linearRampToValueAtTime(peakGain, now + i * 0.18 + 0.03);
      g.gain.exponentialRampToValueAtTime(0.0008, now + i * 0.18 + 0.8);
      osc.connect(filter).connect(g);
      this.connectOutput(g, 0.22);
      osc.start(now + i * 0.18);
      osc.stop(now + i * 0.18 + 0.85);
    });
  }

  public playPlayerHurt(): void {
    if (!this.ready() || !this.ctx || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    this.scheduleMetalClick(now, 195, 118, 0.12, 0.2, 'triangle');
    this.scheduleNoiseBurst(now, 0.1, 980, 340, 1.2, 0.13, 'bandpass');
  }

  public dispose(): void {
    this.stopVictoryVoice();
    this.stopExtractionMusic();
    this.stopHelicopterRotor();
    this.stopJeepIntro();
    this.victoryVoice = null;
    this.extractAudio = null;
    this.reverbNode?.disconnect();
    this.reverbSend?.disconnect();
    this.reverbHp?.disconnect();
    this.reverbLp?.disconnect();
    this.hp1?.disconnect();
    this.hp2?.disconnect();
    this.lowShelf?.disconnect();
    this.lowpass?.disconnect();
    this.compressor?.disconnect();
    this.masterGain?.disconnect();
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }

  /**
   * Crisp speaker-safe tactical knee-slide / dash gravel & air whoosh (HPF-clean, zero bass burp).
   */
  public playSlideDash(): void {
    if (!this.ready() || !this.ctx || !this.noiseBuffer || !this.masterGain) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const hpf = ctx.createBiquadFilter();
    hpf.type = 'highpass';
    hpf.frequency.setValueAtTime(340, now);

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1450, now);
    filter.frequency.exponentialRampToValueAtTime(420, now + 0.36);
    filter.Q.setValueAtTime(1.1, now);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.16, now + 0.045);
    gain.gain.exponentialRampToValueAtTime(0.0006, now + 0.40);

    src.connect(hpf);
    hpf.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    src.start(now, Math.random() * 0.6, 0.42);
    src.stop(now + 0.44);
  }
}
