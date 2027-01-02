import type { WeaponId } from '../config';
import { grooveAt, sectionAt, SECONDS_PER_BEAT, SECONDS_PER_STEP, SILENT_GROOVE, STEPS_PER_BAR, stepsToSchedule, stepTime, type GrooveFrame, type Track } from './beat';

export type SoundEffect = 'launch' | 'hit' | 'explode' | 'explodeBig' | 'damage' | 'shieldBreak' | 'item' | 'weapon' | 'extend' | 'nova' | 'chime' | 'nectar' | 'gameover' | 'clear' | 'bossRise' | 'bossOpen' | 'bossThrow' | 'bossDown';

/** 先読みは、初めて使う武器のshader compileなど約0.3秒の処理落ちでも曲が途切れない長さにする。 */
const LOOKAHEAD = 0.45;
const TICK_MS = 25;
const START_DELAY = 0.1;
const MASTER_LEVEL = 0.6;
const MUSIC_LEVEL = 0.62;
const EFFECTS_LEVEL = 0.5;
const OPEN_FILTER = 18000;

/** Am - Am - F - G を1小節ずつ。値はMIDI note。 */
const CHORDS: readonly { root: number; notes: readonly number[] }[] = [
  { root: 33, notes: [57, 60, 64, 67] },
  { root: 33, notes: [57, 60, 64, 69] },
  { root: 29, notes: [57, 60, 65, 69] },
  { root: 31, notes: [55, 59, 62, 67] },
];
/** ボス戦の進み。Am - B♭ - Am - E で、落ち着く先を無くす。 */
const BOSS_CHORDS: typeof CHORDS = [
  { root: 33, notes: [57, 60, 64, 69] },
  { root: 34, notes: [58, 62, 65, 70] },
  { root: 33, notes: [57, 60, 64, 69] },
  { root: 28, notes: [56, 59, 64, 68] },
];
const BOSS_BASS = [0, 0.5, 1, 0.5, 0, 0.5, 1, 0.8, 0, 0.5, 1, 0.5, 0, 0.8, 1, 0.9];
/** 16分ごとのbassの強さ。kickの拍頭を空け、裏で押す。 */
const BASS_PATTERN = [0, 0, 0.9, 0.5, 0, 0.35, 1, 0.4, 0, 0, 0.9, 0.5, 0, 0.55, 1, 0.7];
const BASS_OCTAVE = [0, 0, 0, 0, 0, 0, 0, 12, 0, 0, 0, 0, 0, 0, 12, 0];
const STAB_PATTERN = [0, 0, 0, 1, 0, 0, 0.8, 0, 0, 0, 1, 0, 0, 0, 0, 0];
const ARP_PATTERN = [0, 2, 1, 3, 2, 0, 3, 1, 0, 2, 3, 1, 2, 3, 1, 2];

const EFFECT_GAP: Partial<Record<SoundEffect, number>> = { hit: 0.05, explode: 0.05, explodeBig: 0.08 };

const frequency = (note: number): number => 440 * 2 ** ((note - 69) / 12);

interface Graph {
  context: AudioContext;
  master: GainNode;
  limiter: DynamicsCompressorNode;
  effects: GainNode;
  delay: DelayNode;
  noise: AudioBuffer;
}

interface Song {
  track: Track;
  startTime: number;
  nextStep: number;
  output: GainNode;
  filter: BiquadFilterNode;
  drums: GainNode;
  /** kickに合わせて沈ませる側（bass、和音）。 */
  pumped: GainNode;
  arp: GainNode;
}

interface ToneOptions {
  type: OscillatorType;
  from: number;
  to?: number;
  at: number;
  length: number;
  level: number;
  attack?: number;
  detune?: number;
  cutoff?: number;
  destination: AudioNode;
}

/**
 * 曲と効果音をWeb Audioで合成し、曲の現在位置を拍として返す。
 * 一時停止と非表示ではAudioContextごと止めるため、音と拍の時計は同じ位置から再開する。
 */
export class GameAudio {
  private graph: Graph | null = null;
  private song: Song | null = null;
  private laser: { gain: GainNode; oscillators: OscillatorNode[] } | null = null;
  private timer = 0;
  private suspendTimer = 0;
  private needed = false;
  private paused = false;
  private hidden = false;
  private mutedState = false;
  private depth = 0;
  private readonly lastPlayed = new Map<string, number>();

