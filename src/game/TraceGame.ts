import * as THREE from 'three';
import { loadGameAssets } from './assets';
import { GAME_CONFIG, HAZARD_STATS, ITEM_PRESENTATION, type HazardKind, ITEM_KINDS, type ItemKind, WEAPON_IDS, type WeaponId } from './config';
import { SILENT_GROOVE, type GrooveFrame } from './audio/beat';
import { GameAudio } from './audio/GameAudio';
import { ClubLasers } from './fx/ClubLasers';
import { Explosions } from './fx/Explosions';
import { BossBattle } from './bosses/BossBattle';
import { STAGGER_TIME, type BossEvent } from './bosses/logic';
import { BOSS_WRAP } from './bosses/specs';
import { cinematicShot, passageLight } from './camera';
import { HazardField, type Hazard } from './Hazards';
import { renderItemIcons } from './itemIcons';
import { ItemField } from './ItemField';
import { stageLook, type JourneyLook } from './journey';
import { chooseDrop } from './drops';
import { GLOW_TEXTURE, PlayerShip } from './PlayerShip';
import { BudBackdrop, LIGHT_DIRECTION, WATER_Y, type WaterBody } from './render/BudBackdrop';
import { PostProcessing } from './render/PostProcessing';
import { ThreatMarkers } from './ThreatMarkers';
import { xShareUrl } from './share';
import { inVista, stageAt, stageIntensity, STAGES } from './stages';
import { advanceFlight, clearBonus, collectItem, comboMultiplier, consumeNova, createGameState, defeatBoss, isContested, registerCut, resolveCollision, retryStage, SEGMENT_TIME, type GameState } from './state';
import { BOSS_POWER } from './weapons';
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
  passage: HTMLElement;
  shareButton: HTMLAnchorElement;
  soundButton: HTMLButtonElement;
  status: HTMLElement;
}

interface World {
  ship: PlayerShip;
  hazards: HazardField;
  items: ItemField;
  weapons: WeaponSystem;
  boss: BossBattle;
}

const SHIP_HOME = new THREE.Vector3(0, -1.65, 0);
/** 開始前に自機の形を見せる位置。操作説明と重ならない右側の手前に置く。 */
const SHIP_SHOWCASE = new THREE.Vector3(4.1, 2.0, 4.2);
const SHOWCASE_MIN_ASPECT = 1.35;
// やや高い位置から見下ろし、高さと奥行きを画面上で分ける。
const CAMERA_HOME = new THREE.Vector3(0, 6.5, 13.2);
const CAMERA_TARGET = new THREE.Vector3(0, -0.45, -14);
/**
 * つぼみの口の光が見える向き（CAMERA_HOMEから、奥行き1あたりの横と縦）。
 * 飛来物は画面中央の奥から来るので、重ならない右上へ外す。満開のときだけ中央へ降りてくる。
 */
const STAR_BEARING = new THREE.Vector2(0.22, 0.096);
/** 満開の場面で、花びらが倒れきるまでの秒数。 */
const BLOOM_DURATION = 4.2;
/** クリア後に自機が降りる水面の場所。 */
const LANDING = new THREE.Vector3(0, WATER_Y + 0.75, -11);
/** ボス戦のあいだの、いつもの視点からの差。高さと引きと、見上げる量と、画角。 */
const BOSS_VIEW = { lift: 0.4, back: 2.2, look: 3.6, fov: 6 };
/** 弱点が開いている間に寄る距離。 */
const OPEN_DOLLY = 1.1;
/** 見せ場の前に飛来物を止める秒数。出てから自機に届くまでの時間より長くする。 */
const VISTA_LEAD = 4.6;
/** 見せ場の終わりより早く出し始める秒数。届くころには、いつもの視点に戻っている。 */
const VISTA_RESUME = 2;
const DUST_COUNT = 900;
const FLASH_HIT = new THREE.Color(1.0, 0.84, 0.6);
const MAX_PIXEL_RATIO = 1.5;
const MIN_RENDER_SCALE = 0.55;
const CAMERA_FOV = 54;
/** 視差軽減の設定で、揺れと拍の明滅に掛ける係数。 */
const REDUCED_MOTION_SCALE = 0.2;

export class TraceGame {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly post: PostProcessing;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(CAMERA_FOV, 1, 0.1, 2600);
  private readonly clock = new THREE.Clock();
  private readonly backdrop = new BudBackdrop(stageLook(0, 0));
  private readonly explosions = new Explosions();
  private readonly lasers = new ClubLasers();
  private readonly audio = new GameAudio();
  private readonly reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  private groove: GrooveFrame = SILENT_GROOVE;
  private readonly threats: ThreatMarkers;
  private readonly hemiLight = new THREE.HemisphereLight(0xdcecff, 0x2c3a62, 0.6);
  private readonly sunLight = new THREE.DirectionalLight(0xffe2bc, 3.4);
  private readonly keyLight = new THREE.DirectionalLight(0xf2f6ff, 2.3);
  private readonly bounceLight = new THREE.DirectionalLight(0x4f8dff, 1.2);
  private readonly fog: THREE.FogExp2;
  private readonly reticle = new THREE.Group();
  private readonly targetStar = new THREE.Group();
  private readonly dust: THREE.LineSegments;
  private readonly dustPositions: Float32Array;
  private readonly dustColors: Float32Array;
  private world: World | null = null;
  private state: GameState = createGameState();

  private spawnTimer = 1.2;
  private nectarTimer: number = GAME_CONFIG.nectarInterval * 0.6;
  private itemTimer: number = GAME_CONFIG.firstItemDelay;
  private resizePending = false;
  private hitStop = 0;
  private approachTime = 0;
  /** 満開の場面の進み。0で閉じ、1で花びらが倒れきる。 */
  private bloom = 0;
  private landingTime = 0;
  private endDelay = 0;
  private shake = 0;
  private impact = 0;
  private novaFlash = 0;
  private novaRadius: number | null = null;
  private readonly novaOrigin = new THREE.Vector3();
  private worldSpeed: number = GAME_CONFIG.hazardSpeedStart;

