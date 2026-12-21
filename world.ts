import * as THREE from "three";
import type { MatchSim } from "./sim";
import type { Player } from "./types";
import { HAIR, KITS, PITCH, SKIN } from "./teams";

type Rig = {
  root: THREE.Group;
  torso: THREE.Group;
  armL: THREE.Group;
  armR: THREE.Group;
  legL: THREE.Group;
  legR: THREE.Group;
  ring: THREE.Mesh;
  hint: THREE.Mesh;
};

export class MatchWorld {
  readonly failed: boolean;
  private renderer: THREE.WebGLRenderer | null = null;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private rigs = new Map<number, Rig>();
  private ball: THREE.Object3D;
  private ballShadow: THREE.Mesh;
  private offside: THREE.Mesh;
  private referee: THREE.Group;
  private linA: THREE.Group;
  private linB: THREE.Group;
  private trails: THREE.Mesh[] = [];
  private trailI = 0;
  private orbit = 0.6;
  private camPos = new THREE.Vector3(28, 24, 48);
  private desired = new THREE.Vector3();
  private look = new THREE.Vector3(0, 1, 0);
  private trash: Array<{ dispose: () => void }> = [];
  private reduce: boolean;
  private canvas: HTMLCanvasElement;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    this.camera = new THREE.PerspectiveCamera(52, 1, 0.15, 280);
    let renderer: THREE.WebGLRenderer | null = null;
    try {
      renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: "high-performance" });
    } catch {
      renderer = null;
    }
    this.failed = !renderer;
    this.renderer = renderer;
    if (!renderer) {
      this.ball = new THREE.Object3D();
      this.ballShadow = new THREE.Mesh();
      this.offside = new THREE.Mesh();
      this.referee = new THREE.Group();
      this.linA = new THREE.Group();
      this.linB = new THREE.Group();
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.6));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.scene.background = new THREE.Color(0x0b1018);
    this.scene.fog = new THREE.Fog(0x0b1018, 55, 155);
    this.bootLights();
    this.bootPitch();
    this.bootStadium();
    this.bootGoals();
    this.ball = this.bootBall();
    this.ballShadow = this.blob(0.55, 0x000000, 0.35);
    this.scene.add(this.ballShadow);
    this.offside = new THREE.Mesh(
      new THREE.PlaneGeometry(68, 0.18),
      new THREE.MeshBasicMaterial({ color: 0xf0b429, transparent: true, opacity: 0.35, depthWrite: false, side: THREE.DoubleSide }),
    );
    this.offside.rotation.x = -Math.PI / 2;
    this.offside.position.y = 0.04;
    this.offside.visible = false;
    this.scene.add(this.offside);
    this.referee = this.figure({ shirt: 0x1a1c22, shorts: 0x111216, sock: 0x1a1c22, skin: SKIN[1], hair: HAIR[0], scale: 0.96 });
    this.linA = this.figure({ shirt: 0xf4efe4, shorts: 0x111216, sock: 0x111216, skin: SKIN[2], hair: HAIR[1], scale: 0.9 });
    this.linB = this.figure({ shirt: 0xf4efe4, shorts: 0x111216, sock: 0x111216, skin: SKIN[0], hair: HAIR[0], scale: 0.9 });
    this.scene.add(this.referee, this.linA, this.linB);
    this.resize();
  }

  resize() {
    if (!this.renderer) return;
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / Math.max(1, h);
    this.camera.updateProjectionMatrix();
  }

  render(sim: MatchSim, dt: number) {
    if (!this.renderer) return;
    this.syncPlayers(sim);
    this.syncBall(sim, dt);
    this.syncExtras(sim, dt);
    this.syncCamera(sim, dt);
    if (sim.shake > 0.002 && !this.reduce) {
      this.camera.position.x += Math.sin(sim.t * 68) * sim.shake;
      this.camera.position.y += Math.cos(sim.t * 57) * sim.shake * 0.55;
    }
    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    for (const item of this.trash) item.dispose();
    this.renderer?.dispose();
  }

  private track<T extends { dispose: () => void }>(item: T) {
    this.trash.push(item);
    return item;
  }

  private mat(color: number, rough = 0.6, emissive = 0, intensity = 0) {
    const m = new THREE.MeshStandardMaterial({
      color,
      roughness: rough,
      metalness: 0.04,
      emissive,
      emissiveIntensity: intensity,
    });
    return this.track(m);
  }

  private bootLights() {
    this.scene.add(new THREE.AmbientLight(0xb7c6d8, 0.42));
    const hemi = new THREE.HemisphereLight(0xd5e4f5, 0x1c3a28, 0.62);
    this.scene.add(hemi);
    const sun = new THREE.DirectionalLight(0xfff0d2, 1.25);
    sun.position.set(28, 42, 16);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.left = -60;
    sun.shadow.camera.right = 60;
    sun.shadow.camera.top = 75;
    sun.shadow.camera.bottom = -75;
    sun.shadow.camera.near = 5;
    sun.shadow.camera.far = 120;
    sun.shadow.bias = -0.0006;
    sun.shadow.normalBias = 0.04;
    this.scene.add(sun);
    const spots: Array<[number, number]> = [
      [42, 58],
      [-42, 58],
      [42, -58],
      [-42, -58],
    ];
    for (const [x, z] of spots) {
      const spot = new THREE.SpotLight(0xfff3d4, 90, 170, 0.62, 0.55, 1);
      spot.position.set(x, 22, z);
      spot.target.position.set(0, 0, 0);
      this.scene.add(spot, spot.target);
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.38, 22, 8), this.mat(0x2a313c, 0.45, 0, 0));
      pole.position.set(x, 11, z);
      const head = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.45, 1.1), this.mat(0xffe7b0, 0.3, 0xffd98a, 1.6));
      head.position.set(x, 22.2, z);
      head.lookAt(0, 8, 0);
      this.scene.add(pole, head);
    }
  }

  private bootPitch() {
    const ground = new THREE.Mesh(new THREE.CircleGeometry(130, 40), this.mat(0x101612, 1));
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.04;
    this.scene.add(ground);
    const tex = this.track(new THREE.CanvasTexture(drawPitch()));
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    const pitch = new THREE.Mesh(new THREE.PlaneGeometry(68, 105), this.mat(0xffffff, 0.96));
    (pitch.material as THREE.MeshStandardMaterial).map = tex;
    pitch.rotation.x = -Math.PI / 2;
    pitch.receiveShadow = true;
    this.scene.add(pitch);
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.05, 1.55, 6), this.mat(0xf4f4f4, 0.4));
        pole.position.set(sx * 34.15, 0.78, sz * 52.65);
        const flag = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.26), this.mat(sx === sz ? 0xf0b429 : 0xd7e7ea, 0.5));
        flag.position.set(sx * 34.15 + sx * 0.2, 1.42, sz * 52.65);
        this.scene.add(pole, flag);
      }
    }
  }

  private bootStadium() {
    const concrete = this.mat(0x1a222c, 0.9);
    const step = this.mat(0x24303c, 0.86);
    const addTier = (x: number, y: number, z: number, w: number, h: number, d: number, alt = false) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), alt ? step : concrete);
      mesh.position.set(x, y, z);
      mesh.receiveShadow = true;
      this.scene.add(mesh);
    };
    for (let i = 0; i < 6; i++) {
      const h = 1.4 + i * 0.55;
      addTier(0, h / 2, 59.5 + i * 2.5, 86, h, 2.4, i % 2 === 0);
      addTier(0, h / 2, -59.5 - i * 2.5, 86, h, 2.4, i % 2 === 0);
    }
    for (let i = 0; i < 5; i++) {
      const h = 1.3 + i * 0.55;
      addTier(40.5 + i * 2.3, h / 2, 0, 2.2, h, 100, i % 2 === 0);
      addTier(-40.5 - i * 2.3, h / 2, 0, 2.2, h, 100, i % 2 === 1);
    }
    const boards: Array<[string, string, string, number, number, number]> = [
      ["LANTERN LEAGUE", "#f0b429", "#1a140c", 0, 0.7, 55.2],
      ["NORTH DOCK", "#141b24", "#f4efe4", -24, 0.7, 55.2],
      ["HARBOR RADIO", "#17324a", "#d7e7ea", 24, 0.7, 55.2],
      ["VALE CIDER", "#8fd4d6", "#102028", 0, 0.7, -55.2],
      ["NIGHTWIRE", "#141b24", "#f0b429", -22, 0.7, -55.2],
      ["KEEL & CO", "#1c2633", "#f4efe4", 22, 0.7, -55.2],
    ];
    for (const [label, bg, fg, x, y, z] of boards) {
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(16, 1.35), boardMat(label, bg, fg));
      mesh.position.set(x, y, z);
      if (z > 0) mesh.rotation.y = Math.PI;
      this.scene.add(mesh);
    }
    const sideBoards = [
      ["FLOODLIGHT", "#f0b429", "#1a140c", 36.4, 18],
      ["SOUTH STAND", "#141b24", "#f4efe4", 36.4, -8],
      ["TIDE GLASS", "#17324a", "#d7e7ea", 36.4, -32],
      ["DOCKYARD", "#1c2633", "#f0b429", -36.4, 16],
      ["NIGHT LEAGUE", "#8fd4d6", "#102028", -36.4, -12],
    ] as const;
    for (const [label, bg, fg, x, z] of sideBoards) {
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(14, 1.35), boardMat(label, bg, fg));
      mesh.position.set(x, 0.7, z);
      mesh.rotation.y = x > 0 ? -Math.PI / 2 : Math.PI / 2;
      this.scene.add(mesh);
    }
    this.bootCrowd();
  }

  private bootCrowd() {
    const geo = this.track(new THREE.SphereGeometry(0.28, 6, 5));
    const mat = this.mat(0xffffff, 0.75);
    const count = 980;
    const mesh = new THREE.InstancedMesh(geo, mat, count);
    const dummy = new THREE.Object3D();
    const color = new THREE.Color();
    const palette = [0xf0b429, 0x1a140c, 0xd7e7ea, 0x17324a, 0x8b3d3d, 0x2c3a4a, 0xcbbfa8, 0x3e5344, 0x6a5630];
    let n = 0;
    const plant = (x: number, y: number, z: number) => {
      if (n >= count) return;
      dummy.position.set(x, y, z);
      dummy.scale.setScalar(0.75 + ((n * 17) % 10) / 28);
      dummy.rotation.set(0, 0, 0);
      dummy.updateMatrix();
      mesh.setMatrixAt(n, dummy.matrix);
      color.setHex(palette[n % palette.length]);
      mesh.setColorAt(n, color);
      n++;
    };
    for (let row = 0; row < 6; row++) {
      const y = 1.7 + row * 0.72;
      for (let i = -32; i <= 32; i++) {
        plant(i * 1.05, y, 60.2 + row * 2.5);
        plant(i * 1.05, y, -60.2 - row * 2.5);
      }
    }
    for (let row = 0; row < 5; row++) {
      const y = 1.6 + row * 0.72;
      for (let i = -36; i <= 36; i++) {
        plant(41.2 + row * 2.3, y, i * 1.15);
        plant(-41.2 - row * 2.3, y, i * 1.15);
      }
    }
    mesh.count = n;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    this.scene.add(mesh);
  }

  private bootGoals() {
    const postMat = this.mat(0xf7f7f5, 0.28, 0, 0);
    postMat.metalness = 0.25;
    const netMap = this.track(netTexture());
    const netMat = this.track(
      new THREE.MeshBasicMaterial({
        map: netMap,
        color: 0xe7eef2,
        transparent: true,
        opacity: 0.55,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    for (const sign of [1, -1]) {
      const zLine = sign * PITCH.halfL;
      const zBack = zLine + sign * 2.2;
      for (const x of [-PITCH.goalHalf, PITCH.goalHalf]) {
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, PITCH.goalH, 10), postMat);
        post.position.set(x, PITCH.goalH / 2, zLine);
        post.castShadow = true;
        this.scene.add(post);
      }
      const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, PITCH.goalHalf * 2, 10), postMat);
      bar.rotation.z = Math.PI / 2;
      bar.position.set(0, PITCH.goalH, zLine);
      bar.castShadow = true;
      this.scene.add(bar);
      const back = new THREE.Mesh(new THREE.PlaneGeometry(7.15, 2.35), netMat);
      back.position.set(0, 1.18, zBack);
      const sideL = new THREE.Mesh(new THREE.PlaneGeometry(2.2, 2.35), netMat);
      sideL.position.set(-PITCH.goalHalf, 1.18, (zLine + zBack) / 2);
      sideL.rotation.y = Math.PI / 2;
      const sideR = sideL.clone();
      sideR.position.x = PITCH.goalHalf;
      const top = new THREE.Mesh(new THREE.PlaneGeometry(7.15, 2.2), netMat);
      top.rotation.x = Math.PI / 2;
      top.position.set(0, PITCH.goalH, (zLine + zBack) / 2);
      this.scene.add(back, sideL, sideR, top);
    }
  }

  private bootBall() {
    const tex = this.track(new THREE.CanvasTexture(drawBall()));
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = this.track(new THREE.MeshStandardMaterial({ map: tex, roughness: 0.38, metalness: 0.05 }));
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(0.22, 28, 18), mat);
    mesh.castShadow = true;
    this.scene.add(mesh);
    for (let i = 0; i < 8; i++) {
      const t = new THREE.Mesh(
        new THREE.SphereGeometry(0.12, 8, 6),
        this.track(new THREE.MeshBasicMaterial({ color: 0xf4efe4, transparent: true, opacity: 0, depthWrite: false })),
      );
      t.visible = false;
      this.trails.push(t);
      this.scene.add(t);
    }
    return mesh;
  }

  private blob(r: number, color: number, opacity: number) {
    const mesh = new THREE.Mesh(
      new THREE.CircleGeometry(r, 18),
      this.track(new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false })),
    );
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = 0.03;
    return mesh;
  }

  private figure(opts: { shirt: number; shorts: number; sock: number; skin: number; hair: number; scale?: number; number?: number; numColor?: string }) {
    const g = new THREE.Group();
    const shirt = this.mat(opts.shirt, 0.55);
    const shorts = this.mat(opts.shorts, 0.62);
    const sock = this.mat(opts.sock, 0.6);
    const skin = this.mat(opts.skin, 0.72);
    const hair = this.mat(opts.hair, 0.7);
    const boot = this.mat(0x1a120c, 0.45);
    const torso = new THREE.Group();
    const chest = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.5, 0.24), shirt);
    chest.position.y = 1.24;
    chest.castShadow = true;
    const shortMesh = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.26, 0.22), shorts);
    shortMesh.position.y = 0.96;
    shortMesh.castShadow = true;
    torso.add(chest, shortMesh);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.15, 16, 12), skin);
    head.position.y = 1.66;
    head.castShadow = true;
    const hairMesh = new THREE.Mesh(new THREE.SphereGeometry(0.155, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.55), hair);
    hairMesh.position.y = 1.7;
    torso.add(head, hairMesh);
    if (opts.number != null) {
      const num = new THREE.Mesh(
        new THREE.PlaneGeometry(0.3, 0.3),
        this.track(
          new THREE.MeshBasicMaterial({
            map: this.track(numberTexture(opts.number, opts.numColor ?? "#1a140c")),
            transparent: true,
            depthWrite: false,
          }),
        ),
      );
      num.position.set(0, 1.26, -0.14);
      num.rotation.y = Math.PI;
      torso.add(num);
    }
    const armL = limb(sock === shirt ? shirt : shirt, skin, true);
    const armR = limb(shirt, skin, true);
    armL.position.set(-0.3, 1.42, 0);
    armR.position.set(0.3, 1.42, 0);
    const legL = limb(sock, boot, false);
    const legR = limb(sock, boot, false);
    legL.position.set(-0.12, 0.9, 0);
    legR.position.set(0.12, 0.9, 0);
    g.add(torso, armL, armR, legL, legR);
    g.scale.setScalar(opts.scale ?? 1);
    this.scene.add(g);
    return Object.assign(g, { torso, armL, armR, legL, legR });

    function limb(main: THREE.Material, end: THREE.Material, arm: boolean) {
      const pivot = new THREE.Group();
      const len = arm ? 0.46 : 0.7;
      const upper = new THREE.Mesh(new THREE.BoxGeometry(arm ? 0.12 : 0.15, len * 0.55, arm ? 0.12 : 0.16), main);
      upper.position.y = -len * 0.28;
      const lower = new THREE.Mesh(new THREE.BoxGeometry(arm ? 0.1 : 0.13, len * 0.48, arm ? 0.1 : 0.14), arm ? end : main);
      lower.position.y = -len * 0.7;
      const tip = new THREE.Mesh(arm ? new THREE.SphereGeometry(0.06, 8, 8) : new THREE.BoxGeometry(0.14, 0.1, 0.22), end);
      tip.position.set(0, -len * 0.98, arm ? 0 : 0.04);
      pivot.add(upper, lower, tip);
      return pivot;
    }
  }

  private syncPlayers(sim: MatchSim) {
    for (const p of sim.players) {
      let rig = this.rigs.get(p.id);
      if (!rig) {
        const kit = p.team === 0 ? KITS.home : KITS.away;
        const shirt = p.line === "GK" ? kit.gk : kit.shirt;
        const numColor = p.line === "GK" ? "#f4efe4" : p.team === 0 ? "#1a140c" : "#17324a";
        const group = this.figure({
          shirt,
          shorts: kit.shorts,
          sock: p.line === "GK" ? kit.gk : kit.sock,
          skin: SKIN[p.skin % SKIN.length],
          hair: HAIR[p.hair % HAIR.length],
          number: p.number,
          numColor,
        });
        const ring = this.blob(0.55, p.team === 0 ? 0xf0b429 : 0x8fd4d6, 0.85);
        ring.scale.setScalar(1.15);
        const hint = this.blob(0.48, 0xf4efe4, 0.7);
        group.add(ring, hint);
        rig = { root: group, torso: group.torso, armL: group.armL, armR: group.armR, legL: group.legL, legR: group.legR, ring, hint };
        this.rigs.set(p.id, rig);
        if (p.number === 10) {
          const band = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.06, 0.14), this.mat(0xf4efe4, 0.4));
          band.position.set(0.32, 1.28, 0);
          group.add(band);
        }
      }
      this.pose(rig, p, sim);
    }
  }

  private pose(rig: Rig, p: Player, sim: MatchSim) {
    const sp = Math.hypot(p.vx, p.vz);
    const swing = Math.sin(p.anim) * Math.min(1, sp / 5) * 0.95;
    rig.root.position.set(p.x, 0, p.z);
    rig.root.rotation.y = p.yaw + Math.PI;
    rig.ring.visible = p.id === sim.controlledId && sim.phase !== "menu";
    rig.hint.visible = p.id === sim.passHintId;
    const idle = Math.sin(sim.t * 2.2 + p.id) * 0.035;
    if (p.kick > 0) {
      const k = Math.sin(Math.min(1, 1 - p.kick / 0.3) * Math.PI);
      rig.legR.rotation.x = -1.2 * k;
      rig.legL.rotation.x = 0.25;
      rig.armL.rotation.x = -0.5;
      rig.armR.rotation.x = 0.45;
      rig.torso.rotation.x = 0.18;
    } else if (p.lunge > 0) {
      rig.torso.rotation.x = 0.9;
      rig.legL.rotation.x = 0.55;
      rig.legR.rotation.x = -0.25;
      rig.armL.rotation.x = 0.7;
      rig.armR.rotation.x = 0.55;
    } else if (p.celebrate > 0 && sim.phase === "goal") {
      rig.armL.rotation.x = -2.55;
      rig.armR.rotation.x = -2.45;
      rig.torso.rotation.x = -0.18;
      rig.legL.rotation.x = 0.12;
      rig.legR.rotation.x = -0.08;
    } else if (p.sad > 0 && sim.phase === "goal") {
      rig.torso.rotation.x = 0.5;
      rig.armL.rotation.x = 0.35;
      rig.armR.rotation.x = 0.4;
      rig.legL.rotation.x = 0.1;
      rig.legR.rotation.x = -0.1;
    } else {
      rig.legL.rotation.x = swing;
      rig.legR.rotation.x = -swing;
      rig.armL.rotation.x = -swing * 0.62;
      rig.armR.rotation.x = swing * 0.62;
      rig.torso.rotation.x = sp > 0.5 ? Math.min(0.22, sp * 0.028) : idle;
    }
  }

  private syncBall(sim: MatchSim, dt: number) {
    const b = sim.ball;
    this.ball.position.set(b.x, b.y, b.z);
    this.ball.rotation.x += b.vz * dt * 1.5;
    this.ball.rotation.z -= b.vx * dt * 1.5;
    const lift = Math.min(1, Math.max(0, b.y - 0.22) / 6);
    this.ballShadow.position.set(b.x, 0.035, b.z);
    const s = 1 - lift * 0.55;
    this.ballShadow.scale.setScalar(s);
    const sp = Math.hypot(b.vx, b.vz, b.vy);
    if (sp > 11) {
      const m = this.trails[this.trailI];
      m.position.set(b.x, b.y, b.z);
      m.visible = true;
      (m.material as THREE.MeshBasicMaterial).opacity = 0.32;
      this.trailI = (this.trailI + 1) % this.trails.length;
    }
    for (const m of this.trails) {
      const mat = m.material as THREE.MeshBasicMaterial;
      mat.opacity *= Math.exp(-4.5 * dt);
      if (mat.opacity < 0.03) m.visible = false;
    }
  }

  private syncExtras(sim: MatchSim, dt: number) {
    const k = 1 - Math.exp(-2.2 * dt);
    const rx = sim.ball.x + 5.5;
    const rz = sim.ball.z - 2.5;
    this.referee.position.x += (rx - this.referee.position.x) * k;
    this.referee.position.z += (rz - this.referee.position.z) * k;
    this.referee.position.y = 0;
    this.referee.rotation.y = Math.atan2(-(sim.ball.x - this.referee.position.x), -(sim.ball.z - this.referee.position.z)) + Math.PI;
    const z1 = clampZ(sim.lineFor[1]);
    const z0 = clampZ(sim.lineFor[0]);
    this.linA.position.set(35.3, 0, z1);
    this.linB.position.set(-35.3, 0, z0);
    this.linA.rotation.y = Math.PI / 2;
    this.linB.rotation.y = -Math.PI / 2;
    this.offside.visible = sim.showLine && sim.phase === "play";
    this.offside.position.z = sim.lineShowZ;
  }

  private syncCamera(sim: MatchSim, dt: number) {
    const ease = 1 - Math.exp(-(sim.phase === "goal" ? 2.2 : 4.2) * dt);
    if (sim.phase === "menu") {
      this.orbit += dt * (this.reduce ? 0 : 0.09);
      this.desired.set(Math.sin(this.orbit) * 62, 24, Math.cos(this.orbit) * 46);
      this.look.set(0, 0.5, 0);
      this.camera.fov += (48 - this.camera.fov) * ease;
    } else if (sim.phase === "goal") {
      const sign = sim.goalSide || 1;
      this.desired.set(14, 6.2, sim.ball.z - sign * 11);
      this.look.set(sim.ball.x, 1.2, sim.ball.z);
      this.camera.fov += (42 - this.camera.fov) * ease;
    } else {
      const yaw = sim.camYaw;
      const fx = -Math.sin(yaw);
      const fz = -Math.cos(yaw);
      const me = sim.controlled();
      const ballD = Math.hypot(sim.ball.x - me.x, sim.ball.z - me.z);
      const pull = Math.min(16, Math.max(0, ballD - 4));
      const dist = (sim.phase === "halftime" || sim.phase === "fulltime" ? 16 : 11.4) + pull * 0.42;
      const height = 5.6 + pull * 0.16;
      this.desired.set(me.x - fx * dist, height, me.z - fz * dist);
      const bias = 0.34;
      this.look.set(
        (me.x + fx * 6.5) * (1 - bias) + sim.ball.x * bias,
        1.05 + sim.ball.y * 0.3,
        (me.z + fz * 6.5) * (1 - bias) + sim.ball.z * bias,
      );
      this.camera.fov += (54 - this.camera.fov) * ease;
    }
    this.camPos.lerp(this.desired, ease);
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.look);
    this.camera.updateProjectionMatrix();
  }
}