  get muted(): boolean {
    return this.mutedState;
  }

  /** 操作イベントの中から呼ぶ。前の曲が残っていれば止めてから先頭で始める。 */
  start(): void {
    const graph = this.ensureGraph();
    if (!graph) return;
    window.clearTimeout(this.suspendTimer);
    this.endSong(0.03);
    this.paused = false;
    this.needed = true;
    this.song = this.createSong(graph, 'route');
    this.timer = window.setInterval(this.tick, TICK_MS);
    this.sync();
    this.tick();
    this.effect('launch');
  }

  /** 場面に合わせて曲を替える。次の拍の頭から始め、画面の拍とずらさない。 */
  setTrack(track: Track): void {
    if (!this.graph || !this.song || this.song.track === track) return;
    const { currentTime } = this.graph.context;
    const passed = Math.max(0, currentTime + START_DELAY - this.song.startTime);
    const startTime = this.song.startTime + Math.ceil(passed / SECONDS_PER_BEAT) * SECONDS_PER_BEAT;
    this.endSong(Math.max(0.05, startTime - currentTime));
    this.song = { ...this.createSong(this.graph, track), startTime };
    this.timer = window.setInterval(this.tick, TICK_MS);
    this.tick();
  }

  /** 曲を消して、効果音の余韻が終わったらAudioContextも止める。 */
  stop(fade = 1.2): void {
    this.setLaser(false);
    this.endSong(fade);
    window.clearTimeout(this.suspendTimer);
    this.suspendTimer = window.setTimeout(() => {
      this.needed = false;
      this.sync();
    }, (fade + 2.5) * 1000);
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
    this.sync();
  }

  setHidden(hidden: boolean): void {
    this.hidden = hidden;
    this.sync();
  }

  setMuted(muted: boolean): void {
    this.mutedState = muted;
    if (!this.graph) return;
    const { context, master } = this.graph;
    master.gain.cancelScheduledValues(context.currentTime);
    master.gain.setTargetAtTime(muted ? 0 : MASTER_LEVEL, context.currentTime, 0.015);
  }

  /** touchではpointerdownだけだと再生が許可されないため、後続の操作でも再開を試みる。 */
  unlock(): void {
    if (this.graph && this.graph.context.state !== 'running') this.sync();
  }

  /** 背景の厚みが増えるほど、上物のarpeggioを前へ出す。 */
  setDepth(ratio: number): void {
    if (ratio === this.depth) return;
    this.depth = ratio;
    if (this.graph && this.song) this.song.arp.gain.setTargetAtTime(this.arpLevel(), this.graph.context.currentTime, 0.2);
  }

  /** いま耳に届いている位置の拍。出力の遅れを引いて、画面を音に合わせる。 */
  groove(): GrooveFrame {
    if (!this.graph || !this.song) return SILENT_GROOVE;
    const { context } = this.graph;
    const latency = Math.min(0.4, context.outputLatency || context.baseLatency || 0);
    return grooveAt(context.currentTime - latency - this.song.startTime, this.song.track);
  }

  /** 被弾で曲をこもらせ、recoverySeconds後に戻す。 */
  muffle(recoverySeconds: number): void {
    if (!this.graph || !this.song) return;
    const now = this.graph.context.currentTime;
    const cutoff = this.song.filter.frequency;
    cutoff.cancelScheduledValues(now);
    cutoff.setValueAtTime(320, now);
    cutoff.setValueAtTime(320, now + recoverySeconds * 0.4);
    cutoff.exponentialRampToValueAtTime(OPEN_FILTER, now + recoverySeconds);
  }

  setLaser(active: boolean): void {
    if (!this.graph || active === (this.laser !== null)) return;
    const { context, effects } = this.graph;
    const now = context.currentTime;
    if (this.laser) {
      this.laser.gain.gain.setTargetAtTime(0, now, 0.03);
      for (const oscillator of this.laser.oscillators) oscillator.stop(now + 0.25);
      this.laser = null;
      return;
    }
    const gain = context.createGain();
    gain.gain.value = 0;
    gain.gain.setTargetAtTime(0.16, now, 0.02);
    const filter = context.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 1500;
    filter.connect(gain).connect(effects);
    const oscillators = [-9, 9].map((detune) => {
      const oscillator = context.createOscillator();
      oscillator.type = 'sawtooth';
      oscillator.frequency.value = frequency(57);
      oscillator.detune.value = detune;
      oscillator.connect(filter);
      oscillator.start(now);
      return oscillator;
    });
    this.laser = { gain, oscillators };
  }

