import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import {
  AIState,
  CameraMode,
  CarId,
  CarState,
  ControlMode,
  ElevationGrid,
  GameState,
  HudSnapshot,
  InputState,
  PlayMode,
  PlayerFootState,
  SaveData,
  TimeOfDay,
  TrackDef,
  TrackId,
  TrafficUnit,
  WeatherMode,
} from './types';
import {
  TOTAL_LANDMARKS,
  getCarById,
  getEffectiveCarStats,
  getTrackById,
} from './data';
import {
  TrackCurveData,
  buildTrackCurve,
  getTrackElevationGrid,
  sampleAtDistance,
  setTrackElevationGrid,
  surfaceHeightAt,
} from './trackMath';
import {
  createInitialCarState,
  createInitialFootState,
  isPlayerNearCar,
  resolveCarCollision,
  stepAICar,
  stepCarPhysics,
  stepFootPhysics,
  stepTraffic,
  wrapAngle,
} from './physics';
import { ProceduralTextureSet, createProceduralTextures } from './textures';
import {
  CharacterRig,
  SupercarRig,
  buildHumanCharacter,
  buildSupercarMesh,
  buildTrafficMesh,
} from './models';
import {
  BuiltWorld,
  applyEnvironmentLighting,
  buildRwandaWorld,
  hoursToTimeOfDay,
  timeOfDayToHours,
} from './worldBuilder';
import { SoundEngine } from './audio';

const AI_ROSTER: Array<{ name: string; carId: CarId; color: string; skill: number; lane: number }> = [
  { name: 'Aline K.', carId: 'kivu_stradale', color: '#0284c7', skill: 0.94, lane: -3.2 },
  { name: 'Eric M.', carId: 'virunga_v12', color: '#eab308', skill: 0.98, lane: 3.2 },
  { name: 'Claire U.', carId: 'akagera_dune', color: '#059669', skill: 0.89, lane: -3.2 },
];

const PARTICLE_COUNT = 220;
const TIME_ORDER: TimeOfDay[] = ['dawn', 'midday', 'golden', 'dusk', 'night'];
const WEATHER_ORDER: WeatherMode[] = ['clear', 'mist', 'rain', 'storm'];

export interface GameEngineCallbacks {
  onHudUpdate: (snapshot: HudSnapshot) => void;
  onSaveUpdate: (save: SaveData) => void;
  onWebglError?: (msg: string) => void;
}

export class GameEngine {
  private container: HTMLElement;
  private callbacks: GameEngineCallbacks;
  private save: SaveData;
  private isSoftwareGl: boolean;
  private renderer!: THREE.WebGLRenderer;
  private composer: EffectComposer | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private scene!: THREE.Scene;
  private camera!: THREE.PerspectiveCamera;
  private sunLight!: THREE.DirectionalLight;
  private hemiLight!: THREE.HemisphereLight;
  private textures!: ProceduralTextureSet;
  private sound: SoundEngine;

  private world: BuiltWorld | null = null;
  private curve!: TrackCurveData;
  private track!: TrackDef;
  private playerRig: SupercarRig | null = null;
  private charRig: CharacterRig | null = null;
  private aiRigs: Array<{ ai: AIState; rig: SupercarRig }> = [];
  private trafficMeshes: Array<{ unit: TrafficUnit; mesh: THREE.Group }> = [];
  private headlightGlow: THREE.SpotLight | null = null;

  // Pooled particle buffer (drift smoke, nitro sparks, climbing dust, rain spray)
  private particlePoints!: THREE.Points;
  private particlePositions = new Float32Array(PARTICLE_COUNT * 3);
  private particleColors = new Float32Array(PARTICLE_COUNT * 3);
  private particleVel = new Float32Array(PARTICLE_COUNT * 3);
  private particleLife = new Float32Array(PARTICLE_COUNT);
  private particleCursor = 0;

  // Rain & Storm streaks
  private rainLines!: THREE.LineSegments;
  private rainActive = false;
  private stormFlash = 0;
  private nextLightningTimer = 4.5;

  // Footstep pacing
  private lastFootStepDist = 0;

  // Simulation state
  private gameState: GameState = 'title';
  private playMode: PlayMode = 'race';
  private controlMode: ControlMode = 'car';
  private cameraMode: CameraMode = 'chase';
  private trackId: TrackId = 'kigali_sprint';
  private timeOfDay: TimeOfDay = 'golden';
  private timeHours = timeOfDayToHours('golden');
  private autoCycle = false;
  private weather: WeatherMode = 'clear';
  private carState!: CarState;
  private footState!: PlayerFootState;
  private raceTime = 0;
  private countdown = 0;
  private lastCountdownInt = 4;
  private cameraYaw = 0;
  private camShakeTrauma = 0;
  private titleAngle = 0;
  private toast: string | null = null;
  private toastTimer = 0;
  private lastResult: HudSnapshot['result'] = null;

  // Input state
  private keys = new Set<string>();
  private touchState = {
    forward: false,
    backward: false,
    left: false,
    right: false,
    nitro: false,
    drift: false,
    jump: false,
  };
  private jumpQueued = false;
  private interactQueued = false;

  // Loop & lifecycle
  private frameId = 0;
  private disposed = false;
  private sceneReady = false;
  private lastFrameMs = 0;
  private lastHudMs = 0;
  private elapsed = 0;
  private resizeObserver: ResizeObserver | null = null;

  // Scratch vectors (zero GC in loop)
  private _vTarget = new THREE.Vector3();
  private _vDesired = new THREE.Vector3();
  private _vLook = new THREE.Vector3();

  constructor(container: HTMLElement, save: SaveData, callbacks: GameEngineCallbacks) {
    this.container = container;
    this.save = save;
    this.callbacks = callbacks;
    this.sound = new SoundEngine(save.muted);

    // Default to hardware mode; inspect the real renderer context after creation
    // instead of opening a throwaway probe context (which can fail on Mali-400 MP GPUs).
    this.isSoftwareGl = false;

    if (!this.initScene()) {
      this.syncBodyState();
      return;
    }
    this.sceneReady = true;
    this.loadTrack(this.trackId);
    this.attachEvents();
    this.syncBodyState();
    this.pushHud(true);

    this.lastFrameMs = performance.now();
    // Paint frame 0 right away so browsers never show a blank dark screen while waiting on the loop
    this.tick();
  }