function clampZ(z: number) {
  return Math.max(-50, Math.min(50, z));
}

function boardMat(label: string, bg: string, fg: string) {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 128;
  const g = c.getContext("2d");
  if (!g) return new THREE.MeshBasicMaterial({ color: bg });
  g.fillStyle = bg;
  g.fillRect(0, 0, 512, 128);
  g.fillStyle = fg;
  g.font = "700 52px Oswald, Arial Narrow, sans-serif";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(label, 256, 66);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return new THREE.MeshBasicMaterial({ map: tex });
}

function numberTexture(num: number, color: string) {
  const c = document.createElement("canvas");
  c.width = 128;
  c.height = 128;
  const g = c.getContext("2d");
  if (!g) return new THREE.CanvasTexture(c);
  g.clearRect(0, 0, 128, 128);
  g.fillStyle = color;
  g.font = "700 92px Oswald, Arial Narrow, sans-serif";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(String(num), 64, 70);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function netTexture() {
  const c = document.createElement("canvas");
  c.width = 128;
  c.height = 128;
  const g = c.getContext("2d");
  if (!g) return new THREE.CanvasTexture(c);
  g.clearRect(0, 0, 128, 128);
  g.strokeStyle = "rgba(236,242,246,0.95)";
  g.lineWidth = 3;
  for (let i = 0; i <= 128; i += 16) {
    g.beginPath();
    g.moveTo(i, 0);
    g.lineTo(i, 128);
    g.stroke();
    g.beginPath();
    g.moveTo(0, i);
    g.lineTo(128, i);
    g.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 2);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function drawBall() {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 128;
  const g = c.getContext("2d");
  if (!g) return c;
  g.fillStyle = "#f6f3ec";
  g.fillRect(0, 0, 256, 128);
  g.fillStyle = "#161616";
  const spots: Array<[number, number, number]> = [
    [40, 36, 15],
    [92, 28, 13],
    [150, 40, 16],
    [210, 30, 12],
    [64, 78, 14],
    [120, 86, 15],
    [186, 74, 13],
    [232, 90, 11],
  ];
  for (const [x, y, r] of spots) {
    g.beginPath();
    g.moveTo(x, y - r);
    for (let i = 1; i <= 5; i++) {
      const a = -Math.PI / 2 + (i * 2 * Math.PI) / 5;
      g.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r * 0.85);
    }
    g.closePath();
    g.fill();
  }
  return c;
}

function drawPitch() {
  const W = 1024;
  const H = 1580;
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const g = c.getContext("2d");
  if (!g) return c;
  const stripes = 14;
  for (let i = 0; i < stripes; i++) {
    g.fillStyle = i % 2 === 0 ? "#1c7a3c" : "#176b34";
    g.fillRect(0, (i / stripes) * H, W, H / stripes + 1);
  }
  const img = g.getImageData(0, 0, W, H);
  const data = img.data;
  for (let i = 0; i < data.length; i += 16) {
    const n = (Math.random() - 0.5) * 16;
    data[i] = Math.max(0, Math.min(255, data[i] + n));
    data[i + 1] = Math.max(0, Math.min(255, data[i + 1] + n));
    data[i + 2] = Math.max(0, Math.min(255, data[i + 2] + n * 0.6));
  }
  g.putImageData(img, 0, 0);
  const X = (x: number) => ((x + 34) / 68) * W;
  const Y = (z: number) => ((z + 52.5) / 105) * H;
  g.strokeStyle = "rgba(244,244,238,0.92)";
  g.fillStyle = "rgba(244,244,238,0.95)";
  g.lineWidth = 4;
  g.lineJoin = "miter";
  g.strokeRect(X(-34), Y(-52.5), X(34) - X(-34), Y(52.5) - Y(-52.5));
  g.beginPath();
  g.moveTo(X(-34), Y(0));
  g.lineTo(X(34), Y(0));
  g.stroke();
  g.beginPath();
  g.arc(X(0), Y(0), (9.15 / 68) * W, 0, Math.PI * 2);
  g.stroke();
  g.beginPath();
  g.arc(X(0), Y(0), 4, 0, Math.PI * 2);
  g.fill();
  const box = (sign: number) => {
    const goal = sign * 52.5;
    const boxZ = goal - sign * 16.5;
    const sixZ = goal - sign * 5.5;
    const spot = goal - sign * 11;
    strokeBox(-20.16, 20.16, boxZ, goal);
    strokeBox(-9.16, 9.16, sixZ, goal);
    g.beginPath();
    g.arc(X(0), Y(spot), 3.5, 0, Math.PI * 2);
    g.fill();
    g.save();
    g.beginPath();
    if (sign > 0) g.rect(0, 0, W, Y(boxZ));
    else g.rect(0, Y(boxZ), W, H - Y(boxZ));
    g.clip();
    g.beginPath();
    g.arc(X(0), Y(spot), (9.15 / 68) * W, 0, Math.PI * 2);
    g.stroke();
    g.restore();
  };
  const strokeBox = (x0: number, x1: number, z0: number, z1: number) => {
    const xa = X(Math.min(x0, x1));
    const xb = X(Math.max(x0, x1));
    const ya = Y(Math.min(z0, z1));
    const yb = Y(Math.max(z0, z1));
    g.strokeRect(xa, ya, xb - xa, yb - ya);
  };
  box(1);
  box(-1);
  const cr = (1 / 68) * W;
  const corners: Array<[number, number, number, number]> = [
    [-34, -52.5, 0, Math.PI / 2],
    [34, -52.5, Math.PI / 2, Math.PI],
    [34, 52.5, Math.PI, Math.PI * 1.5],
    [-34, 52.5, Math.PI * 1.5, Math.PI * 2],
  ];
  for (const [x, z, a0, a1] of corners) {
    g.beginPath();
    g.arc(X(x), Y(z), cr, a0, a1);
    g.stroke();
  }
  return c;
}