  shot(weapon: WeaponId): void {
    if (weapon === 'sun' || !this.claim('shot', 0.06)) return;
    const { context, effects } = this.graph!;
    const at = context.currentTime;
    // 曲の和音から音程を取り、連射が曲から浮かないようにする。
    const notes = this.chordNow().notes;
    const base = frequency(notes[Math.floor(Math.random() * 3)] + 12);
    switch (weapon) {
      case 'pollen':
        this.tone({ type: 'square', from: base * 2, to: base * 0.6, at, length: 0.09, level: 0.11, cutoff: 3200, destination: effects });
        break;
      case 'vine':
        this.noise({ at, length: 0.28, level: 0.2, type: 'bandpass', from: 500, to: 2600, destination: effects });
        this.tone({ type: 'triangle', from: base * 0.5, to: base, at, length: 0.2, level: 0.14, destination: effects });
        break;
      case 'ripple':
        this.tone({ type: 'sine', from: base, to: base * 0.5, at, length: 0.3, level: 0.26, attack: 0.02, destination: effects });
        break;
      case 'root':
        this.noise({ at, length: 0.1, level: 0.2, type: 'bandpass', from: 900, to: 2400, destination: effects });
        this.tone({ type: 'triangle', from: base * 0.5, to: base * 1.5, at, length: 0.12, level: 0.16, destination: effects });
        break;
    }
  }

