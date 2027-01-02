import * as THREE from 'three';
import { AimMark } from './AimMark';
import { loadGameAssets } from './assets';
import { SILENT_GROOVE, type GrooveFrame } from './audio/beat';
import { GameAudio } from './audio/GameAudio';
import { BossBattle } from './bosses/BossBattle';
import { STAGGER_TIME, type BossEvent } from './bosses/logic';
import { BOSS_RINGS } from './bosses/specs';
import { chaseView, cinematicShot, fitFov, type Shot } from './camera';
import { GAME_CONFIG, HAZARD_STATS, ITEM_KINDS, ITEM_PRESENTATION, type HazardKind, type ItemKind, WEAPON_IDS, type WeaponId } from './config';
import { chooseDrop } from './drops';
import { BOSS_SPEED, cruiseSpeed, intensityAt, legAt, mayAttack, ROUTE_TIME, travelAt, type LegId } from './flight';
import { Explosions } from './fx/Explosions';
import { BoulderField, HazardField, type Hazard } from './Hazards';
import { renderItemIcons } from './itemIcons';
import { ItemField } from './ItemField';
import { GLOW_TEXTURE, PlayerShip } from './PlayerShip';
import { PostProcessing } from './render/PostProcessing';
import { xShareUrl } from './share';
import { dreamTemplates } from './space/dreams';
import { keepInside, pillarOffset, PILLARS, wallRatio } from './space/passage';
import { Scenery } from './space/Scenery';
import { clearLine, inIce, type Shelter } from './space/shelter';
import { advanceFlight, clearBonus, collectItem, comboMultiplier, consumeNova, createGameState, defeatBoss, isContested, registerCut, resolveCollision, retryStage, SEGMENT_TIME, type GameState } from './state';
import { NO_LOCK, rankTargets, updateLock, type AimField, type Lock } from './targeting';
import { isThreat } from './threat';
import { ThreatMarkers } from './ThreatMarkers';
import { BOSS_POWER, weaponSpec } from './weapons';
import { WeaponSystem, type WeaponTarget } from './WeaponSystem';

export interface UiElements {
  loading: HTMLElement;
  loadingProgress: HTMLElement;
  intro: HTMLElement;
  startButton: HTMLButtonElement;
  hud: HTMLElement;
  lives: HTMLElement;
  shield: HTMLElement;
  nova: HTMLElement;
  score: HTMLElement;
  combo: HTMLElement;
  weapon: HTMLElement;
  weaponName: HTMLElement;
  weaponLevel: HTMLElement;
  overdrive: HTMLElement;
  toast: HTMLElement;
  itemTags: HTMLElement;
  threatMarkers: HTMLElement;
  progress: HTMLElement;
  destination: HTMLElement;
  pause: HTMLElement;
  end: HTMLElement;
  endTitle: HTMLElement;
  endNote: HTMLElement;
  endScore: HTMLElement;
  endKills: HTMLElement;
  endStage: HTMLElement;
  retryButton: HTMLButtonElement;
  restartButton: HTMLButtonElement;
  legend: HTMLElement;
  weaponIcon: HTMLImageElement;
  weaponEffect: HTMLElement;
  boss: HTMLElement;
  bossName: HTMLElement;
  bossHint: HTMLElement;
  card: HTMLElement;
  cardEyebrow: HTMLElement;
  cardTitle: HTMLElement;
  cardLine: HTMLElement;
  weakMark: HTMLElement;
  aimMark: HTMLElement;
  shareButton: HTMLAnchorElement;
  soundButton: HTMLButtonElement;
  status: HTMLElement;
}

interface World {
  ship: PlayerShip;
  hazards: HazardField;
  boulders: BoulderField;
  items: ItemField;
  weapons: WeaponSystem;
  boss: BossBattle;
}

const SHIP_HOME = new THREE.Vector3(0, -1.2, 0);
/** 開始前に自機の形を見せる位置。操作説明と重ならない右側の手前に置く。 */
const SHIP_SHOWCASE = new THREE.Vector3(1.5, 1.6, 4.2);
const SHOWCASE_MIN_ASPECT = 1.35;
const FORWARD = new THREE.Vector3(0, 0, -1);
/** 相手がいないときに、弾の飛ぶ先。 */
const AHEAD = 55;
const DUST_COUNT = 700;
const FLASH_HIT = new THREE.Color(1.0, 0.84, 0.6);
const ICE_SPARK = new THREE.Color(1.1, 1.6, 2.0);
const MAX_PIXEL_RATIO = 1.5;
const MIN_RENDER_SCALE = 0.55;
/** 視差軽減の設定で、揺れと拍の明滅に掛ける係数。 */
const REDUCED_MOTION_SCALE = 0.2;
/** 続けてはじかれないようにする秒数。 */
const BUMP_GAP = 0.55;
/** 重力波が引き止める秒数。 */
const HOLD_TIME = 1.6;
/** 壁や柱に当たるときの、自機の横の大きさ。 */
const SHIP_SIDE = 0.7;

/** 場所ごとの、夢のかけらの出方。合計が1になる割合。 */
const MIX: Partial<Record<LegId, readonly (readonly [HazardKind, number])[]>> = {
  space: [['shard', 0.62], ['umbrella', 0.38]],
  ring: [['shard', 0.4], ['umbrella', 0.24], ['window', 0.22], ['stairs', 0.14]],
  cave: [['shard', 0.42], ['umbrella', 0.24], ['window', 0.16], ['stairs', 0.18]],
};

const between = THREE.MathUtils.randFloat;