  private initScene(): boolean {
    const attempts: THREE.WebGLRendererParameters[] = [
      {
        antialias: true,
        powerPreference: 'high-performance',
      },
      {
        antialias: false,
        powerPreference: 'default',
        failIfMajorPerformanceCaveat: false,
        preserveDrawingBuffer: false,
      },
    ];
    let created: THREE.WebGLRenderer | null = null;
    for (let i = 0; i < attempts.length; i++) {
      try {
        created = new THREE.WebGLRenderer(attempts[i]);
        if (i > 0) this.isSoftwareGl = true;
        break;
      } catch {
        created = null;
      }
    }
    if (!created) {
      this.callbacks.onWebglError?.(
        '3D WebGL preview is unavailable on this device or browser. You can still use the 2D Rwanda Map, Street View, places, and Vehicles.'
      );
      return false;
    }
    this.renderer = created;

    try {
      const gl = this.renderer.getContext();
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
      const gpu = String(gl.getParameter(param) || '');
      if (/SwiftShader|llvmpipe|softpipe|Software|Basic Render|Mali-4/i.test(gpu)) {
        this.isSoftwareGl = true;
      }
    } catch {
      this.isSoftwareGl = true;
    }

    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 1.75));
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const w = Math.max(1, this.container.clientWidth || window.innerWidth || 1280);
    const h = Math.max(1, this.container.clientHeight || window.innerHeight || 720);
    this.renderer.setSize(w, h);
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.container.appendChild(this.renderer.domElement);

    this.renderer.domElement.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
    });

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x284764);
    this.scene.fog = new THREE.FogExp2(0xe4c9ab, 0.00145);

    this.camera = new THREE.PerspectiveCamera(62, w / Math.max(1, h), 0.35, 1450);
    this.camera.position.set(0, 12, 200);

    // RoomEnvironment IBL reflections for metallic clearcoat supercars & glass (hardware GPUs only)
    if (!this.isSoftwareGl) {
      try {
        const pmrem = new THREE.PMREMGenerator(this.renderer);
        this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
        pmrem.dispose();
      } catch {
        // Continue safely without IBL if GPU driver rejects PMREM render target
      }
    }

    // Post-processing pipeline (RenderPass + subtle UnrealBloomPass + OutputPass) on GPU hardware
    if (!this.isSoftwareGl) {
      try {
        const composer = new EffectComposer(this.renderer);
        composer.addPass(new RenderPass(this.scene, this.camera));
        const bloomPass = new UnrealBloomPass(
          new THREE.Vector2(Math.max(1, Math.floor(w / 2)), Math.max(1, Math.floor(h / 2))),
          0.32, // tasteful AAA glow without washing out daytime
          0.45,
          0.86
        );
        composer.addPass(bloomPass);
        composer.addPass(new OutputPass());
        this.composer = composer;
        this.bloomPass = bloomPass;
      } catch {
        this.composer = null;
        this.bloomPass = null;
      }
    }

    // 3-point outdoor lighting rig (single shadow-casting sun)
    this.hemiLight = new THREE.HemisphereLight(0x93c5fd, 0x6b4730, 0.95);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xffe4b5, 2.4);
    this.sunLight.position.set(140, 110, -160);
    if (!this.isSoftwareGl) {
      this.sunLight.castShadow = true;
      const shadowRes = window.innerWidth < 768 ? 1024 : 2048;
      this.sunLight.shadow.mapSize.set(shadowRes, shadowRes);
      const d = 72;
      this.sunLight.shadow.camera.left = -d;
      this.sunLight.shadow.camera.right = d;
      this.sunLight.shadow.camera.top = d;
      this.sunLight.shadow.camera.bottom = -d;
      this.sunLight.shadow.camera.near = 10;
      this.sunLight.shadow.camera.far = 420;
      this.sunLight.shadow.bias = -0.0004;
      this.sunLight.shadow.normalBias = 0.03;
    }
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    this.textures = createProceduralTextures(
      this.isSoftwareGl ? 1 : this.renderer.capabilities.getMaxAnisotropy()
    );

    // Character rig
    this.charRig = buildHumanCharacter(this.textures, !this.isSoftwareGl);
    this.charRig.group.visible = false;
    this.scene.add(this.charRig.group);

    // Player car headlight spotlight (visible at night/dusk/storm)
    this.headlightGlow = new THREE.SpotLight(0xfff4d6, 0, 68, 0.56, 0.5, 1.3);
    this.scene.add(this.headlightGlow);
    this.scene.add(this.headlightGlow.target);

    // Pooled particle system (smoke/dust/nitro sparks/rain spray)
    const pGeo = new THREE.BufferGeometry();
    pGeo.setAttribute('position', new THREE.BufferAttribute(this.particlePositions, 3));
    pGeo.setAttribute('color', new THREE.BufferAttribute(this.particleColors, 3));
    for (let i = 0; i < PARTICLE_COUNT; i++) {
      this.particlePositions[i * 3 + 1] = -999;
      this.particleLife[i] = 0;
    }
    const pMat = new THREE.PointsMaterial({
      size: 1.45,
      map: this.textures.glowSprite,
      vertexColors: true,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
    });
    this.particlePoints = new THREE.Points(pGeo, pMat);
    this.particlePoints.frustumCulled = false;
    this.scene.add(this.particlePoints);

    // Dense angled rain/storm streak pool
    const rainCount = 420;
    const rainVerts = new Float32Array(rainCount * 6);
    for (let i = 0; i < rainCount; i++) {
      const rx = (Math.random() - 0.5) * 95;
      const ry = Math.random() * 44;
      const rz = (Math.random() - 0.5) * 95;
      rainVerts[i * 6] = rx;
      rainVerts[i * 6 + 1] = ry;
      rainVerts[i * 6 + 2] = rz;
      rainVerts[i * 6 + 3] = rx - 0.55;
      rainVerts[i * 6 + 4] = ry - 3.2;
      rainVerts[i * 6 + 5] = rz - 0.25;
    }
    const rainGeo = new THREE.BufferGeometry();
    rainGeo.setAttribute('position', new THREE.BufferAttribute(rainVerts, 3));
    const rainMat = new THREE.LineBasicMaterial({
      color: 0xdbeafe,
      transparent: true,
      opacity: 0.52,
    });
    this.rainLines = new THREE.LineSegments(rainGeo, rainMat);
    this.rainLines.visible = false;
    this.scene.add(this.rainLines);
    return true;
  }

  private clearDynamicActors(): void {
    if (this.playerRig) {
      this.scene.remove(this.playerRig.group);
      this.playerRig = null;
    }
    for (const item of this.aiRigs) {
      this.scene.remove(item.rig.group);
    }
    this.aiRigs = [];
    for (const t of this.trafficMeshes) {
      this.scene.remove(t.mesh);
    }
    this.trafficMeshes = [];
  }

  public loadTrack(trackId: TrackId): void {
    this.trackId = trackId;
    if (!this.sceneReady || !this.scene) return;
    this.track = getTrackById(trackId);
    this.curve = buildTrackCurve(this.track);

    if (this.world) {
      this.scene.remove(this.world.root);
      this.world.dispose();
      this.world = null;
    }
    this.clearDynamicActors();

    this.world = buildRwandaWorld(this.curve, this.textures, !this.isSoftwareGl);
    this.scene.add(this.world.root);
    applyEnvironmentLighting(
      this.world,
      this.track,
      this.timeHours,
      this.weather,
      this.sunLight,
      this.hemiLight,
      this.scene,
      this.stormFlash
    );

    this.rebuildPlayerCar();
    this.spawnActors();

    if (!this.isSoftwareGl) {
      try {
        this.renderer.compile(this.scene, this.camera);
      } catch {
        // Proceed without blocking pre-compilation if driver rejects shader prewarm
      }
    }
    this.pushHud(true);
  }

  /**
   * Apply real Google Maps Elevation API topographical data to a track
   * and rebuild the active 3D terrain if currently viewing that track.
   */
  public applyElevationGrid(grid: ElevationGrid): void {
    setTrackElevationGrid(grid.trackId, grid);
    if (!this.sceneReady) return;
    if (grid.trackId === this.trackId) {
      this.loadTrack(this.trackId);
      this.showToast(
        `Real topography synced (${Math.round(grid.minElevM)}–${Math.round(grid.maxElevM)} m ASL)`
      );
      this.pushHud(true);
    }
  }

  private rebuildPlayerCar(): void {
    if (this.playerRig) {
      this.scene.remove(this.playerRig.group);
    }
    const spec = getCarById(this.save.selectedCar);
    const paint = this.save.carColors[spec.id] ?? spec.baseColor;
    this.playerRig = buildSupercarMesh(spec, paint, this.textures, !this.isSoftwareGl);
    this.scene.add(this.playerRig.group);
  }

  private spawnActors(): void {
    for (const item of this.aiRigs) this.scene.remove(item.rig.group);
    this.aiRigs = [];
    for (const t of this.trafficMeshes) this.scene.remove(t.mesh);
    this.trafficMeshes = [];

    const spec = getCarById(this.save.selectedCar);
    const upgrades = this.save.upgrades[spec.id] ?? { engine: 0, handling: 0, nitro: 0, brakes: 0 };
    const stats = getEffectiveCarStats(spec, upgrades);

    const playerStartS = this.playMode === 'race' ? this.curve.totalLength - 14 : 6;
    const playerLane = this.playMode === 'race' ? 3.2 : 0;
    this.carState = createInitialCarState(this.curve, playerStartS, playerLane, stats.nitroCapacity);
    this.footState = createInitialFootState(this.curve, this.carState);
    this.lastFootStepDist = 0;
    this.cameraYaw = this.carState.heading + Math.PI;
    this.controlMode = 'car';
    this.raceTime = 0;
    this.lastResult = null;
    this.countdown = this.playMode === 'race' && this.gameState === 'playing' ? 3.0 : 0;
    this.lastCountdownInt = 4;

    if (this.charRig) this.charRig.group.visible = false;

    if (this.playMode === 'race') {
      for (let i = 0; i < AI_ROSTER.length; i++) {
        const entry = AI_ROSTER[i];
        const aiSpec = getCarById(entry.carId);
        const startS = this.curve.totalLength - (i === 0 ? 14 : 24);
        const aiCar = createInitialCarState(this.curve, startS, entry.lane, 100);
        const rig = buildSupercarMesh(aiSpec, entry.color, this.textures, !this.isSoftwareGl);
        this.scene.add(rig.group);
        this.aiRigs.push({
          ai: {
            id: `ai_${i}`,
            name: entry.name,
            carId: entry.carId,
            color: entry.color,
            state: aiCar,
            skill: entry.skill,
            laneOffset: entry.lane,
            targetSpeedScale: 1,
          },
          rig,
        });
      }
    }

    const trafficCount = this.track.biome === 'city' ? 12 : 7;
    const busColors = ['#0284c7', '#16a34a', '#dc2626'];
    const sedanColors = ['#f8fafc', '#64748b', '#eab308', '#1e293b'];
    for (let i = 0; i < trafficCount; i++) {
      const kind: TrafficUnit['kind'] = i % 3 === 0 ? 'moto' : i % 4 === 1 ? 'bus' : 'sedan';
      const color =
        kind === 'moto'
          ? '#eab308'
          : kind === 'bus'
          ? busColors[i % busColors.length]
          : sedanColors[i % sedanColors.length];
      const direction: 1 | -1 = i % 2 === 0 ? -1 : 1;
      const laneOffset =
        direction === -1 ? -this.curve.halfWidth * 0.56 : this.curve.halfWidth * 0.56;
      const s = ((i + 1) / (trafficCount + 1)) * this.curve.totalLength;
      const pt = sampleAtDistance(this.curve, s);
      const unit: TrafficUnit = {
        id: `tr_${i}`,
        kind,
        color,
        s,
        laneOffset,
        speed: kind === 'bus' ? 11 : kind === 'moto' ? 16 : 14,
        direction,
        x: pt.x + pt.nx * laneOffset,
        y: surfaceHeightAt(this.curve, pt.x, pt.z),
        z: pt.z + pt.nz * laneOffset,
        heading: Math.atan2(pt.tx * direction, pt.tz * direction),
      };
      const mesh = buildTrafficMesh(kind, color, this.textures);
      this.scene.add(mesh);
      this.trafficMeshes.push({ unit, mesh });
    }

    this.syncActorsToMeshes();
    this.snapCameraBehindPlayer();
  }

  private snapCameraBehindPlayer(): void {
    const fx = Math.sin(this.carState.heading);
    const fz = Math.cos(this.carState.heading);
    this.camera.position.set(
      this.carState.x - fx * 10.6,
      this.carState.y + 4.4,
      this.carState.z - fz * 10.6
    );
    this.camera.lookAt(
      this.carState.x + fx * 7,
      this.carState.y + 1.5,
      this.carState.z + fz * 7
    );
  }

  // ---- Public API for React UI ----

  public startRace(trackId?: TrackId): void {
    if (!this.sceneReady) return;
    this.playMode = 'race';
    this.gameState = 'playing';
    this.keys.clear();
    if (trackId && trackId !== this.trackId) {
      this.loadTrack(trackId);
    } else {
      this.spawnActors();
    }
    this.syncBodyState();
    this.showToast(`Race started: ${this.track.name}`);
    this.pushHud(true);
    this.renderNow();
  }

  public startExplore(trackId?: TrackId): void {
    if (!this.sceneReady) return;
    this.playMode = 'explore';
    this.gameState = 'playing';
    this.keys.clear();
    if (trackId && trackId !== this.trackId) {
      this.loadTrack(trackId);
    } else {
      this.spawnActors();
    }
    this.syncBodyState();
    this.showToast('Explore mode · Press F to exit car & climb hills');
    this.pushHud(true);
    this.renderNow();
  }

  public restart(): void {
    if (!this.sceneReady) return;
    this.sound.unlock();
    this.keys.clear();
    this.gameState = 'playing';
    this.spawnActors();
    this.syncBodyState();
    this.pushHud(true);
    this.renderNow();
  }

  public togglePause(): void {
    if (!this.sceneReady) return;
    if (this.gameState === 'playing') {
      this.gameState = 'paused';
      this.keys.clear();
      this.sound.updateContinuous(false, false, 0, 0, false, false, 0);
    } else if (this.gameState === 'paused') {
      this.gameState = 'playing';
    }
    this.syncBodyState();
    this.pushHud(true);
  }

  public goToTitle(): void {
    this.gameState = 'title';
    this.controlMode = 'car';
    if (this.charRig) this.charRig.group.visible = false;
    this.keys.clear();
    this.sound.updateContinuous(false, false, 0, 0, false, false, 0);
    this.syncBodyState();
    this.pushHud(true);
  }

  public updateSave(nextSave: SaveData): void {
    const carChanged = nextSave.selectedCar !== this.save.selectedCar;
    const colorChanged =
      nextSave.carColors[nextSave.selectedCar] !== this.save.carColors[this.save.selectedCar];
    this.save = nextSave;
    this.sound.setMuted(nextSave.muted);
    if (!this.sceneReady) return;
    if (carChanged || colorChanged) {
      this.rebuildPlayerCar();
      const spec = getCarById(this.save.selectedCar);
      const stats = getEffectiveCarStats(
        spec,
        this.save.upgrades[spec.id] ?? { engine: 0, handling: 0, nitro: 0, brakes: 0 }
      );
      if (this.carState) {
        this.carState.maxNitro = stats.nitroCapacity;
        this.carState.nitro = Math.min(this.carState.nitro, stats.nitroCapacity);
      }
    }
    this.pushHud(true);
  }

  public cycleCamera(): void {
    const order: CameraMode[] = ['chase', 'bumper', 'orbit'];
    const idx = order.indexOf(this.cameraMode);
    this.cameraMode = order[(idx + 1) % order.length];
    this.showToast(
      `Camera: ${
        this.cameraMode === 'chase'
          ? 'Third-Person'
          : this.cameraMode === 'bumper'
          ? 'Forward Bumper'
          : 'Cinematic Orbit'
      }`
    );
    this.pushHud(true);
  }

  public setTimeOfDay(tod: TimeOfDay): void {
    this.timeOfDay = tod;
    this.timeHours = timeOfDayToHours(tod);
    if (this.world) {
      applyEnvironmentLighting(
        this.world,
        this.track,
        this.timeHours,
        this.weather,
        this.sunLight,
        this.hemiLight,
        this.scene,
        this.stormFlash
      );
    }
    this.pushHud(true);
  }

  public cycleTimeOfDay(): void {
    const idx = TIME_ORDER.indexOf(this.timeOfDay);
    const next = TIME_ORDER[(idx + 1) % TIME_ORDER.length];
    this.setTimeOfDay(next);
    const labels: Record<TimeOfDay, string> = {
      dawn: 'Rwanda Dawn',
      midday: 'Sunny Midday',
      golden: 'Golden Hour',
      dusk: 'Kigali Dusk',
      night: 'Kigali Night',
    };
    this.showToast(`Time: ${labels[next]}`);
  }

  public toggleAutoCycle(): void {
    this.autoCycle = !this.autoCycle;
    this.showToast(this.autoCycle ? 'Dynamic 24h cycle ON' : 'Dynamic 24h cycle OFF');
    this.pushHud(true);
  }

  public setWeather(w: WeatherMode): void {
    this.weather = w;
    this.rainActive = w === 'rain' || w === 'storm';
    if (this.rainLines) this.rainLines.visible = this.rainActive;
    if (w !== 'storm') this.stormFlash = 0;
    if (this.sceneReady && this.world) {
      applyEnvironmentLighting(
        this.world,
        this.track,
        this.timeHours,
        this.weather,
        this.sunLight,
        this.hemiLight,
        this.scene,
        this.stormFlash
      );
    }
    this.pushHud(true);
  }

  public cycleWeather(): void {
    const idx = WEATHER_ORDER.indexOf(this.weather);
    const next = WEATHER_ORDER[(idx + 1) % WEATHER_ORDER.length];
    this.setWeather(next);
    this.showToast(`Weather: ${next[0].toUpperCase() + next.slice(1)}`);
  }

  public toggleEnterExitCar(): void {
    if (this.gameState !== 'playing') return;
    if (this.controlMode === 'car') {
      if (this.carState.speed > 20) {
        this.showToast('Slow down to exit the car');
        return;
      }
      this.carState.vx *= 0.2;
      this.carState.vz *= 0.2;
      this.carState.speed *= 0.2;
      this.footState = createInitialFootState(this.curve, this.carState);
      this.lastFootStepDist = 0;
      this.cameraYaw = this.carState.heading + Math.PI;
      this.controlMode = 'foot';
      if (this.charRig) this.charRig.group.visible = true;
      this.showToast('On foot · WASD walk · Shift sprint · Space jump · F enter car');
      this.pushHud(true);
    } else {
      if (isPlayerNearCar(this.footState, this.carState, 8.8)) {
        this.controlMode = 'car';
        if (this.charRig) this.charRig.group.visible = false;
        this.showToast('Entered vehicle');
        this.pushHud(true);
      } else {
        this.showToast('Walk closer to your car to enter');
      }
    }
  }

  public toggleMute(): void {
    const next = { ...this.save, muted: !this.save.muted };
    this.save = next;
    this.sound.setMuted(next.muted);
    this.callbacks.onSaveUpdate(next);
    this.pushHud(true);
  }

  public setTouchInput(patch: Partial<typeof this.touchState>): void {
    this.sound.unlock();
    if (patch.jump && !this.touchState.jump) {
      this.jumpQueued = true;
    }
    this.touchState = { ...this.touchState, ...patch };
  }

  public getTrackCurve(): TrackCurveData | null {
    return this.sceneReady ? this.curve ?? null : null;
  }

  public getMinimapState(): {
    playerX: number;
    playerZ: number;
    playerHeading: number;
    onFoot: boolean;
    carX: number;
    carZ: number;
    ai: Array<{ x: number; z: number; color: string }>;
  } {
    if (!this.sceneReady || !this.carState || !this.footState) {
      return {
        playerX: 0,
        playerZ: 0,
        playerHeading: 0,
        onFoot: false,
        carX: 0,
        carZ: 0,
        ai: [],
      };
    }
    return {
      playerX: this.controlMode === 'foot' ? this.footState.x : this.carState.x,
      playerZ: this.controlMode === 'foot' ? this.footState.z : this.carState.z,
      playerHeading: this.controlMode === 'foot' ? this.footState.heading : this.carState.heading,
      onFoot: this.controlMode === 'foot',
      carX: this.carState.x,
      carZ: this.carState.z,
      ai: this.aiRigs.map((r) => ({ x: r.ai.state.x, z: r.ai.state.z, color: r.ai.color })),
    };
  }

  private showToast(msg: string): void {
    this.toast = msg;
    this.toastTimer = 2.6;
  }

  private syncBodyState(): void {
    document.body.dataset.state = this.gameState;
  }

  // ---- Input & Events ----

  private onFirstPointerDown = (): void => {
    this.sound.unlock();
  };

  private onKeyDown = (e: KeyboardEvent): void => {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

    this.sound.unlock();
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) {
      e.preventDefault();
    }

    if (e.code === 'Space' && !e.repeat) {
      this.jumpQueued = true;
    }
    if (e.code === 'KeyF' && !e.repeat && this.gameState === 'playing') {
      this.toggleEnterExitCar();
    }
    if (e.code === 'KeyC' && !e.repeat && this.gameState === 'playing') {
      this.cycleCamera();
    }
    if (e.code === 'KeyM' && !e.repeat) {
      this.toggleMute();
    }
    if (e.code === 'KeyR' && !e.repeat && this.gameState === 'playing') {
      this.restart();
    }
    if ((e.code === 'Escape' || e.code === 'KeyP') && !e.repeat) {
      if (this.gameState === 'playing' || this.gameState === 'paused') {
        this.togglePause();
      }
    }
    if ((e.code === 'Enter' || e.code === 'Space') && this.gameState === 'title' && !e.repeat) {
      this.startRace();
      return;
    }
    this.keys.add(e.code);
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private onWindowBlur = (): void => {
    this.keys.clear();
    this.touchState = {
      forward: false,
      backward: false,
      left: false,
      right: false,
      nitro: false,
      drift: false,
      jump: false,
    };
  };

  private attachEvents(): void {
    window.addEventListener('pointerdown', this.onFirstPointerDown, { once: true, passive: true });
    window.addEventListener('keydown', this.onKeyDown, { passive: false });
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onWindowBlur);
    document.addEventListener('visibilitychange', this.onWindowBlur);

    this.resizeObserver = new ResizeObserver(() => {
      if (!this.renderer || this.disposed) return;
      const w = this.container.clientWidth || window.innerWidth;
      const h = this.container.clientHeight || window.innerHeight;
      this.camera.aspect = w / Math.max(1, h);
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(w, h);
      this.composer?.setSize(w, h);
      this.bloomPass?.resolution.set(Math.floor(w / 2), Math.floor(h / 2));
    });
    this.resizeObserver.observe(this.container);
  }

  // ---- Main Simulation & Render Loop ----

  private afterDraw(cb: () => void): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (typeof gl.fenceSync !== 'function') {
      this.frameId = window.setTimeout(cb, 32);
      return;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed) {
        if (sync) gl.deleteSync(sync);
        return;
      }
      const state = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
      if (state === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 24);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  private scheduleNextFrame(): void {
    if (this.disposed) return;
    if (this.isSoftwareGl) {
      this.afterDraw(this.tick);
    } else {
      this.frameId = requestAnimationFrame(this.tick);
    }
  }

  private spawnParticle(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    r: number,
    g: number,
    b: number,
    life = 0.55
  ): void {
    const i = this.particleCursor;
    this.particleCursor = (this.particleCursor + 1) % PARTICLE_COUNT;
    this.particlePositions[i * 3] = x;
    this.particlePositions[i * 3 + 1] = y;
    this.particlePositions[i * 3 + 2] = z;
    this.particleVel[i * 3] = vx;
    this.particleVel[i * 3 + 1] = vy;
    this.particleVel[i * 3 + 2] = vz;
    this.particleColors[i * 3] = r;
    this.particleColors[i * 3 + 1] = g;
    this.particleColors[i * 3 + 2] = b;
    this.particleLife[i] = life;
  }

  private tick = (): void => {
    if (this.disposed || !this.renderer) return;

    const now = performance.now();
    const rawDt = (now - this.lastFrameMs) / 1000;
    this.lastFrameMs = now;
    const dt = Math.min(Math.max(rawDt, 0.001), 0.05);
    this.elapsed += dt;

    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) this.toast = null;
    }

    // Continuous 24h dynamic day/night solar clock
    if (this.autoCycle && this.gameState !== 'paused') {
      this.timeHours = (this.timeHours + dt * 0.28) % 24;
      this.timeOfDay = hoursToTimeOfDay(this.timeHours);
    }

    // Storm lightning flash simulation
    if (this.weather === 'storm' && this.gameState !== 'paused') {
      this.nextLightningTimer -= dt;
      if (this.nextLightningTimer <= 0) {
        this.stormFlash = 0.95;
        this.sound.playThunder();
        this.nextLightningTimer = 4.2 + Math.random() * 6.5;
      }
      this.stormFlash = Math.max(0, this.stormFlash - dt * 2.8);
    } else if (this.stormFlash > 0) {
      this.stormFlash = Math.max(0, this.stormFlash - dt * 4);
    }

    // Animate sky clouds, wind-swaying foliage/grass, water waves, volcano mist, boats & pedestrians
    if (this.world) {
      this.world.skyMaterial.uniforms.uTime.value = this.elapsed;
      for (const wu of this.world.windUniforms) {
        wu.value = this.elapsed;
      }
      if (this.autoCycle || this.weather === 'storm') {
        applyEnvironmentLighting(
          this.world,
          this.track,
          this.timeHours,
          this.weather,
          this.sunLight,
          this.hemiLight,
          this.scene,
          this.stormFlash
        );
      }
      if (this.world.waterMaterial) {
        this.world.waterMaterial.uniforms.uTime.value = this.elapsed;
      }
      for (const band of this.world.cloudBands) {
        band.rotation.z += dt * 0.035;
      }
      for (const boat of this.world.boats) {
        boat.angle += boat.speed * dt;
        const bx = boat.cx + Math.cos(boat.angle) * boat.radius;
        const bz = boat.cz + Math.sin(boat.angle) * boat.radius;
        boat.mesh.position.set(
          bx,
          this.track.waterLevel + Math.sin(this.elapsed * 1.4 + boat.angle) * 0.12 - 0.1,
          bz
        );
        boat.mesh.rotation.y = -boat.angle;
      }
      for (const ped of this.world.pedestrians) {
        ped.angle += ped.speed * dt;
        const px = ped.baseX + Math.cos(ped.angle) * ped.radius;
        const pz = ped.baseZ + Math.sin(ped.angle) * ped.radius;
        ped.mesh.position.set(px, surfaceHeightAt(this.curve, px, pz), pz);
        ped.mesh.rotation.y = -ped.angle;
      }
    }

    // Title screen scenic aerial orbit over iconic Kigali Convention Centre / landmark
    if (this.gameState === 'title') {
      this.titleAngle += dt * 0.095;
      const lm = this.track.landmarks[0];
      const cx = lm ? lm.x : 0;
      const cz = lm ? lm.z : 0;
      const rad = 84;
      this.camera.position.set(
        cx + Math.cos(this.titleAngle - 1.15) * rad,
        30 + Math.sin(this.titleAngle * 1.1) * 3.5,
        cz + Math.sin(this.titleAngle - 1.15) * rad
      );
      this.camera.lookAt(cx, 12, cz);
      stepTraffic(
        this.trafficMeshes.map((t) => t.unit),
        this.curve,
        dt
      );
      this.syncActorsToMeshes();
    } else if (this.gameState === 'playing') {
      this.updatePlaying(dt);
    }

    // Update particle pool
    for (let i = 0; i < PARTICLE_COUNT; i++) {
      if (this.particleLife[i] > 0) {
        this.particleLife[i] -= dt;
        this.particlePositions[i * 3] += this.particleVel[i * 3] * dt;
        this.particlePositions[i * 3 + 1] += this.particleVel[i * 3 + 1] * dt;
        this.particlePositions[i * 3 + 2] += this.particleVel[i * 3 + 2] * dt;
        this.particleVel[i * 3 + 1] += 1.4 * dt;
        if (this.particleLife[i] <= 0) {
          this.particlePositions[i * 3 + 1] = -999;
        }
      }
    }
    this.particlePoints.geometry.attributes.position.needsUpdate = true;
    this.particlePoints.geometry.attributes.color.needsUpdate = true;

    // Rain / storm streaks following camera
    if (this.rainActive) {
      this.rainLines.position.set(
        this.camera.position.x - ((this.elapsed * 4) % 8),
        this.camera.position.y - 12 - ((this.elapsed * (this.weather === 'storm' ? 44 : 32)) % 18),
        this.camera.position.z
      );
    }

    // Move shadow frustum tightly around player for razor-sharp directional shadows
    const focusX = this.controlMode === 'foot' ? this.footState.x : this.carState.x;
    const focusY = this.controlMode === 'foot' ? this.footState.y : this.carState.y;
    const focusZ = this.controlMode === 'foot' ? this.footState.z : this.carState.z;
    const sunDir = this.world?.skyMaterial.uniforms.sunDir.value;
    this.sunLight.target.position.set(focusX, focusY, focusZ);
    if (sunDir) {
      this.sunLight.position.set(
        focusX + sunDir.x * 165,
        focusY + Math.max(40, sunDir.y * 195),
        focusZ + sunDir.z * 165
      );
    }

    // Subtle bloom adaptation (richer glow at night/dusk)
    if (this.bloomPass) {
      this.bloomPass.strength =
        this.timeOfDay === 'night' ? 0.56 : this.timeOfDay === 'dusk' ? 0.44 : 0.28;
    }

    this.renderNow();

    if (now - this.lastHudMs > 110) {
      this.pushHud(false);
      this.lastHudMs = now;
    }
    this.scheduleNextFrame();
  };

  private renderNow(): void {
    if (!this.sceneReady || !this.renderer || !this.scene || !this.camera) return;
    if (this.composer) {
      try {
        this.composer.render();
      } catch {
        this.composer.dispose();
        this.composer = null;
        this.bloomPass = null;
        this.renderer.render(this.scene, this.camera);
      }
    } else {
      try {
        this.renderer.render(this.scene, this.camera);
      } catch (err) {
        console.warn('[Discover Rwanda] render frame skipped:', err);
      }
    }
  }

  private updatePlaying(dt: number): void {
    const input: InputState = {
      forward: this.keys.has('KeyW') || this.keys.has('ArrowUp') || this.touchState.forward,
      backward: this.keys.has('KeyS') || this.keys.has('ArrowDown') || this.touchState.backward,
      left: this.keys.has('KeyA') || this.keys.has('ArrowLeft') || this.touchState.left,
      right: this.keys.has('KeyD') || this.keys.has('ArrowRight') || this.touchState.right,
      nitro: this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || this.touchState.nitro,
      drift: this.keys.has('Space') || this.touchState.drift,
      jump: this.keys.has('Space') || this.touchState.jump,
      jumpJustPressed: this.jumpQueued,
      interactJustPressed: this.interactQueued,
    };
    this.jumpQueued = false;
    this.interactQueued = false;

    const rainLevel = this.weather === 'storm' ? 1.0 : this.weather === 'rain' ? 0.65 : 0;

    if (this.countdown > 0) {
      this.countdown = Math.max(0, this.countdown - dt);
      const cInt = Math.ceil(this.countdown);
      if (cInt !== this.lastCountdownInt && cInt >= 0 && cInt <= 3) {
        this.lastCountdownInt = cInt;
        this.sound.playCountdown(cInt === 0);
      }
      this.sound.updateContinuous(
        true,
        true,
        0,
        input.forward ? 0.65 : 0.2,
        false,
        false,
        rainLevel
      );
      this.updateCamera(dt);
      this.syncActorsToMeshes();
      return;
    }

    if (this.playMode === 'race') {
      this.raceTime += dt;
    }

    const spec = getCarById(this.save.selectedCar);
    const upgrades = this.save.upgrades[spec.id] ?? { engine: 0, handling: 0, nitro: 0, brakes: 0 };
    const stats = getEffectiveCarStats(spec, upgrades);

    if (this.controlMode === 'car') {
      const { completedLap, finishedRace } = stepCarPhysics(
        this.carState,
        input,
        stats,
        this.curve,
        dt,
        this.track.laps,
        this.raceTime,
        this.playMode === 'race'
      );

      if (completedLap && !finishedRace) {
        this.sound.playChime();
        this.showToast(`Lap ${this.carState.lap} / ${this.track.laps}`);
      }
      if (finishedRace) {
        this.handleRaceFinish();
      }

      // Exhaust nitro flames, drift smoke, wet-road tire spray & off-road Rwanda red dust
      const fx = Math.sin(this.carState.heading);
      const fz = Math.cos(this.carState.heading);
      if (this.carState.isBoosting) {
        this.spawnParticle(
          this.carState.x - fx * 2.6 + (Math.random() - 0.5) * 0.5,
          this.carState.y + 0.4,
          this.carState.z - fz * 2.6 + (Math.random() - 0.5) * 0.5,
          -fx * 8,
          0.6,
          -fz * 8,
          0.22,
          0.74,
          0.98,
          0.28
        );
      } else if (this.carState.isDrifting) {
        this.spawnParticle(
          this.carState.x - fx * 1.7 + (Math.random() - 0.5) * 1.3,
          this.carState.y + 0.2,
          this.carState.z - fz * 1.7 + (Math.random() - 0.5) * 1.3,
          (Math.random() - 0.5) * 2,
          1.2,
          (Math.random() - 0.5) * 2,
          0.88,
          0.9,
          0.92,
          0.48
        );
      } else if (this.rainActive && this.carState.speed > 12) {
        this.spawnParticle(
          this.carState.x - fx * 1.9 + (Math.random() - 0.5) * 1.6,
          this.carState.y + 0.22,
          this.carState.z - fz * 1.9 + (Math.random() - 0.5) * 1.6,
          -fx * 2.5 + (Math.random() - 0.5) * 1.8,
          1.6,
          -fz * 2.5 + (Math.random() - 0.5) * 1.8,
          0.78,
          0.88,
          0.98,
          0.38
        );
      } else if (!this.carState.onRoad && this.carState.speed > 10) {
        this.spawnParticle(
          this.carState.x - fx * 1.8 + (Math.random() - 0.5) * 1.2,
          this.carState.y + 0.25,
          this.carState.z - fz * 1.8 + (Math.random() - 0.5) * 1.2,
          (Math.random() - 0.5) * 1.5,
          1.4,
          (Math.random() - 0.5) * 1.5,
          0.66,
          0.36,
          0.22,
          0.45
        );
      }

      this.sound.updateContinuous(
        true,
        true,
        this.carState.speed * 3.6,
        this.carState.rpmRatio,
        this.carState.isBoosting,
        this.carState.isDrifting,
        rainLevel
      );
    } else {
      // On-foot hill-climbing exploration physics
      const prevGrounded = this.footState.grounded;
      stepFootPhysics(this.footState, input, this.cameraYaw, this.curve, dt);
      if (prevGrounded && !this.footState.grounded && this.footState.vy > 4) {
        this.sound.playJump();
      }
      // Footstep audio & dust/splash puffs synced to real walkDistance
      if (this.footState.grounded && this.footState.walkDistance - this.lastFootStepDist > 2.3) {
        this.lastFootStepDist = this.footState.walkDistance;
        this.sound.playFootstep(this.footState.climbing);
        if (this.footState.climbing || this.footState.sprinting || this.rainActive) {
          const isDust = !this.rainActive;
          this.spawnParticle(
            this.footState.x + (Math.random() - 0.5) * 0.4,
            this.footState.y + 0.14,
            this.footState.z + (Math.random() - 0.5) * 0.4,
            (Math.random() - 0.5) * 0.8,
            0.9,
            (Math.random() - 0.5) * 0.8,
            isDust ? 0.68 : 0.78,
            isDust ? 0.4 : 0.88,
            isDust ? 0.24 : 0.98,
            0.35
          );
        }
      }
      this.sound.updateContinuous(false, false, 0, 0, false, false, rainLevel);
    }

    // Step AI racers
    for (const item of this.aiRigs) {
      stepAICar(
        item.ai,
        this.curve,
        this.carState.progress,
        dt,
        this.track.laps,
        this.raceTime
      );
      if (this.controlMode === 'car') {
        const hit = resolveCarCollision(this.carState, item.ai.state, 3.2);
        if (hit > 4) {
          this.camShakeTrauma = Math.min(1, this.camShakeTrauma + 0.35);
          this.sound.playCollision(hit);
        }
      }
    }

    // Step living traffic & check collisions
    stepTraffic(
      this.trafficMeshes.map((t) => t.unit),
      this.curve,
      dt
    );
    if (this.controlMode === 'car') {
      for (const tr of this.trafficMeshes) {
        const minD = tr.unit.kind === 'bus' ? 3.8 : tr.unit.kind === 'moto' ? 1.9 : 2.9;
        const dx = tr.unit.x - this.carState.x;
        const dz = tr.unit.z - this.carState.z;
        const d = Math.hypot(dx, dz);
        if (d < minD && d > 0.001) {
          const nx = dx / d;
          const nz = dz / d;
          this.carState.x -= nx * (minD - d);
          this.carState.z -= nz * (minD - d);
          this.carState.vx *= 0.65;
          this.carState.vz *= 0.65;
          this.carState.damage = Math.min(100, this.carState.damage + 4);
          this.camShakeTrauma = Math.min(1, this.camShakeTrauma + 0.42);
          this.sound.playCollision(12);
        }
      }
    }

    // Landmark discovery check (driving or hiking!)
    const px = this.controlMode === 'foot' ? this.footState.x : this.carState.x;
    const pz = this.controlMode === 'foot' ? this.footState.z : this.carState.z;
    for (const lm of this.track.landmarks) {
      if (
        !this.save.discoveredLandmarks.includes(lm.id) &&
        Math.hypot(px - lm.x, pz - lm.z) < 28
      ) {
        const next: SaveData = {
          ...this.save,
          creditsRwf: this.save.creditsRwf + lm.rewardRwf,
          discoveredLandmarks: [...this.save.discoveredLandmarks, lm.id],
        };
        this.save = next;
        this.callbacks.onSaveUpdate(next);
        this.sound.playChime();
        this.showToast(`Discovered ${lm.name}! +${lm.rewardRwf.toLocaleString()} RWF`);
      }
    }

    this.camShakeTrauma = Math.max(0, this.camShakeTrauma - dt * 2.1);
    this.updateCamera(dt);
    this.syncActorsToMeshes();
  }

  private handleRaceFinish(): void {
    const pos = this.computePosition();
    const reward =
      pos === 1
        ? this.track.rewardFirst
        : pos === 2
        ? this.track.rewardSecond
        : pos === 3
        ? this.track.rewardThird
        : this.track.rewardFinish;
    const driftBonus = Math.round(this.carState.totalDriftScore * 8);
    const prevBest = this.save.bestTimes[this.trackId] ?? null;
    const isNewBest = prevBest === null || this.raceTime < prevBest;

    const next: SaveData = {
      ...this.save,
      creditsRwf: this.save.creditsRwf + reward + driftBonus,
      careerWins: this.save.careerWins + (pos === 1 ? 1 : 0),
      racesCompleted: this.save.racesCompleted + 1,
      totalDriftPoints: this.save.totalDriftPoints + this.carState.totalDriftScore,
      bestTimes: {
        ...this.save.bestTimes,
        [this.trackId]: isNewBest ? this.raceTime : (prevBest as number),
      },
    };
    this.save = next;
    this.callbacks.onSaveUpdate(next);
    this.lastResult = {
      won: pos === 1,
      position: pos,
      timeSec: this.raceTime,
      bestTimeSec: isNewBest ? this.raceTime : prevBest,
      isNewBest,
      rewardRwf: reward,
      driftBonusRwf: driftBonus,
    };
    this.gameState = 'gameover';
    this.syncBodyState();
    this.sound.playChime();
    this.sound.updateContinuous(false, false, 0, 0, false, false, 0);
    this.pushHud(true);
  }

  private computePosition(): number {
    if (this.playMode !== 'race') return 1;
    let rank = 1;
    for (const r of this.aiRigs) {
      if (r.ai.state.progress > this.carState.progress) rank++;
    }
    return rank;
  }

  private updateCamera(dt: number): void {
    const shake = this.camShakeTrauma * this.camShakeTrauma * 0.45;
    const shakeX = (Math.random() - 0.5) * shake;
    const shakeY = (Math.random() - 0.5) * shake;

    if (this.controlMode === 'foot') {
      this.cameraYaw = wrapAngle(this.cameraYaw);
      if (this.keys.has('KeyQ')) this.cameraYaw += dt * 1.85;
      if (this.keys.has('KeyE')) this.cameraYaw -= dt * 1.85;

      const dist = 6.9;
      this._vDesired.set(
        this.footState.x + Math.sin(this.cameraYaw) * dist,
        this.footState.y + 3.0 + Math.max(0, this.footState.slopeAngle * 1.5),
        this.footState.z + Math.cos(this.cameraYaw) * dist
      );
      this._vLook.set(this.footState.x, this.footState.y + 1.55, this.footState.z);
      const damp = 1 - Math.exp(-9 * dt);
      this.camera.position.lerp(this._vDesired, damp);
      this.camera.lookAt(this._vLook);
      this.camera.fov += ((this.footState.sprinting ? 65 : 60) - this.camera.fov) * (1 - Math.exp(-6 * dt));
      this.camera.updateProjectionMatrix();
      return;
    }

    const fx = Math.sin(this.carState.heading);
    const fz = Math.cos(this.carState.heading);
    const speedRatio = Math.min(1, this.carState.speed / 68);
    const targetFov = this.carState.isBoosting ? 79 : 60 + speedRatio * 12;
    this.camera.fov += (targetFov - this.camera.fov) * (1 - Math.exp(-6 * dt));
    this.camera.updateProjectionMatrix();

    if (this.cameraMode === 'bumper') {
      this._vDesired.set(
        this.carState.x + fx * 1.2,
        this.carState.y + 1.35 + shakeY * 0.4,
        this.carState.z + fz * 1.2
      );
      this._vLook.set(
        this.carState.x + fx * 28,
        this.carState.y + 1.1,
        this.carState.z + fz * 28
      );
      this.camera.position.copy(this._vDesired);
      this.camera.lookAt(this._vLook);
      return;
    }

    if (this.cameraMode === 'orbit') {
      const a = this.elapsed * 0.45 + this.carState.heading;
      this._vDesired.set(
        this.carState.x + Math.sin(a) * 11.8,
        this.carState.y + 4.4,
        this.carState.z + Math.cos(a) * 11.8
      );
      this._vLook.set(this.carState.x, this.carState.y + 1.1, this.carState.z);
    } else {
      const camDist = 9.4 + speedRatio * 2.2 + (this.carState.isBoosting ? 1.1 : 0);
      this._vDesired.set(
        this.carState.x - fx * camDist + shakeX,
        this.carState.y + 3.6 + shakeY,
        this.carState.z - fz * camDist
      );
      this._vLook.set(
        this.carState.x + fx * 8,
        this.carState.y + 1.35,
        this.carState.z + fz * 8
      );
    }

    const posDamp = 1 - Math.exp(-7.5 * dt);
    this.camera.position.lerp(this._vDesired, posDamp);
    this._vTarget.copy(this._vLook);
    this.camera.lookAt(this._vTarget);
  }

  private syncActorsToMeshes(): void {
    const hlOn =
      this.timeOfDay === 'night' ||
      this.timeOfDay === 'dusk' ||
      this.weather === 'storm';

    if (this.playerRig) {
      const c = this.carState;
      this.playerRig.group.position.set(c.x, c.y + c.suspensionBounce, c.z);
      this.playerRig.group.rotation.y = c.heading;
      this.playerRig.bodyGroup.rotation.x = c.pitch;
      this.playerRig.bodyGroup.rotation.z = c.roll;
      for (const w of this.playerRig.wheels) w.rotation.x = c.wheelSpin;
      for (const p of this.playerRig.frontSteerPivots) p.rotation.y = c.steerAngle;
      for (const f of this.playerRig.nitroFlames) {
        f.visible = c.isBoosting;
        if (c.isBoosting) {
          f.scale.set(1, 1, 0.85 + Math.random() * 0.45);
        }
      }
      this.playerRig.taillightMat.emissiveIntensity = c.braking ? 4.2 : hlOn ? 2.4 : 1.25;
      this.playerRig.headlightMat.emissiveIntensity = hlOn ? 3.8 : 1.5;
      (this.playerRig.headlightPool.material as THREE.MeshBasicMaterial).opacity = hlOn ? 0.42 : 0;
      if (this.headlightGlow) {
        const fx = Math.sin(c.heading);
        const fz = Math.cos(c.heading);
        this.headlightGlow.intensity = hlOn ? 22 : 0;
        this.headlightGlow.position.set(c.x + fx * 2.2, c.y + 0.9, c.z + fz * 2.2);
        this.headlightGlow.target.position.set(c.x + fx * 24, c.y, c.z + fz * 24);
      }
    }

    // Articulated explorer character with distance-synced stride & hill-climb lean
    if (this.charRig && this.controlMode === 'foot') {
      const f = this.footState;
      this.charRig.group.position.set(f.x, f.y, f.z);
      this.charRig.group.rotation.y = f.heading;
      this.charRig.bodyPivot.rotation.x = f.leanAngle;
      this.charRig.bodyPivot.scale.set(f.scaleXZ, f.scaleY, f.scaleXZ);
      const amp = f.climbing ? 1.0 : f.sprinting ? 0.95 : 0.62;
      const stride = f.speed > 0.3 ? Math.sin(f.walkDistance * 2.15) * amp : 0;
      this.charRig.leftLeg.rotation.x = stride;
      this.charRig.rightLeg.rotation.x = -stride;
      this.charRig.leftArm.rotation.x = -stride * 0.85;
      this.charRig.rightArm.rotation.x = stride * 0.85;
    }

    for (const item of this.aiRigs) {
      const c = item.ai.state;
      item.rig.group.position.set(c.x, c.y + c.suspensionBounce, c.z);
      item.rig.group.rotation.y = c.heading;
      item.rig.bodyGroup.rotation.x = c.pitch;
      item.rig.bodyGroup.rotation.z = c.roll;
      for (const w of item.rig.wheels) w.rotation.x = c.wheelSpin;
      for (const p of item.rig.frontSteerPivots) p.rotation.y = c.steerAngle;
      for (const f of item.rig.nitroFlames) f.visible = c.isBoosting;
      (item.rig.headlightPool.material as THREE.MeshBasicMaterial).opacity = hlOn ? 0.28 : 0;
    }

    for (const t of this.trafficMeshes) {
      t.mesh.position.set(t.unit.x, t.unit.y, t.unit.z);
      t.mesh.rotation.y = t.unit.heading;
    }
  }

  private pushHud(force: boolean): void {
    if (!force && this.disposed) return;
    if (!this.sceneReady || !this.carState || !this.footState || !this.track) return;
    const isFoot = this.controlMode === 'foot';
    const px = isFoot ? this.footState.x : this.carState.x;
    const pz = isFoot ? this.footState.z : this.carState.z;
    const py = isFoot ? this.footState.y : this.carState.y;
    const heading = isFoot ? this.footState.heading : this.carState.heading;
    let nearLandmark: HudSnapshot['nearLandmark'] = null;
    for (const lm of this.track.landmarks) {
      if (Math.hypot(px - lm.x, pz - lm.z) < 34) {
        nearLandmark = {
          id: lm.id,
          name: lm.name,
          subtitle: lm.subtitle,
          discovered: this.save.discoveredLandmarks.includes(lm.id),
        };
        break;
      }
    }

    const syncedGrid = getTrackElevationGrid(this.trackId);
    const elevationM = Math.round((syncedGrid ? syncedGrid.centerElevM : 0) + py);

    this.callbacks.onHudUpdate({
      gameState: this.gameState,
      playMode: this.playMode,
      controlMode: this.controlMode,
      cameraMode: this.cameraMode,
      trackId: this.trackId,
      timeOfDay: this.timeOfDay,
      timeHours: this.timeHours,
      autoCycle: this.autoCycle,
      weather: this.weather,
      speedKmh: Math.round(this.carState.speed * 3.6),
      gear: this.carState.gear,
      rpmRatio: this.carState.rpmRatio,
      nitroPct: Math.round((this.carState.nitro / Math.max(1, this.carState.maxNitro)) * 100),
      isBoosting: this.carState.isBoosting,
      isDrifting: this.carState.isDrifting,
      driftScore: Math.round(this.carState.driftScore),
      totalDriftScore: Math.round(this.carState.totalDriftScore),
      damagePct: Math.round(this.carState.damage),
      onRoad: this.carState.onRoad,
      position: this.computePosition(),
      totalRacers: this.playMode === 'race' ? this.aiRigs.length + 1 : 1,
      lap: this.carState.lap,
      totalLaps: this.track.laps,
      raceTime: this.raceTime,
      countdown: this.countdown,
      nearCar: isFoot && isPlayerNearCar(this.footState, this.carState, 8.8),
      nearLandmark,
      discoveredCount: this.save.discoveredLandmarks.length,
      totalLandmarks: TOTAL_LANDMARKS,
      toast: this.toast,
      creditsRwf: this.save.creditsRwf,
      elevationM,
      elevationSynced: syncedGrid !== null,
      staminaPct: Math.round(this.footState.stamina),
      climbing: this.footState.climbing,
      slopePct: Math.round(Math.tan(this.footState.slopeAngle) * 100),
      headingDeg: Math.round(((heading * 180) / Math.PI + 360) % 360),
      result: this.lastResult,
    });
  }

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    window.clearTimeout(this.frameId);
    window.removeEventListener('pointerdown', this.onFirstPointerDown);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onWindowBlur);
    document.removeEventListener('visibilitychange', this.onWindowBlur);
    this.resizeObserver?.disconnect();
    this.world?.dispose();
    this.textures?.dispose();
    this.sound.dispose();
    this.composer?.dispose();
    this.renderer?.dispose();
    if (this.renderer?.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