  effect(kind: SoundEffect): void {
    if (!this.claim(kind, EFFECT_GAP[kind] ?? 0)) return;
    const { context, effects, delay } = this.graph!;
    const at = context.currentTime;
    const chord = this.chordNow();
    const melody = (notes: readonly number[], gap: number, level: number, length = 0.22) =>
      notes.forEach((note, index) => {
        for (const destination of [effects, delay]) {
          this.tone({ type: 'triangle', from: frequency(note), at: at + index * gap, length, level: destination === delay ? level * 0.35 : level, destination });
        }
      });
    switch (kind) {
      case 'launch':
        this.noise({ at, length: 0.9, level: 0.2, type: 'bandpass', from: 300, to: 5000, destination: effects });
        break;
      case 'hit':
        this.tone({ type: 'square', from: 1100, to: 500, at, length: 0.04, level: 0.07, cutoff: 4000, destination: effects });
        break;
      case 'explode':
        this.noise({ at, length: 0.34, level: 0.42, type: 'lowpass', from: 2600, to: 160, destination: effects });
        this.tone({ type: 'sine', from: 130, to: 45, at, length: 0.22, level: 0.4, destination: effects });
        break;
      case 'explodeBig':
        this.noise({ at, length: 0.8, level: 0.55, type: 'lowpass', from: 3600, to: 90, destination: effects });
        this.tone({ type: 'sine', from: 110, to: 32, at, length: 0.5, level: 0.6, destination: effects });
        break;
      case 'damage':
        this.noise({ at, length: 0.6, level: 0.6, type: 'lowpass', from: 5000, to: 120, destination: effects });
        this.tone({ type: 'sawtooth', from: 420, to: 60, at, length: 0.5, level: 0.4, cutoff: 1800, destination: effects });
        this.muffle(1.1);
        break;
      case 'shieldBreak':
        this.noise({ at, length: 0.35, level: 0.3, type: 'highpass', from: 6000, to: 2400, destination: effects });
        melody([88, 83, 76], 0.05, 0.16);
        break;
      // 巻いた芽がほどけて、鈴のように一度だけ鳴る。音程は鳴っている和音から取る。
      case 'chime':
        melody([chord.notes[0] + 12, chord.notes[2] + 12], 0.045, 0.2, 0.55);
        break;
      case 'nectar':
        melody([chord.notes[0] + 12, chord.notes[1] + 12, chord.notes[2] + 12, chord.notes[0] + 24], 0.05, 0.2, 0.5);
        break;
      case 'item':
        melody([chord.notes[0] + 12, chord.notes[1] + 12, chord.notes[2] + 12], 0.06, 0.26);
        break;
      case 'weapon':
        melody([chord.notes[0], chord.notes[2], chord.notes[0] + 12, chord.notes[2] + 12], 0.055, 0.26);
        break;
      case 'extend':
        melody([69, 72, 76, 81, 84, 88], 0.075, 0.26, 0.3);
        break;
      case 'nova':
        this.noise({ at, length: 1.6, level: 0.7, type: 'lowpass', from: 7000, to: 70, destination: effects });
        this.tone({ type: 'sine', from: 160, to: 26, at, length: 1.3, level: 0.8, destination: effects });
        this.muffle(1.4);
        break;
      // 水の底から押し上がる低いうねり。
      case 'bossRise':
        this.noise({ at, length: 3.2, level: 0.5, type: 'lowpass', from: 90, to: 900, attack: 1.6, destination: effects });
        this.tone({ type: 'sine', from: 30, to: 62, at, length: 3.4, level: 0.7, attack: 1.2, destination: effects });
        break;
      case 'bossOpen':
        this.noise({ at, length: 0.7, level: 0.22, type: 'bandpass', from: 500, to: 3600, destination: effects });
        melody([chord.notes[0] + 12, chord.notes[2] + 12, chord.notes[1] + 24], 0.07, 0.2, 0.5);
        break;
      case 'bossThrow':
        this.noise({ at, length: 0.35, level: 0.34, type: 'bandpass', from: 2200, to: 500, destination: effects });
        this.tone({ type: 'sine', from: 190, to: 80, at, length: 0.2, level: 0.3, destination: effects });
        break;
      case 'bossDown':
        this.noise({ at, length: 2.2, level: 0.45, type: 'lowpass', from: 3000, to: 120, destination: effects });
        melody([57, 64, 69, 72, 76, 81, 84, 88], 0.16, 0.24, 1.1);
        for (const note of [45, 57, 64, 69]) this.tone({ type: 'sawtooth', from: frequency(note), at, length: 3.6, level: 0.08, attack: 0.3, cutoff: 1500, destination: effects });
        break;
      case 'gameover':
        this.noise({ at, length: 1.8, level: 0.7, type: 'lowpass', from: 4200, to: 60, destination: effects });
        this.tone({ type: 'sawtooth', from: 220, to: 30, at, length: 1.8, level: 0.4, cutoff: 1200, destination: effects });
        break;
      case 'clear':
        melody([69, 76, 81, 84, 88, 93], 0.09, 0.26, 0.7);
        for (const note of [57, 64, 69, 72]) this.tone({ type: 'sawtooth', from: frequency(note), at, length: 2.2, level: 0.09, attack: 0.02, cutoff: 1800, destination: effects });
        break;
    }
  }

  // ---- 内部 ----

  private ensureGraph(): Graph | null {
    if (this.graph) return this.graph;
    try {
      const context = new AudioContext({ latencyHint: 'interactive' });
      const master = context.createGain();
      master.gain.value = this.mutedState ? 0 : MASTER_LEVEL;
      const limiter = context.createDynamicsCompressor();
      limiter.threshold.value = -12;
      limiter.ratio.value = 8;
      limiter.attack.value = 0.003;
      limiter.release.value = 0.16;
      // NOVAと連続撃破が重なっても割れないよう、最後に山をなだらかに丸める。
      const ceiling = context.createWaveShaper();
      ceiling.curve = Float32Array.from({ length: 1025 }, (_, index) => Math.tanh((index / 512 - 1) * 1.2) / 1.2);
      limiter.connect(master).connect(ceiling).connect(context.destination);
      const effects = context.createGain();
      effects.gain.value = EFFECTS_LEVEL;
      effects.connect(limiter);
      // 付点8分のecho。アイテム取得などの旋律に付ける。
      const delay = context.createDelay(1);
      delay.delayTime.value = SECONDS_PER_BEAT * 0.75;
      const feedback = context.createGain();
      feedback.gain.value = 0.34;
      delay.connect(feedback).connect(delay);
      delay.connect(effects);
      const noise = context.createBuffer(1, context.sampleRate * 2, context.sampleRate);
      const samples = noise.getChannelData(0);
      for (let index = 0; index < samples.length; index += 1) samples[index] = Math.random() * 2 - 1;
      this.graph = { context, master, limiter, effects, delay, noise };
      return this.graph;
    } catch (error) {
      console.warn('音を初期化できないため、無音で続けます', error);
      return null;
    }
  }