  private pointerX = 0;
  private pointerY = 0;
  private targetX = SHIP_HOME.x;
  private targetY = SHIP_HOME.y;
  private shipVelocityX = 0;
  private pointerFiring = false;
  private spacePressed = false;
  private readonly keys = new Set<string>();
  private hudKey = '';
  private renderScale = 1;
  private frameTimeAverage = 1 / 60;
  private lastFrameTime = 0;
  private scaleCooldown = 2;
  private readonly scratch = new THREE.Vector3();
  private readonly scratch2 = new THREE.Vector2();
  private readonly scratch3 = new THREE.Vector3();
  private readonly aimPoint = new THREE.Vector3();
  private cameraFollowX = 0;
  private cameraFollowY = SHIP_HOME.y;
  private bossFelled = false;
  private bossView = 0;
  private openView = 0;
  private starDistance = 153;
  private stageKey = '';
  private icons: Partial<Record<ItemKind, string>> = {};

  constructor(canvas: HTMLCanvasElement, private readonly ui: UiElements) {
    this.threats = new ThreatMarkers(ui.threatMarkers);
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, MAX_PIXEL_RATIO));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.fog = new THREE.FogExp2(0x4f9a9c, 0.003);
    this.scene.fog = this.fog;
    this.camera.position.copy(CAMERA_HOME);
    this.camera.lookAt(CAMERA_TARGET);

    this.scene.add(this.backdrop.group, this.lasers.mesh, this.explosions.group);
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(this.backdrop.createEnvironmentScene(), 0.04, 1, 4000).texture;
    pmrem.dispose();
    this.scene.environmentIntensity = 0.9;

    this.post = new PostProcessing(this.renderer, this.scene, this.camera);
    ({ dust: this.dust, positions: this.dustPositions, colors: this.dustColors } = this.createDust());
    this.scene.add(this.dust);
    this.buildLights();
    this.createTargetStar();
    this.createReticle();
    this.bindEvents();
    this.resize();
    void this.load();
    this.renderer.setAnimationLoop(this.animate);
    if (import.meta.env.DEV) Object.assign(window, { __trace: this });
  }

  private buildLights(): void {
    this.scene.add(this.hemiLight);
    // つぼみの口から差す光。手前から見ると自機と飛来物の輪郭に光が回る。
    this.sunLight.position.copy(LIGHT_DIRECTION).multiplyScalar(60);
    this.scene.add(this.sunLight);
    // カメラ左上後方からのkey。形状の読みやすさを担う。
    this.keyLight.position.set(-8, 12, 14);
    this.scene.add(this.keyLight);
    // 露の水面から返る青い照り返し。
    this.bounceLight.position.set(10, -6, -4);
    this.scene.add(this.bounceLight);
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

  private createTargetStar(): void {
    const glow = (color: number, gain: number, scale: number) => {
      const sprite = new THREE.Sprite(
        new THREE.SpriteMaterial({ map: GLOW_TEXTURE(), color: new THREE.Color(color).multiplyScalar(gain), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false }),
      );
      sprite.scale.setScalar(scale);
      return sprite;
    };
    this.targetStar.add(glow(0xfffbee, 5, 1.5), glow(0xfff0c8, 0.9, 5), glow(0xbfe4ff, 0.16, 15));
    this.placeTargetStar(-140);
    this.scene.add(this.targetStar);
  }

  private placeTargetStar(z: number): void {
    this.starDistance = CAMERA_HOME.z - z;
    // 縦長の画面では、右上のボタンに隠れないよう中央へ寄せる。
    const side = Math.min(STAR_BEARING.x, this.camera.aspect * 0.2);
    this.backdrop.aim(this.scratch2.set(side, STAR_BEARING.y), CAMERA_HOME);
  }

  /** 視点がどこへ動いても、光の粒をつぼみの口の向きに重ねる。 */
  private followMouth(): void {
    this.scratch.subVectors(this.backdrop.mouth, this.camera.position).normalize();
    this.targetStar.position.copy(this.camera.position).addScaledVector(this.scratch, this.starDistance);
  }

  private createReticle(): void {
    const material = new THREE.LineBasicMaterial({ color: new THREE.Color(0xffffff).multiplyScalar(1.6), transparent: true, opacity: 0.85, fog: false });
    const ring = new THREE.EllipseCurve(0, 0, 0.55, 0.55, 0, Math.PI * 2).getPoints(48).map((point) => new THREE.Vector3(point.x, point.y, 0));
    this.reticle.add(new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(ring), material));
    const ticks: THREE.Vector3[] = [];
    for (let index = 0; index < 4; index += 1) {
      const angle = (index / 4) * Math.PI * 2;
      const direction = new THREE.Vector3(Math.cos(angle), Math.sin(angle), 0);
      ticks.push(direction.clone().multiplyScalar(0.7), direction.clone().multiplyScalar(1.05));
    }
    this.reticle.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(ticks), material));
    this.reticle.position.set(0, -0.4, -20);
    this.reticle.visible = false;
    this.scene.add(this.reticle);
  }

  private async load(): Promise<void> {
    try {
      const assets = await loadGameAssets((ratio) => this.ui.loadingProgress.style.setProperty('--loaded', `${ratio}`));
      const ship = new PlayerShip(assets.ship, this.scene, this.renderer);
      ship.root.position.copy(SHIP_HOME);
      ship.root.rotation.set(0.04, Math.PI, 0);
      this.scene.add(ship.root);
      ship.resetTrails();
      const world: World = {
        ship,
        hazards: new HazardField(assets, this.scene),
        items: new ItemField(assets.items, this.scene, this.ui.itemTags),
        weapons: new WeaponSystem(this.scene, this.explosions, assets.vineShot, ship, (weapon) => {
          ship.showShot();
          this.audio.shot(weapon);
        }),
        boss: new BossBattle(BOSS_WRAP, this.backdrop.paintWorld, GLOW_TEXTURE(), this.scene, this.explosions),
      };
      this.backdrop.addReflected(world.boss.model.mirror);
      this.icons = renderItemIcons(this.renderer, assets.items);
      this.buildLegend();
      await this.prewarm(assets, world);
      this.world = world;
      this.ui.loading.hidden = true;
      this.ui.intro.hidden = false;
      this.ui.startButton.focus();
    } catch (error) {
      console.error(error);
      this.ui.loading.innerHTML = '<div><p class="eyebrow">TRACE EFFECT</p><p>モデルを読み込めませんでした</p></div>';
    }
  }

  /** 最初の撃破や取得でshader compileの引っかかりが出ないよう、代表物を一度描いておく。 */
  private async prewarm(assets: Awaited<ReturnType<typeof loadGameAssets>>, world: World): Promise<void> {
    const staging = new THREE.Group();
    staging.position.set(0, 0, -40);
    for (const template of [...Object.values(assets.hazards), ...Object.values(assets.items), assets.vineShot, ...world.boss.strikes.samples()]) {
      staging.add(template.clone(true));
    }
    this.scene.add(staging);
    const hidden: THREE.Object3D[] = [];
    this.explosions.group.traverse((child) => {
      if (!child.visible) {
        child.visible = true;
        hidden.push(child);
      }
    });
    world.boss.model.visible = true;
    await this.renderer.compileAsync(this.scene, this.camera);
    world.boss.model.visible = false;
    for (const child of hidden) child.visible = false;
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
    // 指では右クリックが無いので、二本目の指を触れると開花にする。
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
    this.explosions.setViewport(drawingHeight, this.camera.fov);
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
    this.reticle.visible = true;
    this.audio.setDepth(0);
    this.audio.start();
    // 途中のステージから始めるときは、場所を見渡す場面から入る。
    if (this.state.segment === 'route') this.announceStage();
    else this.enterSegment(this.world);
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

  private announceStage(): void {
    const { name } = stageAt(this.state.stage);
    this.showCard(`STAGE ${this.state.stage + 1}`, name, '');
    this.ui.status.textContent = `ステージ${this.state.stage + 1} ${name}`;
  }

  private reset(state: GameState): void {
    this.state = state;
    this.spawnTimer = 1.2;
    this.nectarTimer = GAME_CONFIG.nectarInterval * 0.6;
    this.itemTimer = GAME_CONFIG.firstItemDelay;
    this.hitStop = 0;
    this.approachTime = 0;
    this.bloom = 0;
    this.landingTime = 0;
    this.bossFelled = false;
    this.bossView = this.openView = 0;
    this.ui.card.classList.remove('is-shown');
    this.ui.toast.classList.remove('is-shown');
    this.worldSpeed = GAME_CONFIG.hazardSpeedStart;
    this.backdrop.setLanding(0, 0, 0);
    this.endDelay = 0;
    this.novaRadius = null;
    this.novaFlash = 0;
    this.impact = 0;
    this.shake = 0;
    this.releaseInput();
    this.pointerX = 0;
    this.pointerY = 0;
    this.targetX = SHIP_HOME.x;
    this.targetY = SHIP_HOME.y;
    this.shipVelocityX = 0;
    if (this.world) {
      this.world.hazards.clear();
      this.world.items.clear();
      this.world.weapons.clear();
      this.world.boss.reset();
      this.world.ship.root.position.copy(SHIP_HOME);
      this.world.ship.root.rotation.set(0.04, Math.PI, 0);
      this.world.ship.setVisible(true);
      this.world.ship.resetTrails();
    }
    this.explosions.clear();
    this.placeTargetStar(-140);
    this.targetStar.scale.setScalar(1);
    this.ui.end.hidden = true;
    this.ui.pause.hidden = true;
    this.ui.hud.classList.remove('is-approaching');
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

  private updatePlaying(delta: number, elapsed: number, world: World): void {
    const previousLives = this.state.lives;
    const { segment: previousSegment } = this.state;
    this.state = advanceFlight(this.state, delta);
    if (this.state.phase === 'approach') {
      this.beginApproach(world);
      return;
    }
    if (this.state.segment !== previousSegment) this.enterSegment(world);
    const contested = isContested(this.state);
    const firing = contested && (this.pointerFiring || this.spacePressed);
    const intensity = stageIntensity(this.state.stage, this.state.elapsed);
    this.worldSpeed = THREE.MathUtils.damp(this.worldSpeed, this.cruiseSpeed(intensity), 2.4, delta);
    if (contested) this.updateInput(delta);
    else {
      this.targetX = THREE.MathUtils.damp(this.targetX, 0, 2.2, delta);
      this.targetY = THREE.MathUtils.damp(this.targetY, SHIP_HOME.y + 0.8, 2.2, delta);
    }
    this.moveShip(delta, elapsed, world.ship);
    if (this.state.segment === 'route') this.spawnHazards(delta, intensity, world);
    world.hazards.update(delta);
    this.updateNova(delta, world);
    this.updateBoss(delta, elapsed, world);
    this.checkShipCollisions(world);

    this.aimPoint.copy(this.reticle.position);
    world.weapons.update(
      delta,
      elapsed,
      {
        weapon: this.state.weapon,
        level: this.state.weaponLevel,
        overdrive: this.state.overdrive > 0,
        firing: firing && this.state.phase === 'playing',
        aimPoint: this.aimPoint,
        hazards: this.state.segment === 'boss' ? [...world.hazards.hazards, ...world.boss.targets] : world.hazards.hazards,
        onSweep: this.onSweep,
      },
      this.camera,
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
    this.audio.setLaser(this.state.phase === 'playing' && this.state.weapon === 'sun' && firing);
    this.audio.setDepth(this.state.segment === 'boss' ? 0.3 + world.boss.state.phase * 0.35 : this.state.depth / GAME_CONFIG.maxDepth);
    this.updateHud(false);
  }

  private cruiseSpeed(intensity: number): number {
    switch (this.state.segment) {
      case 'route':
        return THREE.MathUtils.lerp(GAME_CONFIG.hazardSpeedStart, GAME_CONFIG.hazardSpeedEnd, intensity);
      case 'boss':
        return 15;
      case 'bossIntro':
        return 11;
      case 'bossDown':
        return 5;
      case 'depart':
        return 95;
      case 'arrive':
        return 42;
    }
  }

  /** 場面が替わった瞬間に一度だけ行うこと。 */
  private enterSegment(world: World): void {
    const { segment } = this.state;
    const contested = isContested(this.state);
    this.reticle.visible = contested;
    this.ui.hud.classList.toggle('is-watching', !contested);
    if (!contested) {
      world.weapons.clear();
      world.items.clear();
      for (const hazard of [...world.hazards.hazards]) this.destroyHazard(hazard, world, false);
    }
    switch (segment) {
      case 'bossIntro':
        world.boss.reset();
        this.audio.setTrack('hush');
        this.audio.effect('bossRise');
        this.ui.status.textContent = `${world.boss.spec.name}が現れた`;
        break;
      case 'boss':
        this.audio.setTrack('boss');
        // 戦いの始めに、必ず一つ流す。
        this.itemTimer = 1.4;
        break;
      case 'bossDown':
        this.audio.setTrack('hush');
        this.audio.effect('bossDown');
        this.hitStop = 0.35;
        this.shake = 1.4;
        this.showCard('', `${world.boss.spec.name}が、ほどけた`, '');
        this.ui.status.textContent = `${world.boss.spec.name}を倒した`;
        break;
      case 'depart':
        this.audio.setTrack('hush');
        this.audio.effect('launch');
        break;
      case 'arrive':
        world.boss.hide();
        this.announceStage();
        break;
      case 'route':
        this.audio.setTrack('route');
        this.spawnTimer = 0.4;
        this.itemTimer = GAME_CONFIG.firstItemDelay;
        break;
    }
    this.updateHud(true);
  }

  private updateBoss(delta: number, elapsed: number, world: World): void {
    const { boss, ship } = world;
    const { segment, segmentTime } = this.state;
    if (segment === 'bossIntro') {
      const before = segmentTime - delta;
      if (before < 2.3 && segmentTime >= 2.3) this.showCard('', boss.spec.name, boss.spec.line);
      boss.updateIntro(delta, elapsed, segmentTime / SEGMENT_TIME.bossIntro);
      this.shake = Math.max(this.shake, segmentTime > 0.6 && segmentTime < 3.6 ? 0.55 : 0);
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
    else if (segment === 'depart') boss.drift(this.worldSpeed * 0.72 * delta);
  }

  private onBossEvents(events: readonly BossEvent[], world: World): void {
    for (const event of events) {
      if (event.type === 'open') {
        this.audio.effect('bossOpen');
        this.explosions.burst(world.boss.model.core, new THREE.Color(1.6, 1.2, 0.5), 50, 15, 0.5, 0.7);
      } else if (event.type === 'phase') {
        this.audio.effect('explodeBig');
        this.hitStop = 0.12;
        this.shake = Math.min(1.5, this.shake + 0.9);
        this.toast('葉が離れた', 0xffe0a0);
      } else if (event.type === 'attack' && event.attack === 'fluff') {
        const from = world.boss.model.core;
        for (const side of [-1, 0, 1]) {
          const to = new THREE.Vector3(world.ship.root.position.x * 0.5 + side * 4.2, THREE.MathUtils.randFloat(GAME_CONFIG.fieldMinY, GAME_CONFIG.fieldMaxY), 0);
          const start = from.clone().add(new THREE.Vector3(side * 5, 3, 3));
          world.hazards.spawn('fluff', start, to.sub(start).normalize().multiplyScalar(24));
        }
      }
    }
  }

  private readonly onSweep = (center: THREE.Vector3, radius: number): void => {
    if (!this.world || this.state.segment !== 'boss') return;
    for (const at of this.world.boss.strikes.sweep(center, radius, 2)) {
      this.explosions.burst(at, new THREE.Color(0.5, 1, 1.6), 12, 8, 0.4, 0.35);
      this.audio.effect('chime');
    }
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
    const root = ship.root;
    const previousX = root.position.x;
    // 開始前の見せる位置から、飛行の面と向きへ戻す。
    root.position.z = THREE.MathUtils.damp(root.position.z, SHIP_HOME.z, 9, delta);
    root.rotation.y = THREE.MathUtils.damp(root.rotation.y, Math.PI, 9, delta);
    root.position.x = THREE.MathUtils.damp(root.position.x, this.targetX, 9, delta);
    root.position.y = THREE.MathUtils.damp(root.position.y, this.targetY + Math.sin(elapsed * 1.7) * 0.07, 9, delta);
    this.shipVelocityX = THREE.MathUtils.damp(this.shipVelocityX, (root.position.x - previousX) / Math.max(delta, 1e-4), 12, delta);
    root.rotation.z = THREE.MathUtils.damp(root.rotation.z, THREE.MathUtils.clamp(this.shipVelocityX * 0.05, -0.75, 0.75), 8, delta);
    root.rotation.x = THREE.MathUtils.damp(root.rotation.x, 0.04 - (this.targetY - root.position.y) * 0.12, 8, delta);
    this.reticle.position.x = THREE.MathUtils.damp(this.reticle.position.x, this.targetX * 1.25, 18, delta);
    this.reticle.position.y = THREE.MathUtils.damp(this.reticle.position.y, this.targetY + 1.6, 18, delta);
  }

  private spawnHazards(delta: number, intensity: number, world: World): void {
    // 見せ場の間と、道中の終わりでは、画面に残らないよう早めに止める。
    const { stage, elapsed } = this.state;
    const quiet = (time: number) => inVista(stage, time) || time >= stageAt(stage).duration;
    if (quiet(elapsed + VISTA_LEAD) || (inVista(stage, elapsed) && inVista(stage, elapsed + VISTA_RESUME))) return;
    this.spawnTimer -= delta;
    const maxHazards = Math.round(THREE.MathUtils.lerp(GAME_CONFIG.maxHazardsStart, GAME_CONFIG.maxHazardsEnd, intensity));
    if (this.spawnTimer <= 0 && world.hazards.hazards.length < maxHazards) {
      const roll = Math.random();
      const sproutShare = 0.2 + intensity * 0.15;
      const kind: HazardKind =
        roll < sproutShare ? 'sprout' : roll < sproutShare + 0.16 ? 'pod' : roll < sproutShare + 0.5 ? 'husk' : 'fluff';
      this.spawnHazard(kind, world);
      const interval = THREE.MathUtils.lerp(GAME_CONFIG.spawnIntervalStart, GAME_CONFIG.spawnIntervalEnd, intensity);
      this.spawnTimer = interval * (0.65 + Math.random() * 0.7);
    }
    this.nectarTimer -= delta;
    if (this.nectarTimer <= 0) {
      this.spawnHazard('nectar', world);
      this.nectarTimer = GAME_CONFIG.nectarInterval * (0.8 + Math.random() * 0.4);
    }
    this.itemTimer -= delta;
    if (this.itemTimer <= 0) {
      this.spawnItem(world);
      this.itemTimer = GAME_CONFIG.itemInterval * (0.8 + Math.random() * 0.4);
    }
  }

  /** アイテムは飛来物より遅く、自機が届く範囲を通るように流す。 */
  private spawnItem(world: World): void {
    const halfWidth = GAME_CONFIG.fieldWidth * 0.42;
    const start = new THREE.Vector3(
      THREE.MathUtils.randFloat(-halfWidth, halfWidth),
      THREE.MathUtils.randFloat(GAME_CONFIG.fieldMinY + 0.5, GAME_CONFIG.fieldMaxY + 1),
      GAME_CONFIG.itemSpawnZ,
    );
    const target = new THREE.Vector3(
      start.x * 0.7 + THREE.MathUtils.randFloatSpread(2),
      THREE.MathUtils.randFloat(GAME_CONFIG.fieldMinY + 0.3, GAME_CONFIG.fieldMaxY - 0.3),
      SHIP_HOME.z,
    );
    // ボス戦では、ボスの手前から流す。奥から流すと、葉の中を通って見えなくなる。
    if (this.state.segment === 'boss') start.z = -36;
    const velocity = target.sub(start).normalize().multiplyScalar(this.state.segment === 'boss' ? 15 : this.worldSpeed * GAME_CONFIG.itemSpeedRatio);
    world.items.spawn(chooseDrop(this.state, Math.random()), start, velocity);
  }

  private spawnHazard(kind: HazardKind, world: World): void {
    const halfWidth = GAME_CONFIG.fieldWidth * 0.62;
    const start = new THREE.Vector3(
      THREE.MathUtils.randFloat(-halfWidth, halfWidth),
      THREE.MathUtils.randFloat(GAME_CONFIG.fieldMinY - 0.5, GAME_CONFIG.fieldMaxY + 2.5),
      GAME_CONFIG.spawnZ,
    );
    const ship = world.ship.root.position;
    const aimAtShip = Math.random() < 0.35;
    const target = aimAtShip
      ? new THREE.Vector3(ship.x + THREE.MathUtils.randFloatSpread(1.5), ship.y + THREE.MathUtils.randFloatSpread(1), 0)
      : new THREE.Vector3(
          start.x * 0.55 + THREE.MathUtils.randFloatSpread(4),
          THREE.MathUtils.randFloat(GAME_CONFIG.fieldMinY, GAME_CONFIG.fieldMaxY),
          0,
        );
    const speedScale = kind === 'fluff' ? 1.15 : kind === 'pod' ? 0.82 : kind === 'sprout' ? 0.95 : 1;
    const velocity = target.sub(start).normalize().multiplyScalar(this.worldSpeed * speedScale);
    world.hazards.spawn(kind, start, velocity);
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
    const drift = hazard.velocity.clone().multiplyScalar(0.55);
    this.explosions.explode(hazard.position, hazard.radius, hazard.kind, drift);
    this.shake = Math.min(1.4, this.shake + hazard.radius * 0.14);
    this.audio.effect(hazard.kind === 'pod' || hazard.kind === 'nectar' ? 'explodeBig' : 'explode');
    if (hazard.kind === 'pod' || hazard.kind === 'nectar') this.hitStop = Math.max(this.hitStop, GAME_CONFIG.hitStopDuration);
    if (hazard.kind === 'sprout') this.audio.effect('chime');
    if (hazard.kind === 'nectar') this.audio.effect('nectar');
    if (scored) {
      this.state = registerCut(this.state, HAZARD_STATS[hazard.kind].points);
      // 閉じた莢は二つの片莢へ分かれ、片莢は残っていた綿毛の種をこぼす。
      const split = hazard.kind === 'pod' ? 'husk' : hazard.kind === 'husk' && Math.random() < 0.6 ? 'fluff' : null;
      if (split) {
        for (const side of [-1, 1]) {
          const offset = new THREE.Vector3(side * hazard.radius * 0.5, THREE.MathUtils.randFloatSpread(hazard.radius * 0.4), 0);
          const velocity = hazard.velocity.clone().add(new THREE.Vector3(side * THREE.MathUtils.randFloat(3, 7), THREE.MathUtils.randFloatSpread(4), 0));
          world.hazards.spawn(split, hazard.position.clone().add(offset), velocity).age = 1;
        }
      }
    }
    world.hazards.remove(hazard);
  }

  private cullHazards(world: World): void {
    for (const hazard of [...world.hazards.hazards]) {
      if (hazard.hp <= 0) world.hazards.remove(hazard);
      else if (hazard.position.z > 16) world.hazards.remove(hazard);
    }
  }

  private checkShipCollisions(world: World): void {
    const ship = world.ship.root.position;
    for (const hazard of [...world.hazards.hazards]) {
      if (hazard.hp <= 0 || Math.abs(hazard.position.z - ship.z) > hazard.radius + 0.8) continue;
      const lateral = Math.hypot(hazard.position.x - ship.x, hazard.position.y - ship.y);
      if (lateral > hazard.radius * 0.85 + GAME_CONFIG.shipHitRadius) continue;
      if (this.state.invulnerable > 0) continue;
      this.destroyHazard(hazard, world, false);
      this.hitShip(world);
      return;
    }
  }

  /** 自機に当たった。種の皮があれば皮が破れ、無ければ残機が減る。 */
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
      this.toast('種の皮が破れた', ITEM_PRESENTATION.skin.color);
      this.ui.status.textContent = '種の皮が一度だけ身代わりになった';
    } else {
      this.audio.effect(outcome === 'gameover' ? 'gameover' : 'damage');
      this.shake = 1.6;
      this.impact = 1;
      world.ship.stir();
      this.flashImpact();
      this.explosions.explode(ship, 0.9, 'ship', new THREE.Vector3(0, 0, 6));
      if (outcome === 'gameover') {
        world.ship.setVisible(false);
        world.boss.strikes.clear();
        this.explosions.explode(ship, 2.2, 'ship', new THREE.Vector3(0, 0, 4));
        this.endDelay = 2.2;
        this.audio.stop(1.6);
        this.reticle.visible = false;
        this.releaseInput();
        this.ui.status.textContent = '種は眠りに戻った';
      } else {
        this.toast(`残機 ${this.state.lives}`, 0xff4a6a);
        this.ui.status.textContent = `被弾して芽吹きかけた。残機${this.state.lives}`;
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
    if (this.state.lives > before.lives && kind !== 'bulb') this.announceExtend(before.lives);
    this.updateHud(true);
  }

  private announceExtend(previousLives: number): void {
    if (this.state.lives <= previousLives) return;
    this.audio.effect('extend');
    this.toast('残機が増えた', ITEM_PRESENTATION.bulb.color);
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
    const red = new THREE.Color(ITEM_PRESENTATION.bloom.color).multiplyScalar(2);
    this.explosions.ring(this.novaOrigin, 2, 70, 0.9, red);
    this.explosions.ring(this.novaOrigin, 1, 40, 0.6, new THREE.Color(2, 2, 2));
    this.explosions.burst(this.novaOrigin, red, 160, 40, 0.6, 0.9);
    this.toast('開花', ITEM_PRESENTATION.bloom.color);
    this.ui.status.textContent = '開花で周囲を一掃';
    if (this.state.segment === 'boss') {
      const { events, defeated } = this.world.boss.bloom();
      this.onBossEvents(events, this.world);
      if (defeated) this.bossFelled = true;
    }
    this.updateHud(true);
  }

  /** 開花の光は速さ140で広がり、届いたものから順に破壊する。 */
  private updateNova(delta: number, world: World): void {
    if (this.novaRadius === null) return;
    this.novaRadius += delta * 140;
    for (const hazard of [...world.hazards.hazards]) {
      if (hazard.hp > 0 && hazard.position.distanceTo(this.novaOrigin) < this.novaRadius) this.destroyHazard(hazard, world, true);
    }
    if (this.novaRadius > Math.abs(GAME_CONFIG.spawnZ) + 20) this.novaRadius = null;
  }

  private beginApproach(world: World): void {
    this.audio.setLaser(false);
    for (const hazard of [...world.hazards.hazards]) this.destroyHazard(hazard, world, false);
    world.items.clear();
    this.releaseInput();
    this.reticle.visible = false;
    this.ui.status.textContent = 'つぼみが開きはじめた';
    this.ui.hud.classList.add('is-approaching');
    this.showCard('', 'つぼみが、開く', '');
  }

  /** 花びらが倒れて外の空が見える。自機は中央へ戻り、光の正面を飛ぶ。 */
  private updateApproach(delta: number, world: World): void {
    this.approachTime += delta;
    const t = Math.min(1, this.approachTime / BLOOM_DURATION);
    this.bloom = t * t * (3 - 2 * t);
    this.placeTargetStar(-70);
    this.targetStar.scale.setScalar(THREE.MathUtils.lerp(2.2, 4.5 + this.state.depth * 1.2, this.bloom));
    world.ship.root.position.x = THREE.MathUtils.damp(world.ship.root.position.x, 0, 2, delta);
    world.ship.root.position.y = THREE.MathUtils.damp(world.ship.root.position.y, SHIP_HOME.y, 2, delta);
    world.ship.root.rotation.z = THREE.MathUtils.damp(world.ship.root.rotation.z, 0, 3, delta);
    if (t >= 1) this.finish(true);
  }

  /** 満開のあと、種は水面へ降りる。触れた所から輪が広がる。 */
  private updateLanding(delta: number, world: World): void {
    const root = world.ship.root;
    this.landingTime += delta;
    const settle = THREE.MathUtils.smoothstep(this.landingTime, 0, 2.6);
    root.position.x = THREE.MathUtils.damp(root.position.x, LANDING.x, 3, delta);
    root.position.y = THREE.MathUtils.lerp(SHIP_HOME.y, LANDING.y, settle) + Math.sin(this.landingTime * 1.3) * 0.06 * settle;
    root.position.z = THREE.MathUtils.lerp(SHIP_HOME.z, LANDING.z, settle);
    root.rotation.x = THREE.MathUtils.damp(root.rotation.x, 0, 3, delta);
    root.rotation.z = THREE.MathUtils.damp(root.rotation.z, 0, 3, delta);
    this.worldSpeed = THREE.MathUtils.damp(this.worldSpeed, 0, 1.6, delta);
    this.backdrop.setLanding(root.position.x, root.position.z, Math.max(0, this.landingTime - 1.8));
  }

  private finish(completed: boolean): void {
    if (completed) {
      const bonus = clearBonus(this.state);
      this.state = { ...this.state, phase: 'complete', score: this.state.score + bonus };
      this.audio.effect('clear');
      this.audio.stop(1.6);
      this.world?.weapons.clear();
    }
    this.releaseInput();
    this.ui.hud.hidden = true;
    this.ui.hud.classList.remove('is-approaching');
    this.ui.end.hidden = false;
    this.ui.end.dataset.result = completed ? 'complete' : 'gameover';
    this.ui.endTitle.textContent = completed ? 'GAME CLEAR' : 'GAME OVER';
    this.ui.endNote.textContent = completed ? 'つぼみが開いた。落ちた所が、いちばん良い場所だった。' : '種は土を知らないまま、眠りに戻った。';
    this.ui.endScore.textContent = this.state.score.toLocaleString('en-US');
    this.ui.endKills.textContent = `${this.state.kills}`;
    this.ui.endStage.textContent = `${this.state.stage + 1}`;
    this.ui.retryButton.hidden = completed;
    this.ui.restartButton.textContent = completed ? 'もう一度' : '最初から';
    this.ui.shareButton.href = xShareUrl(
      { score: this.state.score, kills: this.state.kills, completed, stage: this.state.stage + 1, retries: this.state.retries },
      `${window.location.origin}${window.location.pathname}`,
    );
    (completed ? this.ui.restartButton : this.ui.retryButton).focus();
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
    ui.progress.style.setProperty('--flight-progress', `${state.elapsed / stageAt(state.stage).duration}`);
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
    ui.nova.setAttribute('aria-label', `開花 ${state.novaStock}`);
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

  /** ボスの体力と、いま何を撃てばよいかを出す。弱点が開いている間は、灯を金の輪で囲む。 */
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
    bossHint.textContent = battle.exposed ? '中の灯を撃つ' : state.posture === 'stagger' ? '葉が離れた' : '葉を撃つと、早く開く';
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

  private applyJourney(look: JourneyLook): void {
    this.fog.color.setHex(look.flesh);
    this.fog.density = look.fogDensity;
    this.hemiLight.intensity = look.hemiIntensity;
    this.sunLight.color.setHex(look.sunColor);
    this.sunLight.intensity = look.sunIntensity;
    this.keyLight.intensity = look.keyIntensity;
    this.bounceLight.color.setHex(look.bounceColor);
    this.bounceLight.intensity = look.bounceIntensity;
    this.renderer.toneMappingExposure = look.exposure + this.bloom * 0.06;
    const { stage } = this.state;
    const key = `${stage}`;
    if (key !== this.stageKey) {
      this.stageKey = key;
      this.ui.destination.textContent = `STAGE ${stage + 1} / ${STAGES.length}　${stageAt(stage).name}`;
    }
  }

  private updateDust(delta: number, look: JourneyLook): void {
    const speed = this.worldSpeed * 1.6;
    const length = 0.4 + speed * 0.05;
    const brightness = 0.1 + this.state.depth * 0.07 + (this.state.overdrive > 0 ? 0.18 : 0);
    const positions = this.dustPositions;
    const colors = this.dustColors;
    const [tr, tg, tb] = look.dustTint;
    for (let index = 0; index < DUST_COUNT; index += 1) {
      const i6 = index * 6;
      let z = positions[i6 + 2] + speed * delta;
      if (z > 14) {
        z -= 180;
        positions[i6] = positions[i6 + 3] = (Math.random() - 0.5) * 90;
        // 水面の近くに花粉を寄せ、高さが水からの距離として読めるようにする。
        const onPlane = Math.random() < 0.55;
        const y = onPlane ? -4.8 + Math.random() * 1.6 : (Math.random() - 0.35) * 46;
        positions[i6 + 1] = positions[i6 + 4] = y;
      }
      positions[i6 + 2] = z;
      positions[i6 + 5] = z - length;
      const near = THREE.MathUtils.clamp((z + 160) / 170, 0, 1);
      const value = brightness * near * near;
      colors[i6] = value * tr;
      colors[i6 + 1] = value * tg;
      colors[i6 + 2] = value * tb;
      colors[i6 + 3] = colors[i6 + 4] = colors[i6 + 5] = 0;
    }
    this.dust.geometry.attributes.position.needsUpdate = true;
    this.dust.geometry.attributes.color.needsUpdate = true;
  }

  private updateCamera(delta: number, elapsed: number): void {
    const ship = this.state.phase === 'ready' || this.state.phase === 'complete' ? SHIP_HOME : this.world?.ship.root.position ?? SHIP_HOME;
    this.cameraFollowX = THREE.MathUtils.damp(this.cameraFollowX, ship.x, 5, delta);
    this.cameraFollowY = THREE.MathUtils.damp(this.cameraFollowY, ship.y, 5, delta);
    this.shake = Math.max(0, this.shake - delta * 2.2);
    const motion = this.motionScale();
    const amount = this.shake * this.shake * 0.35 * motion;
    // 被弾の揺れは不規則な横揺れ、拍の揺れは前へ踏み込む規則的な沈みにして区別する。
    const beat = this.groove.pulse * motion;
    const lift = this.cameraFollowY - SHIP_HOME.y;
    this.camera.position.set(
      CAMERA_HOME.x + this.cameraFollowX * 0.26 + (Math.random() - 0.5) * amount,
      CAMERA_HOME.y + lift * 0.62 + (Math.random() - 0.5) * amount - beat * 0.16,
      CAMERA_HOME.z - beat * 0.5,
    );
    this.scratch.set(
      CAMERA_TARGET.x + this.cameraFollowX * 0.34,
      CAMERA_TARGET.y + lift * 0.72 + this.bloom * 1.9,
      CAMERA_TARGET.z,
    );
    const fighting = this.state.segment === 'boss' && (this.state.phase === 'playing' || this.state.phase === 'gameover');
    const facing = fighting || (this.state.phase === 'playing' && this.state.segment === 'bossIntro');
    this.bossView = THREE.MathUtils.damp(this.bossView, facing ? 1 : 0, 2.5, delta);
    this.openView = THREE.MathUtils.damp(this.openView, fighting && this.world?.boss.exposed ? 1 : 0, 3, delta);
    this.camera.position.y += this.bossView * BOSS_VIEW.lift;
    this.camera.position.z += this.bossView * BOSS_VIEW.back - this.openView * OPEN_DOLLY * motion;
    this.scratch.y += this.bossView * BOSS_VIEW.look;
    let fov = CAMERA_FOV + this.bossView * BOSS_VIEW.fov - this.openView * 1.5 * motion - beat * 0.9;
    const shot = this.state.phase === 'playing' && !this.reducedMotion.matches ? this.currentShot(ship) : null;
    if (shot) {
      const keep = this.scratch3.set(...shot.position);
      this.camera.position.lerp(keep, shot.weight);
      this.scratch.lerp(keep.set(...shot.target), shot.weight);
      fov = THREE.MathUtils.lerp(fov, shot.fov, shot.weight);
    }
    this.camera.lookAt(this.scratch);
    this.camera.rotateZ(-(this.world?.ship.root.rotation.z ?? 0) * 0.06 + Math.sin(elapsed * 0.4) * 0.004 + (this.groove.index % 2 === 0 ? 1 : -1) * beat * 0.007);
    this.camera.fov = fov;
    this.camera.updateProjectionMatrix();
    this.followMouth();
    this.ui.passage.style.opacity = passageLight(this.state).toFixed(3);
  }

  private currentShot(ship: THREE.Vector3): ReturnType<typeof cinematicShot> {
    const boss = this.world?.boss.state;
    return cinematicShot(this.state, ship, { staggerTime: boss?.posture === 'stagger' ? boss.postureTime : null, staggerLength: STAGGER_TIME });
  }

  private motionScale(): number {
    return this.reducedMotion.matches ? REDUCED_MOTION_SCALE : 1;
  }

  private updatePost(elapsed: number, delta: number): void {
    this.impact = Math.max(0, this.impact - delta * 2.4);
    this.novaFlash = Math.max(0, this.novaFlash - delta * 2.8);
    const bloomBoost = this.state.depth * 0.04 + (this.state.overdrive > 0 ? 0.12 : 0) + this.novaFlash * 0.3 + this.groove.pulse * this.motionScale() * 0.22;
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
    const world = this.world;
    const phase = this.state.phase;
    const paused = phase === 'paused';
    const look = stageLook(this.state.stage, this.state.elapsed / stageAt(this.state.stage).duration);
    this.applyJourney(look);
    if (phase !== 'playing' && !paused) this.threats.clear();
    if (!paused) {
      if (world && phase === 'playing') this.updatePlaying(delta, elapsed, world);
      else if (world && phase === 'approach') this.updateApproach(delta, world);
      else if (world && phase === 'gameover') {
        world.hazards.update(delta);
        this.cullHazards(world);
        world.items.clear();
        if (this.endDelay > 0) {
          this.endDelay -= delta;
          if (this.endDelay <= 0) this.finish(false);
        }
      }
      if (world) {
        world.ship.update(delta, elapsed, {
          throttle: phase === 'complete' ? 0.3 : 1 + Math.min(0.4, Math.abs(this.shipVelocityX) * 0.03) + (phase === 'approach' || this.state.segment === 'depart' ? 0.3 : 0),
          overdrive: this.state.overdrive > 0,
          invulnerable: this.state.invulnerable > 0 && phase === 'playing',
          pulse: this.groove.pulse * this.motionScale(),
          weaponColor: ITEM_PRESENTATION[this.state.weapon].color,
          firing: this.state.weapon === 'sun' && isContested(this.state) && (this.pointerFiring || this.spacePressed),
          worldSpeed: this.worldSpeed,
          camera: this.camera,
          exhaust: this.explosions.glow,
        });
        if (phase === 'ready') {
          const showcase = this.camera.aspect >= SHOWCASE_MIN_ASPECT;
          world.ship.root.position.copy(showcase ? SHIP_SHOWCASE : SHIP_HOME);
          world.ship.root.position.y += Math.sin(elapsed * 1.2) * 0.12;
          world.ship.root.rotation.set(0.04, Math.PI + (showcase ? Math.sin(elapsed * 0.45) * 0.7 : 0), Math.sin(elapsed * 0.7) * 0.08);
        }
        world.ship.setShield(this.state.shield);
      }
      this.reticle.rotation.z = elapsed * 0.6;
      if (phase === 'complete' && world) this.updateLanding(delta, world);
      else if (phase !== 'approach') {
        this.placeTargetStar(THREE.MathUtils.lerp(-140, -70, stageIntensity(this.state.stage, this.state.elapsed)));
        // つぼみが開こうとして押す脈。拍で膨らませる。
        const swell = 1 + this.groove.pulse * this.motionScale() * 0.45;
        this.targetStar.scale.setScalar(THREE.MathUtils.lerp(1, 2.2, stageIntensity(this.state.stage, this.state.elapsed)) * swell);
      }
      world?.items.updatePickups(delta, world.ship.root.position);
      this.explosions.update(delta, this.camera);
      this.updateDust(delta, look);
      this.updateCamera(rawDelta, elapsed);
      const bodies: WaterBody[] = [];
      if (world) {
        // 自機、アイテム、近い飛来物の順に、水面の影と輪を付ける。
        if (world.ship.root.visible) bodies.push({ position: world.ship.root.position, radius: GAME_CONFIG.shipHitRadius });
        for (const item of world.items.items) bodies.push({ position: item.object.position, radius: 1.4 });
        for (const hazard of [...world.hazards.hazards].sort((a, b) => b.position.z - a.position.z)) bodies.push({ position: hazard.position, radius: hazard.radius });
      }
      this.backdrop.update(delta, elapsed, look, this.bloom, this.groove.pulse * this.motionScale(), this.worldSpeed, bodies);
    }
    this.lasers.update(rawDelta, this.groove, this.state.depth / GAME_CONFIG.maxDepth, this.motionScale());
    this.updatePost(elapsed, rawDelta);
    this.backdrop.renderReflection(this.renderer, this.camera);
    this.post.render();
  };
}