/** 船体に映り込む、暗い藍の空と、上からの白い光。 */
function environmentScene(): THREE.Scene {
  const scene = new THREE.Scene();
  const sphere = new THREE.Mesh(
    new THREE.SphereGeometry(100, 32, 16),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      vertexShader: 'varying vec3 vWay; void main() { vWay = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `varying vec3 vWay; void main() {
        vec3 d = normalize(vWay);
        float up = smoothstep(-1.0, 1.0, d.y);
        vec3 color = mix(vec3(0.10, 0.12, 0.30), vec3(0.42, 0.56, 0.92), up);
        color += vec3(3.4, 3.5, 3.7) * smoothstep(0.55, 0.95, dot(d, normalize(vec3(-0.45, 0.8, 0.35))));
        color += vec3(0.5, 0.35, 0.7) * smoothstep(0.5, 1.0, dot(d, normalize(vec3(0.9, -0.1, 0.3))));
        gl_FragColor = vec4(color, 1.0);
      }`,
    }),
  );
  scene.add(sphere);
  return scene;
}

export class TraceGame {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly post: PostProcessing;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(54, 1, 0.1, 2600);
  private readonly clock = new THREE.Clock();
  private readonly scenery = new Scenery();
  private readonly explosions = new Explosions();
  private readonly audio = new GameAudio();
  private readonly reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  private groove: GrooveFrame = SILENT_GROOVE;
  private readonly threats: ThreatMarkers;
  private readonly aimMark: AimMark;
  private readonly fog = new THREE.FogExp2(0x0a0e26, 0.003);
  private readonly dust: THREE.LineSegments;
  private readonly dustPositions: Float32Array;
  private readonly dustColors: Float32Array;
  private world: World | null = null;
  private state: GameState = createGameState();

  private spawnTimer = 1.2;
  private lampTimer: number = GAME_CONFIG.lampInterval * 0.7;
  private boulderTimer = 0.5;
  private itemTimer: number = GAME_CONFIG.firstItemDelay;
  private resizePending = false;
  private drawingHeight = 1;
  private hitStop = 0;
  private endDelay = 0;
  private shake = 0;
  private impact = 0;
  private novaFlash = 0;
  private novaRadius: number | null = null;
  private readonly novaOrigin = new THREE.Vector3();
  private worldSpeed = cruiseSpeed(0);
  /** 洞窟の入口を0とした船の深さ。 */
  private travel = travelAt(0);
  private leg: LegId | null = null;
  private lock: Lock = NO_LOCK;
  private aimed: WeaponTarget | null = null;
  private ranked: readonly WeaponTarget[] = [];

  private pointerX = 0;
  private pointerY = 0;
  private targetX = SHIP_HOME.x;
  private targetY = SHIP_HOME.y;
  private readonly shipVelocity = new THREE.Vector2();
  private readonly bumpVelocity = new THREE.Vector2();
  private bumpTimer = 0;
  private bumpGap = 0;
  private pointerFiring = false;
  private spacePressed = false;
  private readonly keys = new Set<string>();
  private hudKey = '';
  private renderScale = 1;
  private frameTimeAverage = 1 / 60;
  private lastFrameTime = 0;
  private scaleCooldown = 2;
  private readonly scratch = new THREE.Vector3();
  private readonly ahead = new THREE.Vector3(0, 0, -AHEAD);
  private readonly follow = { x: SHIP_HOME.x, y: SHIP_HOME.y };
  private bossFelled = false;
  /** 広間の視点への移り具合と、弱点が開いている間に寄る具合。 */
  private hallView = 0;
  private openView = 0;
  /** 開始画面で、惑星を文字の横へ出すために視点を振る量。 */
  private titleView = 1;
  private icons: Partial<Record<ItemKind, string>> = {};

  constructor(canvas: HTMLCanvasElement, private readonly ui: UiElements) {
    this.threats = new ThreatMarkers(ui.threatMarkers);
    this.aimMark = new AimMark(ui.aimMark);
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, MAX_PIXEL_RATIO));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;
    this.scene.fog = this.fog;
    this.scene.add(this.scenery.group, this.explosions.group);
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(environmentScene(), 0.04, 1, 400).texture;
    pmrem.dispose();
    this.scene.environmentIntensity = 0.9;

    this.post = new PostProcessing(this.renderer, this.scene, this.camera);
    ({ dust: this.dust, positions: this.dustPositions, colors: this.dustColors } = this.createDust());
    this.scene.add(this.dust);
    this.bindEvents();
    this.resize();
    void this.load();
    this.renderer.setAnimationLoop(this.animate);
    if (import.meta.env.DEV) Object.assign(window, { __trace: this });
  }

  private createDust(): { dust: THREE.LineSegments; positions: Float32Array; colors: Float32Array } {
    const positions = new Float32Array(DUST_COUNT * 6);
    const colors = new Float32Array(DUST_COUNT * 6);
    for (let index = 0; index < DUST_COUNT; index += 1) {
      const x = (Math.random() - 0.5) * 90;
      const y = (Math.random() - 0.35) * 46;
      const z = -Math.random() * 180 + 14;
      positions.set([x, y, z, x, y, z - 1], index * 6);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage));
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3).setUsage(THREE.DynamicDrawUsage));
    const dust = new THREE.LineSegments(
      geometry,
      new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }),
    );
    dust.frustumCulled = false;
    return { dust, positions, colors };
  }

  private async load(): Promise<void> {
    try {
      const assets = await loadGameAssets((ratio) => this.ui.loadingProgress.style.setProperty('--loaded', `${ratio}`));
      const ship = new PlayerShip(assets.ship, this.scene, this.renderer);
      ship.root.position.copy(SHIP_HOME);
      ship.root.rotation.set(0.04, Math.PI, 0);
      this.scene.add(ship.root);
      ship.resetTrails();
      const bendAt = (z: number, out: THREE.Vector3): THREE.Vector3 => this.scenery.bendAt(z, out);
      const world: World = {
        ship,
        hazards: new HazardField(dreamTemplates(), this.scenery.air, this.scene, bendAt),
        boulders: new BoulderField(this.scenery.boulder, this.scene),
        items: new ItemField(assets.items, this.scene, this.ui.itemTags, bendAt),
        weapons: new WeaponSystem(this.scene, this.explosions, assets.items.satellite, ship, (weapon) => {
          ship.showShot();
          this.audio.shot(weapon);
        }),
        boss: new BossBattle(BOSS_RINGS, GLOW_TEXTURE(), this.scene, this.explosions),
      };
      world.hazards.keep = this.steerClear;
      world.items.keep = (lane) => this.steerClear(lane, 1.4);
      this.icons = renderItemIcons(this.renderer, assets.items);
      this.buildLegend();
      await this.prewarm(world);
      this.world = world;
      this.ui.loading.hidden = true;
      this.ui.intro.hidden = false;
      this.ui.startButton.focus();
    } catch (error) {
      console.error(error);
      this.ui.loading.innerHTML = '<div><p class="eyebrow">TRACE EFFECT</p><p>モデルを読み込めませんでした</p></div>';
    }
  }

  /**
   * 途中で初めて描く物があると、shaderの準備で画面が止まる。出てくる物を全部、読み込み中に一度描いておく。
   * 見本の材質は捨てない。捨てると、同じ種類が画面から消えるたびに準備がやり直しになる。
   */
  private async prewarm(world: World): Promise<void> {
    const staging = new THREE.Group();
    staging.position.set(0, 0, -40);
    staging.add(...world.hazards.samples(), ...world.items.samples(), ...world.weapons.samples(), ...world.boss.strikes.samples(), this.scenery.boulder.clone(true));
    this.scene.add(staging);
    const showAll = (task: () => void): void => {
      const changed: { object: THREE.Object3D; visible: boolean; culled: boolean }[] = [];
      this.scene.traverse((object) => {
        changed.push({ object, visible: object.visible, culled: object.frustumCulled });
        object.visible = true;
        object.frustumCulled = false;
      });
      task();
      for (const { object, visible, culled } of changed) Object.assign(object, { visible, frustumCulled: culled });
    };
    // 後処理の描画先へ描くときのshaderを作る。画面へ直接描くときのものとは別になる。
    let ready: Promise<unknown> = Promise.resolve();
    showAll(() => {
      this.renderer.setRenderTarget(this.post.sceneTarget);
      ready = this.renderer.compileAsync(this.scene, this.camera);
      this.renderer.setRenderTarget(null);
    });
    await ready;
    // 待つ間にも毎コマの更新が物を隠すので、描く直前にもう一度全部を見せる。
    showAll(() => this.post.render());
    staging.removeFromParent();
  }

  private bindEvents(): void {
    this.ui.startButton.addEventListener('click', (event) => {
      event.stopPropagation();
      this.start();
    });
    this.ui.retryButton.addEventListener('click', (event) => {
      event.stopPropagation();
      this.reset(retryStage(this.state));
      this.start();
    });
    this.ui.restartButton.addEventListener('click', (event) => {
      event.stopPropagation();
      this.reset(createGameState());
      this.start();
    });
    this.ui.soundButton.addEventListener('click', () => {
      this.toggleSound();
      // 射撃のSpaceでbuttonが反応しないよう、focusを残さない。
      if (this.state.phase === 'playing') this.ui.soundButton.blur();
    });
    window.addEventListener('resize', this.requestResize);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerdown', this.onPointerDown, { capture: true });
    window.addEventListener('pointerup', this.onPointerUp);
    window.addEventListener('pointercancel', this.onPointerUp);
    window.addEventListener('contextmenu', (event) => {
      if (this.state.phase === 'playing') event.preventDefault();
    });
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    document.addEventListener('visibilitychange', this.onVisibilityChange);
  }

  private readonly onPointerMove = (event: PointerEvent): void => {
    if (!event.isPrimary) return;
    if (!isContested(this.state)) return;
    this.pointerX = THREE.MathUtils.clamp((event.clientX / window.innerWidth) * 2 - 1, -1, 1);
    this.pointerY = THREE.MathUtils.clamp(1 - (event.clientY / window.innerHeight) * 2, -1, 1);
    this.targetX = this.pointerX * GAME_CONFIG.fieldWidth * 0.5;
    this.targetY = THREE.MathUtils.lerp(GAME_CONFIG.fieldMinY, GAME_CONFIG.fieldMaxY, (this.pointerY + 1) * 0.5);
  };

  private readonly onPointerDown = (event: PointerEvent): void => {
    if (event.target instanceof Node && this.ui.soundButton.contains(event.target)) return;
    // 指では右クリックが無いので、二本目の指を触れると超新星にする。
    if (!event.isPrimary) {
      if (this.state.phase === 'playing') this.triggerNova();
      return;
    }
    if (event.button === 2) {
      if (this.state.phase === 'playing') this.triggerNova();
      return;
    }
    if (event.button !== 0) return;
    if (this.state.phase === 'ready' && this.world) this.start();
    else if (this.state.phase === 'playing') this.pointerFiring = true;
  };

  private readonly onPointerUp = (event: PointerEvent): void => {
    if (!event.isPrimary) return;
    if (event.button === 0 || event.type === 'pointercancel') this.pointerFiring = false;
    this.audio.unlock();
  };

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (event.code === 'KeyM' && !event.repeat && !event.metaKey && !event.ctrlKey && !event.altKey) this.toggleSound();
    if (event.code === 'Escape' && (this.state.phase === 'playing' || this.state.phase === 'paused')) this.togglePause();
    if (this.state.phase !== 'playing') return;
    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Space'].includes(event.code)) event.preventDefault();
    this.keys.add(event.code);
    if (event.code === 'Space') this.spacePressed = true;
    if ((event.code === 'KeyB' || event.code === 'ShiftLeft' || event.code === 'ShiftRight') && !event.repeat) this.triggerNova();
  };

  private readonly onKeyUp = (event: KeyboardEvent): void => {
    this.keys.delete(event.code);
    if (event.code === 'Space') this.spacePressed = false;
  };

  private readonly onVisibilityChange = (): void => {
    this.audio.setHidden(document.hidden);
    if (!document.hidden || this.state.phase !== 'playing') return;
    this.releaseInput();
    this.togglePause();
  };

  private toggleSound(): void {
    const muted = !this.audio.muted;
    this.audio.setMuted(muted);
    this.ui.soundButton.setAttribute('aria-pressed', `${!muted}`);
    this.ui.status.textContent = muted ? '音を消した' : '音を出した';
  }

  private releaseInput(): void {
    this.keys.clear();
    this.pointerFiring = false;
    this.spacePressed = false;
  }

  /**
   * 描画先の大きさを変えると描いた絵が消える。描いた後に変えると黒いコマが画面に出るため、
   * 変更は予約だけして、次のコマを描く直前にまとめて行う。
   */
  private readonly requestResize = (): void => {
    this.resizePending = true;
  };

  private readonly resize = (): void => {
    this.resizePending = false;
    const width = window.innerWidth;
    const height = window.innerHeight;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(this.pixelRatio());
    this.renderer.setSize(width, height, false);
    this.post.setSize(width, height);
    const drawingHeight = this.renderer.getDrawingBufferSize(new THREE.Vector2()).y;
    this.drawingHeight = drawingHeight;
  };

  private pixelRatio(): number {
    return Math.min(window.devicePixelRatio, MAX_PIXEL_RATIO) * this.renderScale;
  }

  /** 実測のframe時間から描画解像度を上下させ、60fpsを保つ（dynamic resolution）。 */
  private adaptResolution(): void {
    const now = performance.now();
    const frameTime = this.lastFrameTime ? (now - this.lastFrameTime) / 1000 : 1 / 60;
    this.lastFrameTime = now;
    if (document.hidden || frameTime > 0.25) return;
    this.frameTimeAverage += (frameTime - this.frameTimeAverage) * 0.05;
    this.scaleCooldown -= frameTime;
    if (this.scaleCooldown > 0) return;
    let next = this.renderScale;
    if (this.frameTimeAverage > 1 / 50) next = Math.max(MIN_RENDER_SCALE, this.renderScale - 0.1);
    else if (this.frameTimeAverage < 1 / 58 && this.renderScale < 1) next = Math.min(1, this.renderScale + 0.05);
    if (next !== this.renderScale) {
      this.renderScale = next;
      this.scaleCooldown = 1.2;
      this.requestResize();
    }
  }

  private start(): void {
    if (this.state.phase !== 'ready' || !this.world) return;
    this.state = { ...this.state, phase: 'playing' };
    this.ui.intro.hidden = true;
    this.ui.hud.hidden = false;
    this.audio.setDepth(0);
    this.audio.start(this.state.elapsed);
    this.leg = null;
    this.announceLeg();
    this.clock.getDelta();
    this.updateHud(true);
  }

  private buildLegend(): void {
    this.ui.legend.replaceChildren(
      ...ITEM_KINDS.map((kind) => {
        const { name, effect, color } = ITEM_PRESENTATION[kind];
        const row = document.createElement('li');
        row.style.setProperty('--item-color', `#${new THREE.Color(color).getHexString()}`);
        const icon = document.createElement('img');
        icon.src = this.icons[kind] ?? '';
        icon.alt = '';
        const label = document.createElement('b');
        label.textContent = name;
        const note = document.createElement('span');
        note.textContent = effect;
        row.append(icon, label, note);
        return row;
      }),
    );
  }

  /** 画面の中央に、場所やボスの名前を出す。 */
  private showCard(eyebrow: string, title: string, line: string): void {
    this.ui.cardEyebrow.textContent = eyebrow;
    this.ui.cardTitle.textContent = title;
    this.ui.cardLine.textContent = line;
    this.ui.cardLine.hidden = line === '';
    this.ui.card.classList.remove('is-shown');
    void this.ui.card.offsetWidth;
    this.ui.card.classList.add('is-shown');
  }

  /** 場所が替わったら、右上の名前を替える。惑星が見えた所と、飛び直した所だけ、中央にも出す。 */
  private announceLeg(): void {
    const { id, name } = legAt(this.state.elapsed);
    if (id === this.leg) return;
    const first = this.leg === null;
    this.leg = id;
    this.ui.destination.textContent = name;
    if (first || id === 'approach' || id === 'dive') this.showCard('', name, '');
    this.ui.status.textContent = name;
  }

  private reset(state: GameState): void {
    this.state = state;
    this.spawnTimer = 1.2;
    this.lampTimer = GAME_CONFIG.lampInterval * 0.7;
    this.boulderTimer = 0.5;
    this.itemTimer = GAME_CONFIG.firstItemDelay;
    this.hitStop = this.endDelay = this.novaFlash = this.impact = this.shake = 0;
    this.bossFelled = false;
    this.hallView = this.openView = 0;
    this.ui.card.classList.remove('is-shown');
    this.ui.toast.classList.remove('is-shown');
    this.worldSpeed = cruiseSpeed(state.elapsed);
    this.travel = travelAt(state.elapsed);
    this.scenery.reset();
    this.novaRadius = null;
    this.releaseInput();
    this.pointerX = this.pointerY = 0;
    this.targetX = SHIP_HOME.x;
    this.targetY = SHIP_HOME.y;
    this.shipVelocity.set(0, 0);
    this.bumpTimer = this.bumpGap = 0;
    this.lock = NO_LOCK;
    this.aimed = null;
    this.ranked = [];
    if (this.world) {
      this.world.hazards.clear();
      this.world.boulders.clear();
      this.world.items.clear();
      this.world.weapons.clear();
      this.world.boss.reset();
      this.world.ship.root.position.copy(SHIP_HOME);
      this.world.ship.root.rotation.set(0.04, Math.PI, 0);
      this.world.ship.setVisible(true);
      this.world.ship.resetTrails();
    }
    this.explosions.clear();
    this.ui.end.hidden = true;
    this.ui.pause.hidden = true;
    this.ui.status.textContent = '';
    this.updateHud(true);
  }

  private togglePause(): void {
    const paused = this.state.phase === 'playing';
    this.state = { ...this.state, phase: paused ? 'paused' : 'playing' };
    if (paused) this.releaseInput();
    this.audio.setPaused(paused);
    this.ui.pause.hidden = !paused;
    this.ui.status.textContent = paused ? '一時停止' : '飛行再開';
    this.clock.getDelta();
  }

  private toast(text: string, color: number): void {
    const element = this.ui.toast;
    element.textContent = text;
    element.style.setProperty('--toast-color', `#${new THREE.Color(color).getHexString()}`);
    element.classList.remove('is-shown');
    void element.offsetWidth;
    element.classList.add('is-shown');
  }

  // ---- gameplay ----

  private get shelter(): Shelter {
    return { travel: this.travel, boulders: this.world?.boulders.boulders ?? [] };
  }

  private updatePlaying(delta: number, elapsed: number, world: World): void {
    const previousLives = this.state.lives;
    const { segment: previousSegment } = this.state;
    this.state = advanceFlight(this.state, delta);
    if (this.state.segment !== previousSegment) this.enterSegment(world);
    if (this.state.phase === 'complete') {
      this.finish(true);
      return;
    }
    const contested = isContested(this.state);
    const firing = contested && (this.pointerFiring || this.spacePressed);
    this.advanceTravel(delta);
    if (contested) this.updateInput(delta);
    else {
      this.targetX = THREE.MathUtils.damp(this.targetX, 0, 2.2, delta);
      this.targetY = THREE.MathUtils.damp(this.targetY, SHIP_HOME.y + 0.4, 2.2, delta);
    }
    this.moveShip(delta, elapsed, world.ship);
    if (contested) this.meetIce(world);
    if (this.state.segment === 'route') {
      this.announceLeg();
      this.spawnHazards(delta, world);
    }
    world.hazards.update(delta, this.onSpill);
    world.boulders.update(delta);
    this.updateNova(delta, world);
    this.updateBoss(delta, elapsed, world);
    this.checkShipCollisions(world);

    const hazards: readonly WeaponTarget[] = this.state.segment === 'boss' ? [...world.hazards.hazards, ...world.boss.targets] : world.hazards.hazards;
    if (contested && this.state.phase === 'playing') this.updateAim(delta, hazards, world);
    else this.aimed = null;
    const { shelter } = this;
    world.weapons.update(
      delta,
      elapsed,
      {
        weapon: this.state.weapon,
        level: this.state.weaponLevel,
        overdrive: this.state.overdrive > 0,
        firing: firing && this.state.phase === 'playing',
        target: this.aimed,
        ahead: this.ahead,
        ranked: this.ranked,
        hazards,
        blocked: (point) => inIce(shelter, point) || shelter.boulders.some(({ lane, radius }) => lane.distanceTo(point) < radius),
        onHold: this.onHold,
        onSweep: this.onSweep,
      },
      this.onHazardHit,
    );
    if (this.bossFelled) {
      this.bossFelled = false;
      this.state = defeatBoss(this.state, world.boss.spec.points);
      this.enterSegment(world);
    }
    this.cullHazards(world);
    const size = this.renderer.getSize(new THREE.Vector2());
    this.threats.update(world.hazards.hazards, world.ship.root.position, GAME_CONFIG.shipHitRadius, this.camera, size.x, size.y);
    for (const kind of world.items.update(delta, world.ship.root.position, this.camera, size.x, size.y)) if (isContested(this.state)) this.pickUp(kind, world);
    if (this.state.lives > previousLives && this.state.phase === 'playing') this.announceExtend(previousLives);
    this.audio.setDepth(this.state.segment === 'boss' ? 0.3 + world.boss.state.phase * 0.35 : this.state.depth / GAME_CONFIG.maxDepth);
    this.updateHud(false);
  }

  /** 道中の速さと深さは、曲と景色をそろえるため、秒だけから決める。そのあとは速さを足していく。 */
  private advanceTravel(delta: number): void {
    const { segment, segmentTime: time, elapsed } = this.state;
    if (segment === 'route') {
      this.worldSpeed = cruiseSpeed(elapsed);
      this.travel = travelAt(elapsed);
      return;
    }
    if (segment === 'depart') this.worldSpeed = BOSS_SPEED + 110 * THREE.MathUtils.smoothstep(time, 0, 3);
    else this.worldSpeed = THREE.MathUtils.damp(this.worldSpeed, segment === 'lookBack' ? 46 : segment === 'ahead' ? 34 : BOSS_SPEED, 1.6, delta);
    this.travel += this.worldSpeed * delta;
  }

  /** 狙う相手を決める。船の進む向きだけから選ぶので、視点が動いても変わらない。 */
  private updateAim(delta: number, candidates: readonly WeaponTarget[], world: World): void {
    const ship = world.ship.root.position;
    const { shelter } = this;
    const spec = weaponSpec(this.state.weapon, this.state.weaponLevel);
    const lanes = new Map(world.hazards.hazards.map((hazard) => [hazard.id, hazard]));
    const field: AimField<WeaponTarget> = {
      origin: ship,
      forward: FORWARD,
      steer: new THREE.Vector3(this.shipVelocity.x, this.shipVelocity.y, 0).divideScalar(GAME_CONFIG.keyboardMoveSpeed).clampLength(0, 1),
      range: spec.range,
      candidates,
      threatens: ({ id }) => {
        const hazard = lanes.get(id);
        return hazard !== undefined && isThreat(hazard.lane, hazard.velocity, hazard.radius, ship, GAME_CONFIG.shipHitRadius);
      },
      visible: ({ position }) => clearLine(shelter, ship, position),
    };
    const ranked = rankTargets(field);
    this.ranked = ranked.map(({ target }) => target);
    ({ lock: this.lock, target: this.aimed } = updateLock(this.lock, field, delta, ranked));
    this.scenery.bendAt(-AHEAD, this.ahead);
    this.ahead.add(this.scratch.set(ship.x, ship.y, -AHEAD));
  }

  /** 場面が替わった瞬間に一度だけ行うこと。 */
  private enterSegment(world: World): void {
    const { segment } = this.state;
    const contested = isContested(this.state);
    this.ui.hud.classList.toggle('is-watching', !contested);
    if (!contested) {
      world.weapons.clear();
      world.items.clear();
      world.boulders.clear();
      this.aimMark.hide();
      for (const hazard of [...world.hazards.hazards]) this.destroyHazard(hazard, world, false);
    }
    switch (segment) {
      case 'bossIntro':
        world.boss.reset();
        this.audio.setTrack('hush');
        this.audio.effect('bossRise');
        this.ui.destination.textContent = '眠りの広間';
        this.ui.status.textContent = `${world.boss.spec.name}が現れた`;
        break;
      case 'boss':
        this.audio.setTrack('boss');
        // 戦いの始めに、必ず一つ流す。
        this.itemTimer = 1.4;
        break;
      case 'bossDown':
        this.audio.setTrack('wake');
        this.audio.effect('bossDown');
        this.hitStop = 0.35;
        this.shake = 1.2;
        this.showCard('', '惑星が、目を覚ます', '');
        this.ui.status.textContent = `${world.boss.spec.name}が解けた`;
        break;
      case 'depart':
        world.boss.hide();
        this.scenery.openExit(this.travel);
        this.audio.effect('launch');
        break;
      case 'lookBack':
        this.ui.destination.textContent = '環の惑星';
        break;
      case 'ahead':
        this.ui.destination.textContent = '次の惑星へ';
        break;
      case 'route':
        break;
    }
    this.updateHud(true);
  }

  private updateBoss(delta: number, elapsed: number, world: World): void {
    const { boss, ship } = world;
    const { segment, segmentTime } = this.state;
    if (segment === 'bossIntro') {
      const before = segmentTime - delta;
      if (before < 2.5 && segmentTime >= 2.5) this.showCard('', boss.spec.name, boss.spec.line);
      boss.updateIntro(delta, elapsed, segmentTime / SEGMENT_TIME.bossIntro);
      this.shake = Math.max(this.shake, segmentTime > 0.6 && segmentTime < 3.6 ? 0.4 : 0);
    } else if (segment === 'boss') {
      const { events, struck } = boss.updateFight(delta, elapsed, ship.root.position, this.groove.pulse * this.motionScale(), () => this.audio.effect('bossThrow'));
      this.onBossEvents(events, world);
      if (struck) this.hitShip(world);
      this.itemTimer -= delta;
      if (this.itemTimer <= 0 && this.state.phase === 'playing') {
        this.spawnItem(world);
        this.itemTimer = GAME_CONFIG.bossItemInterval;
      }
    } else if (segment === 'bossDown') boss.updateDown(delta, elapsed, segmentTime / SEGMENT_TIME.bossDown);
  }

  private onBossEvents(events: readonly BossEvent[], world: World): void {
    for (const event of events) {
      if (event.type === 'open') {
        this.audio.effect('bossOpen');
        this.explosions.burst(world.boss.model.core, new THREE.Color(1.6, 1.1, 0.5), 50, 15, 0.5, 0.7);
      } else if (event.type === 'phase') {
        this.audio.effect('explodeBig');
        this.hitStop = 0.12;
        this.shake = Math.min(1.5, this.shake + 0.9);
        this.toast('輪が外れた', 0xbcd0ff);
      } else if (event.type === 'attack' && event.attack === 'shards') {
        const from = world.boss.model.core;
        for (const side of [-1, 0, 1]) {
          const to = new THREE.Vector3(world.ship.root.position.x * 0.5 + side * 4.2, between(GAME_CONFIG.fieldMinY, GAME_CONFIG.fieldMaxY), 0);
          const start = from.clone().add(new THREE.Vector3(side * 5, 3, 9));
          world.hazards.spawn('shard', start, to.sub(start).setLength(22));
        }
      }
    }
  }

  private readonly onHold = (target: WeaponTarget): void => {
    if (target.id > 0) (target as Hazard).held = HOLD_TIME;
  };

  private readonly onSweep = (center: THREE.Vector3, radius: number): void => {
    if (!this.world || this.state.segment !== 'boss') return;
    for (const at of this.world.boss.strikes.sweep(center, radius, radius)) {
      this.explosions.burst(at, new THREE.Color(0.6, 0.7, 1.7), 12, 8, 0.4, 0.35);
      this.audio.effect('chime');
    }
  };

  /** 窓から、破片が一つ船の方へこぼれる。 */
  private readonly onSpill = (from: Hazard): void => {
    if (!this.world || this.state.segment !== 'route') return;
    const velocity = this.world.ship.root.position.clone().sub(from.lane).setLength(26);
    this.world.hazards.spawn('shard', from.lane.clone().add(new THREE.Vector3(0, 0, 1)), velocity).age = 0.4;
  };

  private updateInput(delta: number): void {
    const axisX = Number(this.keys.has('ArrowRight') || this.keys.has('KeyD')) - Number(this.keys.has('ArrowLeft') || this.keys.has('KeyA'));
    const axisY = Number(this.keys.has('ArrowUp') || this.keys.has('KeyW')) - Number(this.keys.has('ArrowDown') || this.keys.has('KeyS'));
    const limit = GAME_CONFIG.fieldWidth * 0.5;
    if (axisX !== 0) {
      this.targetX = THREE.MathUtils.clamp(this.targetX + axisX * GAME_CONFIG.keyboardMoveSpeed * delta, -limit, limit);
      this.pointerX = this.targetX / limit;
    }
    if (axisY !== 0) {
      this.targetY = THREE.MathUtils.clamp(this.targetY + axisY * GAME_CONFIG.keyboardMoveSpeedY * delta, GAME_CONFIG.fieldMinY, GAME_CONFIG.fieldMaxY);
      this.pointerY = THREE.MathUtils.mapLinear(this.targetY, GAME_CONFIG.fieldMinY, GAME_CONFIG.fieldMaxY, -1, 1);
    }
  }

  private moveShip(delta: number, elapsed: number, ship: PlayerShip): void {
    const { position, rotation } = ship.root;
    const before = { x: position.x, y: position.y };
    // 開始前の見せる位置から、飛行の面と向きへ戻す。
    position.z = THREE.MathUtils.damp(position.z, SHIP_HOME.z, 9, delta);
    rotation.y = THREE.MathUtils.damp(rotation.y, Math.PI, 9, delta);
    this.bumpGap = Math.max(0, this.bumpGap - delta);
    if (this.bumpTimer > 0) {
      // はじかれている間は操作が効かず、そのあとは、はじかれた先から飛び直す。
      const left = this.bumpTimer / GAME_CONFIG.bumpTime;
      position.x += this.bumpVelocity.x * left * delta;
      position.y += this.bumpVelocity.y * left * delta;
      this.bumpTimer = Math.max(0, this.bumpTimer - delta);
      this.holdCourse(position);
    } else {
      position.x = THREE.MathUtils.damp(position.x, this.targetX, 9, delta);
      position.y = THREE.MathUtils.damp(position.y, this.targetY + Math.sin(elapsed * 1.7) * 0.07, 9, delta);
    }
    const step = Math.max(delta, 1e-4);
    this.shipVelocity.x = THREE.MathUtils.damp(this.shipVelocity.x, (position.x - before.x) / step, 12, delta);
    this.shipVelocity.y = THREE.MathUtils.damp(this.shipVelocity.y, (position.y - before.y) / step, 12, delta);
    rotation.z = THREE.MathUtils.damp(rotation.z, THREE.MathUtils.clamp(this.shipVelocity.x * 0.05, -0.75, 0.75), 8, delta);
    rotation.x = THREE.MathUtils.damp(rotation.x, 0.04 - THREE.MathUtils.clamp(this.shipVelocity.y * 0.03, -0.3, 0.3), 8, delta);
  }

  /** いまいる所を、進む先にする。 */
  private holdCourse({ x, y }: { x: number; y: number }): void {
    const limit = GAME_CONFIG.fieldWidth * 0.5;
    this.targetX = THREE.MathUtils.clamp(x, -limit, limit);
    this.targetY = THREE.MathUtils.clamp(y, GAME_CONFIG.fieldMinY, GAME_CONFIG.fieldMaxY);
  }

  /** 壁、柱、漂う氷に触れたら、はじく。 */
  private meetIce(world: World): void {
    const { position } = world.ship.root;
    if (this.travel > 0) {
      const kept = keepInside(position.x, position.y, this.travel, GAME_CONFIG.wallMargin);
      if (kept) {
        const push = new THREE.Vector2(kept.x - position.x, kept.y - position.y);
        position.set(kept.x, kept.y, position.z);
        this.bump(world, push.normalize(), new THREE.Vector3(kept.x - push.x * 0.8, kept.y - push.y * 0.8, -1));
      }
      for (const pillar of PILLARS) {
        if (Math.abs(pillar.depth - this.travel) > pillar.radius + 0.9) continue;
        const { distance, x, y } = pillarOffset(pillar, position.x, position.y);
        if (distance < pillar.radius + SHIP_SIDE) this.bump(world, new THREE.Vector2(x, y), new THREE.Vector3(position.x - x * 0.6, position.y - y * 0.6, -1.4));
      }
    }
    for (const { lane, radius } of world.boulders.boulders) {
      if (Math.abs(lane.z - position.z) > radius + 0.9) continue;
      const away = new THREE.Vector2(position.x - lane.x, position.y - lane.y);
      if (away.length() > radius + SHIP_SIDE) continue;
      if (away.lengthSq() < 1e-4) away.set(1, 0);
      away.normalize();
      this.bump(world, away, new THREE.Vector3(position.x - away.x * 0.6, position.y - away.y * 0.6, -1.4));
    }
  }

  private bump(world: World, way: THREE.Vector2, at: THREE.Vector3): void {
    if (this.bumpGap > 0) return;
    this.bumpGap = BUMP_GAP;
    this.bumpTimer = GAME_CONFIG.bumpTime;
    this.bumpVelocity.copy(way).multiplyScalar(GAME_CONFIG.bumpSpeed);
    this.explosions.impact(at, ICE_SPARK, new THREE.Vector3(way.x * 6, way.y * 6, 10), 2.2);
    this.explosions.burst(at, ICE_SPARK, 18, 9, 0.35, 0.4);
    this.shake = Math.min(1.4, this.shake + 0.7);
    this.audio.effect('bump');
    if (GAME_CONFIG.wallDamage > 0) this.hitShip(world);
  }

  /** 夢のかけらとアイテムを、壁と柱からよけさせる。 */
  private readonly steerClear = (lane: THREE.Vector3, radius: number): void => {
    const depth = this.travel - lane.z;
    if (depth <= 0) return;
    const room = Math.min(radius * 0.7, 1.6);
    for (const pillar of PILLARS) {
      const near = 1 - Math.abs(pillar.depth - depth) / 11;
      if (near <= 0) continue;
      const { distance, x, y } = pillarOffset(pillar, lane.x, lane.y);
      const push = (pillar.radius + radius + 0.3) * THREE.MathUtils.smoothstep(near, 0, 0.75) - distance;
      if (push > 0) lane.set(lane.x + x * push, lane.y + y * push, lane.z);
    }
    const kept = keepInside(lane.x, lane.y, depth, room);
    if (kept) lane.set(kept.x, kept.y, lane.z);
  };

  private spawnHazards(delta: number, world: World): void {
    const { elapsed } = this.state;
    const { id } = legAt(elapsed);
    const arrive = Math.abs(GAME_CONFIG.spawnZ) / (this.worldSpeed + GAME_CONFIG.hazardApproach);
    if (!mayAttack(elapsed, arrive)) return;
    const intensity = intensityAt(elapsed);
    this.spawnTimer -= delta;
    const maxHazards = Math.round(THREE.MathUtils.lerp(GAME_CONFIG.maxHazardsStart, GAME_CONFIG.maxHazardsEnd, intensity));
    if (this.spawnTimer <= 0 && world.hazards.hazards.length < maxHazards) {
      let roll = Math.random();
      const kinds = MIX[id] ?? MIX.ring!;
      const kind = (kinds.find(([, share]) => (roll -= share) <= 0) ?? kinds[0])[0];
      // 窓は手前で止まるので、並びすぎないよう一度に二つまでにする。
      this.spawnHazard(kind === 'window' && world.hazards.hazards.filter((hazard) => hazard.kind === 'window').length >= 2 ? 'shard' : kind, world);
      const interval = THREE.MathUtils.lerp(GAME_CONFIG.spawnIntervalStart, GAME_CONFIG.spawnIntervalEnd, intensity);
      this.spawnTimer = interval * between(0.65, 1.35);
    }
    this.lampTimer -= delta;
    if (this.lampTimer <= 0) {
      this.spawnHazard('lamp', world);
      this.lampTimer = GAME_CONFIG.lampInterval * between(0.8, 1.2);
    }
    this.boulderTimer -= delta;
    if (id === 'ring' && this.boulderTimer <= 0) {
      const aimed = Math.random() < 0.4;
      const { x, y } = world.ship.root.position;
      const at = new THREE.Vector3(aimed ? x + between(-1, 1) : between(-7.5, 7.5), aimed ? y : between(-2.5, 3), GAME_CONFIG.spawnZ);
      world.boulders.spawn(at, new THREE.Vector3(0, 0, this.worldSpeed), between(1.5, 2.7));
      this.boulderTimer = GAME_CONFIG.boulderInterval * between(0.7, 1.3);
    }
    this.itemTimer -= delta;
    if (this.itemTimer <= 0) {
      this.spawnItem(world);
      this.itemTimer = GAME_CONFIG.itemInterval * between(0.8, 1.2);
    }
  }

  /** アイテムは飛来物より遅く、自機が届く範囲を通るように流す。 */
  private spawnItem(world: World): void {
    const halfWidth = GAME_CONFIG.fieldWidth * 0.42;
    const start = new THREE.Vector3(between(-halfWidth, halfWidth), between(GAME_CONFIG.fieldMinY + 0.5, GAME_CONFIG.fieldMaxY), GAME_CONFIG.itemSpawnZ);
    const target = new THREE.Vector3(start.x * 0.7 + between(-1, 1), between(GAME_CONFIG.fieldMinY + 0.3, GAME_CONFIG.fieldMaxY - 0.3), SHIP_HOME.z);
    const boss = this.state.segment === 'boss';
    // ボス戦では、ボスの手前から流す。奥から流すと、輪の中を通って見えなくなる。
    if (boss) start.z = -36;
    world.items.spawn(chooseDrop(this.state, Math.random()), start, target.sub(start).setLength(boss ? 15 : GAME_CONFIG.itemSpeed));
  }

  /** 洞窟では、壁と柱にかからない所を選んで出す。空きが無ければ見送る。 */
  private spawnHazard(kind: HazardKind, world: World): void {
    const ship = world.ship.root.position;
    const { radius } = HAZARD_STATS[kind];
    const speed = this.worldSpeed + GAME_CONFIG.hazardApproach;
    const depth = this.travel - GAME_CONFIG.spawnZ;
    const inside = depth > 0;
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const goal = Math.random() < 0.45
        ? new THREE.Vector3(ship.x + between(-0.8, 0.8), ship.y + between(-0.6, 0.6), 0)
        : new THREE.Vector3(between(-6, 6), between(GAME_CONFIG.fieldMinY, GAME_CONFIG.fieldMaxY), 0);
      const halfWidth = GAME_CONFIG.fieldWidth * 0.62;
      const start = inside
        ? new THREE.Vector3(goal.x + between(-1, 1), goal.y + between(-0.6, 0.6), GAME_CONFIG.spawnZ)
        : new THREE.Vector3(between(-halfWidth, halfWidth), between(GAME_CONFIG.fieldMinY - 0.5, GAME_CONFIG.fieldMaxY + 2.5), GAME_CONFIG.spawnZ);
      if (inside) {
        if (wallRatio(start.x, start.y, depth, radius * 0.7) > 1) continue;
        const caught = PILLARS.some((pillar) => pillar.depth < depth + 4 && pillar.depth > depth - 20 && pillarOffset(pillar, start.x, start.y).distance < pillar.radius + radius);
        if (caught) continue;
      }
      world.hazards.spawn(kind, start, goal.sub(start).setLength(speed));
      return;
    }
  }

  private readonly onHazardHit = (target: WeaponTarget, damage: number, point: THREE.Vector3): void => {
    if (!this.world || target.hp <= 0) return;
    if (target.id < 0) {
      if (this.state.segment === 'boss') this.hitBoss(target.id, damage, this.world);
      return;
    }
    const hazard = target as Hazard;
    if (this.world.hazards.damage(hazard, damage)) this.destroyHazard(hazard, this.world, true);
    else {
      this.explosions.impact(point, FLASH_HIT, hazard.velocity, 0.55);
      this.audio.effect('hit');
    }
  };

  private hitBoss(id: number, damage: number, world: World): void {
    const { events, defeated } = world.boss.damage(id, damage * BOSS_POWER[this.state.weapon]);
    this.audio.effect('hit');
    this.onBossEvents(events, world);
    // 弾を数えている途中で場面を替えると、弾の一覧が消えて壊れる。印だけ付けて、あとで移る。
    if (defeated) this.bossFelled = true;
  }

  private destroyHazard(hazard: Hazard, world: World, scored: boolean): void {
    hazard.hp = 0;
    const big = hazard.kind === 'stairs' || hazard.kind === 'lamp';
    this.explosions.explode(hazard.position, hazard.radius, hazard.kind, hazard.velocity.clone().multiplyScalar(0.55));
    this.shake = Math.min(1.4, this.shake + hazard.radius * 0.12);
    this.audio.effect(big ? 'explodeBig' : 'explode');
    if (big) this.hitStop = Math.max(this.hitStop, GAME_CONFIG.hitStopDuration);
    if (hazard.kind === 'umbrella') this.audio.effect('chime');
    if (hazard.kind === 'lamp') this.audio.effect('bright');
    if (scored) {
      this.state = registerCut(this.state, HAZARD_STATS[hazard.kind].points);
      // 階段は段がばらけ、街灯は持っていた光を落とす。
      if (hazard.kind === 'stairs') {
        for (const side of [-1, 1]) {
          const velocity = hazard.velocity.clone().add(new THREE.Vector3(side * between(2, 5), between(-2, 2), 0));
          world.hazards.spawn('shard', hazard.lane.clone().add(new THREE.Vector3(side, between(-0.8, 0.8), 0)), velocity).age = 1;
        }
      }
      if (hazard.kind === 'lamp') world.items.spawn(chooseDrop(this.state, Math.random()), hazard.lane.clone(), new THREE.Vector3(0, 0, GAME_CONFIG.itemSpeed));
    }
    world.hazards.remove(hazard);
  }

  private cullHazards(world: World): void {
    for (const hazard of [...world.hazards.hazards]) if (hazard.hp <= 0 || hazard.lane.z > 16) world.hazards.remove(hazard);
  }

  private checkShipCollisions(world: World): void {
    if (this.state.invulnerable > 0 || !isContested(this.state)) return;
    const ship = world.ship.root.position;
    for (const hazard of [...world.hazards.hazards]) {
      if (hazard.hp <= 0 || Math.abs(hazard.lane.z - ship.z) > hazard.radius + 0.8) continue;
      if (Math.hypot(hazard.lane.x - ship.x, hazard.lane.y - ship.y) > hazard.radius * 0.85 + GAME_CONFIG.shipHitRadius) continue;
      this.destroyHazard(hazard, world, false);
      this.hitShip(world);
      return;
    }
  }

  /** 自機に当たった。大気の膜があれば膜が破れ、無ければ残機が減る。 */
  private hitShip(world: World): void {
    const { state, outcome } = resolveCollision(this.state);
    if (outcome === 'ignored') return;
    this.state = state;
    const ship = world.ship.root.position;
    if (outcome === 'shieldBroken') {
      world.ship.flashShield();
      this.audio.effect('shieldBreak');
      this.shake = Math.min(1.6, this.shake + 0.6);
      this.impact = Math.max(this.impact, 0.35);
      this.toast('大気の膜が破れた', ITEM_PRESENTATION.film.color);
      this.ui.status.textContent = '大気の膜が一度だけ身代わりになった';
    } else {
      this.audio.effect(outcome === 'gameover' ? 'gameover' : 'damage');
      this.shake = 1.6;
      this.impact = 1;
      world.ship.scorch();
      this.flashImpact();
      this.explosions.explode(ship, 0.9, 'ship', new THREE.Vector3(0, 0, 6));
      if (outcome === 'gameover') {
        world.ship.setVisible(false);
        world.boss.strikes.clear();
        world.weapons.clear();
        this.aimMark.hide();
        this.explosions.explode(ship, 2.2, 'ship', new THREE.Vector3(0, 0, 4));
        this.endDelay = 2.2;
        this.audio.stop(1.6);
        this.releaseInput();
        this.ui.status.textContent = '船が落ちた';
      } else {
        this.toast(`残機 ${this.state.lives}`, 0xff4a6a);
        this.ui.status.textContent = `被弾した。残機${this.state.lives}`;
      }
    }
    this.updateHud(true);
  }

  private pickUp(kind: ItemKind, world: World): void {
    const before = this.state;
    this.state = collectItem(this.state, kind);
    const presentation = ITEM_PRESENTATION[kind];
    const color = new THREE.Color(presentation.color);
    const position = world.ship.root.position;
    this.explosions.burst(position, color.clone().multiplyScalar(2), 40, 14, 0.5, 0.6);
    this.explosions.ring(position, 1, 9, 0.45, color);
    world.items.showPickup(kind, position);
    let text = `${presentation.name}　${presentation.effect}`;
    if ((WEAPON_IDS as readonly string[]).includes(kind)) {
      text = before.weapon === kind && before.weaponLevel >= GAME_CONFIG.maxWeaponLevel ? `${presentation.name} 最大 +1000` : `${presentation.name} LV${this.state.weaponLevel}`;
    } else if (this.state.score > before.score && this.state.lives === before.lives) {
      text = `${presentation.name} +${this.state.score - before.score}`;
    }
    this.audio.effect((WEAPON_IDS as readonly string[]).includes(kind) ? 'weapon' : 'item');
    this.toast(text, presentation.color);
    this.ui.status.textContent = `${presentation.name}を取得`;
    if (this.state.lives > before.lives && kind !== 'morningStar') this.announceExtend(before.lives);
    this.updateHud(true);
  }

  private announceExtend(previousLives: number): void {
    if (this.state.lives <= previousLives) return;
    this.audio.effect('extend');
    this.toast('残機が増えた', ITEM_PRESENTATION.morningStar.color);
    this.ui.status.textContent = `残機が増えた。残機${this.state.lives}`;
  }

  private triggerNova(): void {
    if (!this.world) return;
    const next = consumeNova(this.state);
    if (!next) return;
    this.state = next;
    this.novaOrigin.copy(this.world.ship.root.position);
    this.novaRadius = 0;
    this.novaFlash = 1;
    this.audio.effect('nova');
    this.shake = 1.4;
    const rose = new THREE.Color(ITEM_PRESENTATION.supernova.color).multiplyScalar(2);
    this.explosions.ring(this.novaOrigin, 2, 70, 0.9, rose);
    this.explosions.ring(this.novaOrigin, 1, 40, 0.6, new THREE.Color(2, 2, 2));
    this.explosions.burst(this.novaOrigin, rose, 160, 40, 0.6, 0.9);
    this.toast('超新星', ITEM_PRESENTATION.supernova.color);
    this.ui.status.textContent = '超新星で周囲を一掃';
    if (this.state.segment === 'boss') {
      const { events, defeated } = this.world.boss.nova();
      this.onBossEvents(events, this.world);
      if (defeated) this.bossFelled = true;
    }
    this.updateHud(true);
  }

  /** 超新星の光は速さ140で広がり、届いたものから順に壊す。 */
  private updateNova(delta: number, world: World): void {
    if (this.novaRadius === null) return;
    this.novaRadius += delta * 140;
    for (const hazard of [...world.hazards.hazards]) {
      if (hazard.hp > 0 && hazard.position.distanceTo(this.novaOrigin) < this.novaRadius) this.destroyHazard(hazard, world, true);
    }
    if (this.novaRadius > Math.abs(GAME_CONFIG.spawnZ) + 20) this.novaRadius = null;
  }

  private finish(completed: boolean): void {
    if (completed) {
      this.state = { ...this.state, phase: 'complete', score: this.state.score + clearBonus(this.state) };
      this.audio.effect('clear');
      this.audio.stop(7);
      this.world?.weapons.clear();
    }
    this.releaseInput();
    const { score, kills, retries, checkpoint, elapsed } = this.state;
    const place = completed ? '環の惑星' : this.state.segment === 'route' ? legAt(elapsed).name : '眠りの広間';
    this.ui.hud.hidden = true;
    this.ui.end.hidden = false;
    this.ui.end.dataset.result = completed ? 'complete' : 'gameover';
    this.ui.endTitle.textContent = completed ? '環の惑星が、起きた' : 'GAME OVER';
    this.ui.endNote.textContent = completed ? 'ここまでが試作です。次は、海の惑星へ。' : '光が消えた。惑星は、まだ眠っている。';
    this.ui.endScore.textContent = score.toLocaleString('en-US');
    this.ui.endKills.textContent = `${kills}`;
    this.ui.endStage.textContent = place;
    this.ui.retryButton.hidden = completed || checkpoint.elapsed === 0;
    this.ui.retryButton.textContent = `${legAt(checkpoint.elapsed).name.replace(/へ$/, '')}から`;
    this.ui.restartButton.textContent = completed ? 'もう一度' : '最初から';
    this.ui.shareButton.href = xShareUrl({ score, kills, completed, place, retries }, `${window.location.origin}${window.location.pathname}`);
    (this.ui.retryButton.hidden ? this.ui.restartButton : this.ui.retryButton).focus();
  }

  private flashImpact(): void {
    document.body.classList.remove('is-hit');
    requestAnimationFrame(() => document.body.classList.add('is-hit'));
    window.setTimeout(() => document.body.classList.remove('is-hit'), 180);
  }

  // ---- presentation ----

  private updateHud(force: boolean): void {
    const state = this.state;
    const ui = this.ui;
    ui.score.textContent = state.score.toLocaleString('en-US');
    ui.progress.style.setProperty('--flight-progress', `${state.elapsed / ROUTE_TIME}`);
    ui.overdrive.hidden = state.overdrive <= 0;
    if (state.overdrive > 0) ui.overdrive.style.setProperty('--overdrive', `${state.overdrive / GAME_CONFIG.overdriveDuration}`);
    this.updateBossHud();
    const multiplier = comboMultiplier(state.combo);
    const key = [state.lives, state.shield, state.novaStock, state.weapon, state.weaponLevel, state.combo, multiplier].join('|');
    if (!force && key === this.hudKey) return;
    this.hudKey = key;
    ui.lives.innerHTML = Array.from({ length: GAME_CONFIG.maxLives }, (_, index) => `<span class="life${index >= state.lives ? ' is-lost' : ''}"></span>`).join('');
    ui.lives.setAttribute('aria-label', `残機 ${state.lives}`);
    ui.shield.hidden = !state.shield;
    ui.nova.innerHTML = Array.from({ length: GAME_CONFIG.maxNovaStock }, (_, index) => `<i class="${index >= state.novaStock ? 'is-empty' : ''}"></i>`).join('');
    ui.nova.setAttribute('aria-label', `超新星 ${state.novaStock}`);
    const presentation = ITEM_PRESENTATION[state.weapon as WeaponId];
    ui.weapon.style.setProperty('--item-color', `#${new THREE.Color(presentation.color).getHexString()}`);
    ui.weaponName.textContent = presentation.name;
    ui.weaponEffect.textContent = presentation.effect;
    ui.weaponIcon.src = this.icons[state.weapon] ?? '';
    ui.weaponLevel.innerHTML = Array.from({ length: GAME_CONFIG.maxWeaponLevel }, (_, index) => `<i class="${index >= state.weaponLevel ? 'is-empty' : ''}"></i>`).join('');
    ui.weaponLevel.setAttribute('aria-label', `LV ${state.weaponLevel}`);
    ui.combo.hidden = state.combo < 2;
    ui.combo.textContent = `${state.combo} 連続  ×${multiplier.toFixed(1)}`;
  }

  /** ボスの体力と、いま何を撃てばよいかを出す。弱点が開いている間は、中の光を金の輪で囲む。 */
  private updateBossHud(): void {
    const { boss, bossName, bossHint, weakMark } = this.ui;
    const battle = this.world?.boss;
    const shown = this.state.segment === 'boss' && battle !== undefined;
    boss.hidden = !shown;
    weakMark.hidden = !shown || !battle.exposed;
    if (!shown) return;
    const { state, spec } = battle;
    bossName.textContent = spec.name;
    boss.style.setProperty('--hp', `${state.hp / spec.hp}`);
    boss.style.setProperty('--loosened', `${battle.exposed ? 1 : Math.min(1, state.loosened / spec.phases[state.phase].guard)}`);
    boss.dataset.posture = battle.exposed ? 'open' : state.posture;
    bossHint.textContent = battle.strikes.threatened ? '紅い印から離れる' : battle.exposed ? '中の光を撃つ' : state.posture === 'stagger' ? '輪が外れた' : '輪を撃つと、早く開く';
    if (weakMark.hidden) return;
    const { width, height } = this.renderer.getSize(new THREE.Vector2());
    const center = this.scratch.copy(battle.model.core).project(this.camera);
    const x = (center.x * 0.5 + 0.5) * width;
    const y = (-center.y * 0.5 + 0.5) * height;
    const top = this.scratch.copy(battle.model.core).setY(battle.model.core.y + battle.model.coreRadius).project(this.camera);
    weakMark.style.setProperty('--size', `${Math.max(46, (y - (-top.y * 0.5 + 0.5) * height) * 2.3).toFixed(1)}px`);
    // transformで動かすと、脈のscaleが位置にも掛かってずれる。
    weakMark.style.translate = `calc(${x.toFixed(1)}px - 50%) calc(${y.toFixed(1)}px - 50%)`;
  }

  private updateDust(delta: number): void {
    const speed = this.worldSpeed * 1.5;
    const length = 0.4 + speed * 0.05;
    const brightness = 0.12 + this.state.depth * 0.05 + (this.state.overdrive > 0 ? 0.2 : 0);
    const positions = this.dustPositions;
    const colors = this.dustColors;
    for (let index = 0; index < DUST_COUNT; index += 1) {
      const i6 = index * 6;
      let z = positions[i6 + 2] + speed * delta;
      if (z > 14) {
        z -= 180;
        positions[i6] = positions[i6 + 3] = (Math.random() - 0.5) * 90;
        positions[i6 + 1] = positions[i6 + 4] = (Math.random() - 0.4) * 50;
      }
      positions[i6 + 2] = z;
      positions[i6 + 5] = z - length;
      const near = THREE.MathUtils.clamp((z + 160) / 170, 0, 1);
      const value = brightness * near * near;
      colors[i6] = value * 0.72;
      colors[i6 + 1] = value * 0.88;
      colors[i6 + 2] = value * 1.1;
      colors[i6 + 3] = colors[i6 + 4] = colors[i6 + 5] = 0;
    }
    this.dust.geometry.attributes.position.needsUpdate = true;
    this.dust.geometry.attributes.color.needsUpdate = true;
  }

  private updateCamera(delta: number, elapsed: number): void {
    const { state, camera } = this;
    const ship = state.phase === 'ready' ? SHIP_HOME : (this.world?.ship.root.position ?? SHIP_HOME);
    this.follow.x = THREE.MathUtils.damp(this.follow.x, ship.x, 5, delta);
    this.follow.y = THREE.MathUtils.damp(this.follow.y, ship.y, 5, delta);
    this.shake = Math.max(0, this.shake - delta * 2.2);
    const motion = this.motionScale();
    const amount = this.shake * this.shake * 0.35 * motion;
    // 被弾の揺れは不規則な横揺れ、拍の揺れは前へ踏み込む規則的な沈みにして区別する。
    const beat = this.groove.pulse * motion;
    const fighting = state.segment === 'boss' && (state.phase === 'playing' || state.phase === 'gameover');
    this.hallView = THREE.MathUtils.damp(this.hallView, state.segment === 'route' ? 0 : 1, 2.5, delta);
    this.openView = THREE.MathUtils.damp(this.openView, fighting && this.world?.boss.exposed ? 1 : 0, 3, delta);
    const view = chaseView(state.elapsed, this.travel, this.follow, this.hallView);
    camera.position.set(...view.position);
    this.scratch.set(...view.target);
    this.titleView = state.phase === 'ready' ? 1 : THREE.MathUtils.damp(this.titleView, 0, 1.8, delta);
    if (camera.aspect >= SHOWCASE_MIN_ASPECT) this.scratch.x -= this.titleView * 13;
    let fov = view.fov - this.openView * 1.5 * motion - beat * 0.9;
    camera.position.z -= this.openView * 1.1 * motion;
    const shot = state.phase === 'playing' || state.phase === 'complete' ? this.currentShot(ship) : null;
    if (shot) {
      const keep = new THREE.Vector3(...shot.position);
      camera.position.lerp(keep, shot.weight);
      this.scratch.lerp(keep.set(...shot.target), shot.weight);
      fov = THREE.MathUtils.lerp(fov, shot.fov, shot.weight);
    }
    camera.position.x += (Math.random() - 0.5) * amount;
    camera.position.y += (Math.random() - 0.5) * amount - beat * 0.1;
    camera.lookAt(this.scratch);
    camera.rotateZ(-(this.world?.ship.root.rotation.z ?? 0) * 0.06 + Math.sin(elapsed * 0.4) * 0.004 + (this.groove.index % 2 === 0 ? 1 : -1) * beat * 0.005);
    camera.fov = fitFov(fov, camera.aspect);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    this.explosions.setViewport(this.drawingHeight, camera.fov);
    this.scenery.aimKey(camera);
  }

  private currentShot(ship: THREE.Vector3): Shot | null {
    const boss = this.world?.boss.state;
    return cinematicShot(this.state, ship, { staggerTime: boss?.posture === 'stagger' ? boss.postureTime : null, staggerLength: STAGGER_TIME }, this.reducedMotion.matches);
  }

  private updateAimMark(delta: number): void {
    if (this.state.phase !== 'playing' || !isContested(this.state)) {
      this.aimMark.hide();
      return;
    }
    const { x, y } = this.renderer.getSize(new THREE.Vector2());
    this.aimMark.update(this.aimed, this.ahead, this.camera, x, y, delta);
  }

  private motionScale(): number {
    return this.reducedMotion.matches ? REDUCED_MOTION_SCALE : 1;
  }

  private updatePost(elapsed: number, delta: number): void {
    this.impact = Math.max(0, this.impact - delta * 2.4);
    this.novaFlash = Math.max(0, this.novaFlash - delta * 2.8);
    const bloomBoost = this.state.depth * 0.03 + (this.state.overdrive > 0 ? 0.1 : 0) + this.novaFlash * 0.3 + this.groove.pulse * this.motionScale() * 0.16;
    this.post.update(elapsed, this.impact, Math.pow(this.novaFlash, 3) * 0.45, bloomBoost);
  }

  private readonly animate = (): void => {
    this.adaptResolution();
    if (this.resizePending) this.resize();
    const rawDelta = Math.min(this.clock.getDelta(), 0.05);
    const elapsed = this.clock.elapsedTime;
    let delta = rawDelta;
    if (this.hitStop > 0) {
      this.hitStop -= rawDelta;
      delta = rawDelta * 0.08;
    }
    this.groove = this.audio.groove();
    const { world } = this;
    const { phase } = this.state;
    if (phase !== 'playing' && phase !== 'paused') this.threats.clear();
    if (phase !== 'paused') {
      if (world && phase === 'playing') this.updatePlaying(delta, elapsed, world);
      else if (phase === 'complete') this.advanceTravel(delta);
      else if (world && phase === 'gameover') {
        world.hazards.update(delta);
        world.boulders.update(delta);
        this.cullHazards(world);
        world.items.clear();
        if (this.endDelay > 0) {
          this.endDelay -= delta;
          if (this.endDelay <= 0) this.finish(false);
        }
      }
      this.scenery.travel = this.travel;
      this.scenery.update(delta, this.state, this.worldSpeed, this.reducedMotion.matches);
      this.fog.color.copy(this.scenery.air.fog.value);
      this.fog.density = this.scenery.air.fogDensity.value * 0.6;
      if (world) this.updateShip(delta, elapsed, world);
      world?.items.updatePickups(delta, world.ship.root.position);
      this.updateDust(delta);
      this.updateCamera(rawDelta, elapsed);
      this.explosions.update(delta, this.camera);
      this.updateAimMark(rawDelta);
    }
    this.updatePost(elapsed, rawDelta);
    this.post.render();
  };

  private updateShip(delta: number, elapsed: number, { ship }: World): void {
    const { phase, segment } = this.state;
    ship.update(delta, elapsed, {
      throttle: 1 + Math.min(0.4, Math.abs(this.shipVelocity.x) * 0.03) + (segment === 'depart' ? 0.3 : segment === 'lookBack' ? 1.8 : 0),
      overdrive: this.state.overdrive > 0,
      invulnerable: this.state.invulnerable > 0 && phase === 'playing',
      pulse: this.groove.pulse * this.motionScale(),
      // 外から船を見る場面では、船首の色を消す。色の付いた先が噴射に見えるため。
      weaponColor: segment === 'lookBack' ? 0x3a4458 : ITEM_PRESENTATION[this.state.weapon].color,
      worldSpeed: this.worldSpeed,
      camera: this.camera,
      exhaust: this.explosions.glow,
    });
    if (phase === 'ready') {
      const showcase = this.camera.aspect >= SHOWCASE_MIN_ASPECT;
      ship.root.position.copy(showcase ? SHIP_SHOWCASE : SHIP_HOME);
      ship.root.position.y += Math.sin(elapsed * 1.2) * 0.12;
      ship.root.rotation.set(0.04, Math.PI + (showcase ? Math.sin(elapsed * 0.45) * 0.7 : 0), Math.sin(elapsed * 0.7) * 0.08);
    }
    // 見せ場では、膜が船を隠すので消しておく。
    ship.setShield(this.state.shield && (segment === 'route' || segment === 'boss'));
  }
}