  private createSong(graph: Graph, track: Track): Song {
    const { context } = graph;
    const output = context.createGain();
    output.gain.value = MUSIC_LEVEL;
    const filter = context.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = OPEN_FILTER;
    filter.connect(output).connect(graph.limiter);
    const drums = context.createGain();
    drums.connect(filter);
    const pumped = context.createGain();
    pumped.connect(filter);
    const arp = context.createGain();
    arp.gain.value = this.arpLevel();
    arp.connect(pumped);
    return { track, startTime: context.currentTime + START_DELAY, nextStep: 0, output, filter, drums, pumped, arp };
  }

  private endSong(fade: number): void {
    window.clearInterval(this.timer);
    const song = this.song;
    this.song = null;
    if (!song || !this.graph) return;
    const now = this.graph.context.currentTime;
    song.output.gain.cancelScheduledValues(now);
    song.output.gain.setValueAtTime(song.output.gain.value, now);
    song.output.gain.linearRampToValueAtTime(0, now + fade);
    // 予約済みの音ごと切り離す。contextが止まっていても残らないよう、実時間で行う。
    window.setTimeout(() => song.output.disconnect(), fade * 1000 + 60);
  }

  private sync(): void {
    if (!this.graph) return;
    const { context } = this.graph;
    const run = this.needed && !this.paused && !this.hidden;
    void (run ? context.resume() : context.suspend()).catch(() => undefined);
  }

  private arpLevel(): number {
    return 0.35 + this.depth * 0.65;
  }

  /** 音を出せる状態で、同じ種類が鳴りすぎていなければtrue。 */
  private claim(key: string, gap: number): boolean {
    if (!this.graph || !this.needed) return false;
    const now = this.graph.context.currentTime;
    const last = this.lastPlayed.get(key);
    if (last !== undefined && now - last < gap) return false;
    this.lastPlayed.set(key, now);
    return true;
  }

  private chordNow(): (typeof CHORDS)[number] {
    return (this.song?.track === 'boss' ? BOSS_CHORDS : CHORDS)[this.groove().bar % CHORDS.length];
  }

  private readonly tick = (): void => {
    if (!this.graph || !this.song) return;
    const { steps, nextStep } = stepsToSchedule(this.song.nextStep, this.graph.context.currentTime - this.song.startTime, LOOKAHEAD);
    this.song.nextStep = nextStep;
    for (const step of steps) this.playStep(step, this.song.startTime + stepTime(step), this.song);
  };

  private playStep(step: number, at: number, song: Song): void {
    const bar = Math.floor(step / STEPS_PER_BAR);
    const position = step % STEPS_PER_BAR;
    const section = sectionAt(bar, song.track);
    const chord = (song.track === 'boss' ? BOSS_CHORDS : CHORDS)[bar % CHORDS.length];
    const { drums, pumped, arp } = song;

    if (section.kick && position % 4 === 0) {
      this.tone({ type: 'sine', from: 165, to: 47, at, length: 0.32, level: 1, attack: 0.002, destination: drums });
      this.noise({ at, length: 0.018, level: 0.25, type: 'highpass', from: 2500, to: 2500, destination: drums });
      pumped.gain.setValueAtTime(0.18, at);
      pumped.gain.linearRampToValueAtTime(1, at + SECONDS_PER_BEAT * 0.62);
    }
    if (section.clap && position % 8 === 4) this.noise({ at, length: 0.17, level: 0.5, type: 'bandpass', from: 1900, to: 1300, destination: drums });
    if (position % 4 === 2) this.noise({ at, length: 0.13, level: section.kick ? 0.24 : 0.1, type: 'highpass', from: 8500, to: 7500, destination: drums });
    else if (section.id !== 'intro' || bar >= 4) this.noise({ at, length: 0.035, level: position % 2 ? 0.06 : 0.1, type: 'highpass', from: 9500, to: 9500, destination: drums });

    const bass = (song.track === 'boss' ? BOSS_BASS : BASS_PATTERN)[position];
    if (section.bass && bass > 0) {
      const note = frequency(chord.root + BASS_OCTAVE[position]);
      const cutoff = section.id === 'intro' ? 260 + bar * 60 : 620 + bass * 500;
      this.tone({ type: 'sawtooth', from: note, at, length: SECONDS_PER_STEP * 1.5, level: 0.34 * bass, cutoff, destination: pumped });
      this.tone({ type: 'sine', from: note, at, length: SECONDS_PER_STEP * 1.5, level: 0.42 * bass, destination: pumped });
    }
    const stab = STAB_PATTERN[position];
    if (section.stab && stab > 0) {
      for (const note of chord.notes) {
        for (const detune of [-8, 8]) this.tone({ type: 'sawtooth', from: frequency(note), at, length: 0.2, level: 0.055 * stab, detune, cutoff: section.id === 'break' ? 900 : 2400, destination: pumped });
      }
    }
    if (section.arp) {
      this.tone({ type: 'square', from: frequency(chord.notes[ARP_PATTERN[position]] + 12), at, length: 0.12, level: 0.07, cutoff: 2800, destination: arp });
    }
    if (section.pad && position === 0) {
      const length = SECONDS_PER_BEAT * 4;
      for (const note of chord.notes) this.tone({ type: 'sawtooth', from: frequency(note), at, length: length * 1.15, level: 0.05, attack: length * 0.3, cutoff: 1100, destination: pumped });
    }
    if (section.id === 'break') this.playBuild(bar - section.startBar, position, at, drums);
  }

  /** breakの4小節で、上昇するnoiseと詰まっていくsnareでdropへ運ぶ。 */
  private playBuild(bar: number, position: number, at: number, destination: AudioNode): void {
    if (bar === 0 && position === 0) this.noise({ at, length: SECONDS_PER_BEAT * 16, level: 0.22, type: 'bandpass', from: 300, to: 8000, attack: SECONDS_PER_BEAT * 15.5, destination });
    const interval = bar < 2 ? 4 : bar === 2 ? 2 : 1;
    if (position % interval === 0) this.noise({ at, length: 0.09, level: 0.1 + bar * 0.06, type: 'bandpass', from: 1500 + bar * 300, to: 1200 + bar * 300, destination });
  }

  private envelope(at: number, length: number, level: number, attack: number): GainNode {
    const gain = this.graph!.context.createGain();
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(level, at + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + Math.max(length, attack + 0.01));
    return gain;
  }

  private tone({ type, from, to = from, at, length, level, attack = 0.004, detune = 0, cutoff, destination }: ToneOptions): void {
    const { context } = this.graph!;
    const oscillator = context.createOscillator();
    oscillator.type = type;
    oscillator.detune.value = detune;
    oscillator.frequency.setValueAtTime(from, at);
    if (to !== from) oscillator.frequency.exponentialRampToValueAtTime(to, at + length * 0.6);
    const gain = this.envelope(at, length, level, attack);
    if (cutoff) {
      const filter = context.createBiquadFilter();
      filter.type = 'lowpass';
      filter.Q.value = 4;
      filter.frequency.setValueAtTime(cutoff, at);
      filter.frequency.exponentialRampToValueAtTime(cutoff * 0.45, at + length);
      oscillator.connect(filter).connect(gain);
    } else oscillator.connect(gain);
    gain.connect(destination);
    oscillator.start(at);
    oscillator.stop(at + length + 0.05);
  }

  private noise({ at, length, level, type, from, to, attack = 0.002, destination }: { at: number; length: number; level: number; type: BiquadFilterType; from: number; to: number; attack?: number; destination: AudioNode }): void {
    const { context, noise } = this.graph!;
    const source = context.createBufferSource();
    source.buffer = noise;
    source.loop = true;
    const filter = context.createBiquadFilter();
    filter.type = type;
    filter.frequency.setValueAtTime(from, at);
    filter.frequency.exponentialRampToValueAtTime(to, at + length);
    const gain = this.envelope(at, length, level, attack);
    source.connect(filter).connect(gain).connect(destination);
    source.start(at, Math.random());
    source.stop(at + length + 0.05);
  }
}
