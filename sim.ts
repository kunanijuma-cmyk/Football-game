import { clamp, turnToward, yawFromDir } from "./math";
import { loadRecord, saveRecord } from "./save";
import { CLUBS, FORM, HOME, AWAY, PITCH } from "./teams";
import type { Ball, ClubRecord, Difficulty, FrameInput, MatchStats, PassKind, Phase, Player, SetKind, TeamId } from "./types";

const GRAV = 11;

const DIFF: Record<Difficulty, { speed: number; reaction: number; press: number; passErr: number; shotErr: number; iq: number }> = {
  amateur: { speed: 0.86, reaction: 0.48, press: 0.62, passErr: 4.2, shotErr: 1.45, iq: 0.42 },
  pro: { speed: 1, reaction: 0.24, press: 1, passErr: 1.7, shotErr: 0.7, iq: 0.74 },
  legend: { speed: 1.07, reaction: 0.11, press: 1.25, passErr: 0.75, shotErr: 0.3, iq: 0.96 },
};

function emptyStats(): MatchStats {
  return {
    poss: [0, 0],
    shots: [0, 0],
    onTarget: [0, 0],
    passes: [0, 0],
    fouls: [0, 0],
    saves: [0, 0],
    corners: [0, 0],
    offsides: [0, 0],
  };
}

export class MatchSim {
  players: Player[] = [];
  ball: Ball;
  phase: Phase = "menu";
  half: 1 | 2 = 1;
  elapsed = 0;
  halfLength = 180;
  difficulty: Difficulty = "pro";
  score: [number, number] = [0, 0];
  stats: MatchStats = emptyStats();
  message = "";
  sub = "";
  messageTtl = 0;
  log: string[] = [];
  controlledId = 9;
  camYaw = Math.PI;
  charge = 0;
  shake = 0;
  flash = 0;
  crowd = 0.2;
  mentality: -1 | 0 | 1 = 0;
  setKind: SetKind = null;
  passHintId: number | null = null;
  showLine = false;
  lineShowZ = 0;
  lineFor: [number, number] = [0, 0];
  sfx: string[] = [];
  record: ClubRecord;
  goalSide = 1;
  t = 0;

  private diff = DIFF.pro;
  private pinned = false;
  private pinX = 0;
  private pinZ = 0;
  private takerId = -1;
  private takingTeam: TeamId = 0;
  private kickoffLock = false;
  private takeLock = 0;
  private goalT = 0;
  private concedeTeam: TeamId = 1;
  private saved = false;
  private aborted = false;
  private autoCd = 0;
  private prevD = 99;
  private lastBounce = 0;
  private bufPass = 0;
  private bufThru = 0;
  private bufLob = 0;
  private bufShot = 0;
  private bufTackle = 0;
  private press1: [number, number] = [-1, -1];
  private press2: [number, number] = [-1, -1];
  private prevX = 0;
  private prevY = 0.22;
  private prevZ = 0;

  constructor() {
    this.record = loadRecord();
    this.ball = {
      x: 0, y: 0.22, z: 0, vx: 0, vy: 0, vz: 0,
      owner: null, lastTouch: 0, lastTeam: 0, intent: null,
      passFrom: -1, passTeam: -1, reclaimT: 0, releaseT: 0, touchTime: 0,
      lockedId: -1, lockUntil: 0,
    };
    let id = 0;
    for (const team of [0, 1] as const) {
      const roster = team === 0 ? HOME : AWAY;
      roster.forEach((entry, slot) => {
        this.players.push({
          ...entry,
          id: id++,
          team,
          slot,
          x: 0, z: 0, vx: 0, vz: 0,
          yaw: team === 0 ? Math.PI : 0,
          stamina: 100, anim: slot, kick: 0,
          lunge: 0, lungeX: 0, lungeZ: 0, lungeUsed: false,
          tackleCd: 0, think: Math.random() * 0.4,
          tx: 0, tz: 0, hold: false, holdX: 0, holdZ: 0,
          frozen: false, celebrate: 0, sad: 0,
        });
      });
    }
    this.presentLineup();
  }

  private live(): Phase {
    return this.phase;
  }

  start(opts: { difficulty: Difficulty; halfLength: number }) {
    this.difficulty = opts.difficulty;
    this.diff = DIFF[opts.difficulty];
    this.halfLength = opts.halfLength;
    this.half = 1;
    this.elapsed = 0;
    this.score = [0, 0];
    this.stats = emptyStats();
    this.saved = false;
    this.mentality = 0;
    this.t = 0;
    this.log = [];
    this.flash = 0;
    this.shake = 0;
    this.crowd = 0.4;
    this.charge = 0;
    this.clearBufs();
    for (const p of this.players) {
      p.stamina = 100;
      p.celebrate = 0;
      p.sad = 0;
      p.frozen = false;
      p.kick = 0;
      p.lunge = 0;
      p.hold = false;
      p.tackleCd = 0;
    }
    this.beginKickoff(0);
    this.say("Kickoff", "Pass to a teammate");
    this.sfx.push("whistle");
  }

  secondHalf() {
    if (this.phase !== "halftime") return;
    this.half = 2;
    this.elapsed = 0;
    for (const p of this.players) p.stamina = Math.min(100, p.stamina + 28);
    this.beginKickoff(1);
    this.say("Second half", "Ends have switched");
    this.sfx.push("whistle");
  }

  backToMenu() {
    this.presentLineup();
    this.score = [0, 0];
    this.stats = emptyStats();
    this.message = "";
    this.sub = "";
    this.log = [];
    this.charge = 0;
    this.flash = 0;
  }

  setMentality(m: -1 | 0 | 1) {
    if (this.phase === "menu" || this.phase === "fulltime" || this.phase === "halftime") return;
    if (this.mentality === m) return;
    this.mentality = m;
    this.say(m < 0 ? "Defensive block" : m > 0 ? "All-out attack" : "Balanced shape", "Team shape");
  }

  step(dt: number, input: FrameInput) {
    this.t += dt;
    this.messageTtl = Math.max(0, this.messageTtl - dt);
    this.flash = Math.max(0, this.flash - dt * 0.65);
    this.shake *= Math.exp(-2.6 * dt);
    this.crowd += (0.22 - this.crowd) * (1 - Math.exp(-0.45 * dt));
    this.takeLock = Math.max(0, this.takeLock - dt);
    this.autoCd = Math.max(0, this.autoCd - dt);

    if (this.phase === "menu" || this.phase === "halftime" || this.phase === "fulltime") return;

    if (this.phase === "goal") {
      this.goalT -= dt;
      if (this.goalT <= 0) this.beginKickoff(this.concedeTeam);
      return;
    }

    this.aborted = false;
    this.readInput(input, dt);
    if (this.aborted || this.live() === "goal") {
      this.finishFrame(input, dt);
      return;
    }

    this.updatePressers();
    for (const p of this.players) {
      if (this.aborted) break;
      this.updatePlayer(p, input, dt);
    }
    if (this.aborted || this.live() === "goal") {
      this.finishFrame(input, dt);
      return;
    }

    this.separate();
    this.clampPitch();
    if (this.phase === "setpiece") this.holdWall();
    this.updateBall(dt);
    if (this.live() === "goal") {
      this.finishFrame(input, dt);
      return;
    }

    if (this.phase === "play" || this.phase === "kickoff" || this.phase === "setpiece") {
      this.elapsed += dt;
      const ownerTeam = this.ball.owner != null ? this.players[this.ball.owner].team : this.ball.lastTeam;
      this.stats.poss[ownerTeam] += dt;
    }

    const timeUp = this.elapsed >= this.halfLength;
    const hard = this.elapsed >= this.halfLength + 8;
    if (timeUp && (hard || ((this.phase === "play" || this.phase === "kickoff") && !this.threatening()))) {
      if (this.half === 1) {
        this.phase = "halftime";
        this.pinned = false;
        this.say("Half time", `${this.score[0]} – ${this.score[1]}`);
        this.sfx.push("whistle");
      } else {
        this.finish();
      }
    }

    this.autoSwitch(input);
    this.finishFrame(input, dt);
  }

  private finishFrame(input: FrameInput, dt: number) {
    const me = this.controlled();
    this.camYaw = turnToward(this.camYaw, me.yaw, 12 * dt);
    this.passHintId = null;
    if (me.team === 0 && this.canStrike(me) && (this.phase === "play" || this.phase === "kickoff" || this.phase === "setpiece")) {
      const hint = this.selectReceiver(me, "short", this.aimOf(input));
      this.passHintId = hint?.id ?? null;
    }
    this.lineFor[0] = this.secondLastZ(0);
    this.lineFor[1] = this.secondLastZ(1);
    const dir = this.attackDir(0);
    const ourBall = this.ball.owner != null && this.players[this.ball.owner].team === 0;
    this.showLine = ourBall && this.ball.z * dir > 8 && this.phase === "play";
    this.lineShowZ = this.lineFor[1];
  }

  private readInput(input: FrameInput, dt: number) {
    const me = this.controlled();
    if (input.pass) this.bufPass = 0.16;
    else this.bufPass = Math.max(0, this.bufPass - dt);
    if (input.through) this.bufThru = 0.16;
    else this.bufThru = Math.max(0, this.bufThru - dt);
    if (input.lob) this.bufLob = 0.16;
    else this.bufLob = Math.max(0, this.bufLob - dt);
    if (input.shootRelease) this.bufShot = 0.18;
    else this.bufShot = Math.max(0, this.bufShot - dt);
    if (input.tackle) this.bufTackle = 0.14;
    else this.bufTackle = Math.max(0, this.bufTackle - dt);

    if (input.shoot && this.canStrike(me)) this.charge = Math.min(1, this.charge + dt / 0.48);

    if (input.switchPlayer && this.phase === "play") this.cycleSwitch();
    if (input.mentality != null) this.setMentality(input.mentality);

    let acted = false;
    if (this.bufPass > 0 && this.tryPass(me, "short", input)) acted = true;
    else if (this.bufThru > 0 && this.tryPass(me, "through", input)) acted = true;
    else if (this.bufLob > 0 && this.tryPass(me, "lob", input)) acted = true;
    else if (this.bufShot > 0 && this.canStrike(me)) {
      const power = Math.max(0.36, this.charge);
      this.charge = 0;
      this.tryShot(me, power, input);
      acted = true;
    }
    if (acted) this.clearBufs();
    else if (!input.shoot && this.bufShot <= 0) this.charge = 0;

    if (this.bufTackle > 0 && this.phase === "play" && this.ball.owner !== me.id && me.tackleCd <= 0 && !me.frozen) {
      this.startLunge(me);
      this.bufTackle = 0;
    }

    if (this.phase === "setpiece" && this.takingTeam === 1 && this.takeLock <= 0) {
      /* AI restart is handled on the taker */
    }
  }

  private updatePlayer(p: Player, input: FrameInput, dt: number) {
    const user = p.id === this.controlledId;
    if (p.frozen) {
      p.vx = 0;
      p.vz = 0;
    } else if (user) {
      this.moveUser(p, input, dt);
      if (this.setKind === "penalty" && p.line === "GK") {
        const dir = this.attackDir(p.team);
        p.z = -dir * PITCH.halfL + dir * 0.55;
        p.vz = 0;
        p.x = clamp(p.x, -3.4, 3.4);
      }
    } else if (this.pinned && p.id === this.takerId) {
      p.vx *= Math.exp(-12 * dt);
      p.vz *= Math.exp(-12 * dt);
      p.stamina = Math.min(100, p.stamina + 6 * dt);
      p.think -= dt;
      if (p.think <= 0 && this.takeLock <= 0) {
        p.think = 1.2;
        this.aiRestart(p);
      }
    } else if (p.hold) {
      this.moveToward(p, p.holdX, p.holdZ, dt, false);
    } else {
      this.brain(p, dt);
    }

    if (p.lunge > 0) {
      p.lunge -= dt;
      p.vx = p.lungeX * 10.5;
      p.vz = p.lungeZ * 10.5;
      if (!p.lungeUsed) this.resolveLunge(p);
      if (this.aborted) return;
    }

    p.x += p.vx * dt;
    p.z += p.vz * dt;
    p.anim += Math.hypot(p.vx, p.vz) * dt * 2.35;
    if (p.kick > 0) p.kick -= dt;
    if (p.tackleCd > 0) p.tackleCd -= dt;

    if (this.phase === "kickoff" && p.id !== this.takerId) {
      const dir = this.attackDir(p.team);
      if (p.z * dir > -0.9) {
        p.z = -dir * 0.9;
        if (p.vz * dir > 0) p.vz = 0;
      }
    }
  }

  private brain(p: Player, dt: number) {
    if (p.line === "GK") {
      this.moveGk(p, dt);
      return;
    }
    if (this.phase === "kickoff") {
      this.moveToward(p, p.tx, p.tz, dt, false);
      return;
    }
    const b = this.ball;
    const mine = b.owner === p.id;
    if (mine && this.phase === "play") {
      p.think -= dt;
      if (p.think <= 0) {
        p.think = (p.team === 1 ? this.diff.reaction : 0.22) + Math.random() * 0.18;
        this.aiOnBall(p);
        if (this.aborted || b.owner !== p.id) return;
      }
      const dir = this.attackDir(p.team);
      const tx = p.tx || p.x;
      const tz = p.tz || p.z + dir * 4;
      const open = this.nearestOppDist(p.x, p.z, p.team);
      this.moveToward(p, tx, tz, dt, open > 5);
      return;
    }

    if (this.phase === "play") {
      const role = p.id === this.press1[p.team] ? 1 : p.id === this.press2[p.team] ? 2 : 0;
      const chaseSecond = p.team === 1 ? this.diff.press > 0.85 : this.mentality >= 0;
      if (role === 1 || (role === 2 && chaseSecond)) {
        const dir = this.attackDir(p.team);
        const tx = role === 1 ? b.x : b.x + 2.4;
        const tz = role === 1 ? b.z : b.z - dir * 2.2;
        this.moveToward(p, tx, tz, dt, true);
        const d = Math.hypot(p.x - b.x, p.z - b.z);
        const owner = b.owner != null ? this.players[b.owner] : null;
        if (role === 1 && d < 1.6 && p.tackleCd <= 0 && owner && owner.team !== p.team) {
          const eager = p.team === 1 ? this.diff.press : 0.85;
          if (Math.random() < eager) this.startLunge(p);
        }
        return;
      }
    }

    const a = this.anchor(p);
    this.moveToward(p, a.x, a.z, dt, Math.hypot(a.x - p.x, a.z - p.z) > 12);
  }

  private aiOnBall(p: Player) {
    const dir = this.attackDir(p.team);
    const goalZ = dir * PITCH.halfL;
    const distGoal = Math.abs(goalZ - p.z);
    const open = this.nearestOppDist(p.x, p.z, p.team);
    const iq = p.team === 1 ? this.diff.iq : 0.8;
    const centered = Math.abs(p.x) < 16;
    if (distGoal < 23 && centered && (open > 2.3 || distGoal < 12) && Math.random() < (0.28 + p.shot * 0.55) * iq) {
      this.fireShot(p, 0.58 + Math.random() * 0.38, null);
      return;
    }
    if (open < 4.2 || distGoal > 28 || Math.random() < 0.45) {
      const kind: PassKind = open < 3.4 && Math.random() < 0.38 * iq ? "through" : open < 2.4 ? "lob" : "short";
      if (this.tryPass(p, kind, null)) return;
    }
    const opp = this.nearestOpp(p);
    let tx = clamp(p.x * 0.35, -10, 10);
    if (opp) tx += Math.sign(p.x - opp.x || 1) * 5;
    p.tx = tx;
    p.tz = p.z + dir * 9;
  }

  private aiRestart(p: Player) {
    if (!this.canStrike(p)) return;
    if (this.kickoffLock) {
      this.tryPass(p, "short", null);
      return;
    }
    const distGoal = Math.abs(this.attackDir(p.team) * PITCH.halfL - this.ball.z);
    if (this.setKind === "penalty" || (this.setKind === "freekick" && distGoal < 26)) {
      this.fireShot(p, 0.72 + Math.random() * 0.28, null);
      return;
    }
    if (this.setKind === "corner" || this.setKind === "goalkick" || this.setKind === "throw") {
      this.tryPass(p, "lob", null);
      return;
    }
    this.tryPass(p, "short", null);
  }

  private moveGk(p: Player, dt: number) {
    const dir = this.attackDir(p.team);
    const own = -dir * PITCH.halfL;
    const b = this.ball;
    let tx = clamp(b.x * 0.58, -3.3, 3.3);
    let tz = own + dir * 1.7;
    if ((own - b.z) * b.vz > 0 && Math.abs(b.vz) > 3.5) {
      const tCross = Math.abs((own - b.z) / b.vz);
      tx = clamp(b.x + b.vx * Math.min(tCross, 1.1), -3.5, 3.5);
    }
    const alongBall = (b.z - own) * dir;
    const sp = Math.hypot(b.vx, b.vz);
    const rush = alongBall > 0 && alongBall < 14 && Math.abs(b.x) < 18 && sp < 8 && (b.owner == null || this.players[b.owner].team !== p.team);
    if (rush) {
      tx = b.x;
      tz = b.z;
    }
    this.moveToward(p, tx, tz, dt, rush);
    const along = (p.z - own) * dir;
    if (along < 0.35) p.z = own + dir * 0.35;
    if (!rush && along > 14) p.z = own + dir * 14;
  }

  private moveUser(p: Player, input: FrameInput, dt: number) {
    const mag = Math.hypot(input.moveX, input.moveY);
    if (mag > 0.08) {
      const fx = -Math.sin(this.camYaw);
      const fz = -Math.cos(this.camYaw);
      const rx = Math.cos(this.camYaw);
      const rz = -Math.sin(this.camYaw);
      let dx = rx * input.moveX + fx * input.moveY;
      let dz = rz * input.moveX + fz * input.moveY;
      const len = Math.hypot(dx, dz) || 1;
      dx /= len;
      dz /= len;
      p.yaw = turnToward(p.yaw, yawFromDir(dx, dz), this.turnRate(p) * dt);
      const top = this.topSpeed(p, input.sprint && mag > 0.45 && p.stamina > 6);
      const k = 1 - Math.exp(-14 * dt);
      p.vx += (dx * top - p.vx) * k;
      p.vz += (dz * top - p.vz) * k;
      if (input.sprint && mag > 0.45 && p.stamina > 0) p.stamina = Math.max(0, p.stamina - 15 * dt);
      else p.stamina = Math.min(100, p.stamina + 6 * dt);
    } else {
      const k = Math.exp(-11 * dt);
      p.vx *= k;
      p.vz *= k;
      p.stamina = Math.min(100, p.stamina + 8 * dt);
    }
  }

  private moveToward(p: Player, tx: number, tz: number, dt: number, sprint: boolean) {
    const dx = tx - p.x;
    const dz = tz - p.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 0.4) {
      p.vx *= Math.exp(-10 * dt);
      p.vz *= Math.exp(-10 * dt);
      p.stamina = Math.min(100, p.stamina + 7 * dt);
      return;
    }
    const ux = dx / dist;
    const uz = dz / dist;
    p.yaw = turnToward(p.yaw, yawFromDir(ux, uz), this.turnRate(p) * dt);
    const top = this.topSpeed(p, sprint && p.stamina > 8);
    const k = 1 - Math.exp(-10 * dt);
    p.vx += (ux * top - p.vx) * k;
    p.vz += (uz * top - p.vz) * k;
    if (sprint && dist > 3 && p.stamina > 0) p.stamina = Math.max(0, p.stamina - 11 * dt);
    else p.stamina = Math.min(100, p.stamina + 6 * dt);
  }

  private topSpeed(p: Player, sprint: boolean) {
    let s = 5.15 + p.pace * 3.35;
    if (sprint) s *= 1.15;
    if (this.ball.owner === p.id) s *= 0.86;
    if (p.stamina < 20) s *= 0.78;
    if (p.team === 1) s *= this.diff.speed;
    if (p.line === "GK") s *= 0.9;
    return s;
  }

  private turnRate(p: Player) {
    const sp = Math.hypot(p.vx, p.vz);
    const base = this.ball.owner === p.id ? 6.4 : 8.4;
    return sp > 6.5 ? base * 0.7 : base;
  }

  private tryPass(p: Player, kind: PassKind, input: FrameInput | null) {
    if (!this.canStrike(p)) return false;
    const aim = this.aimOf(input);
    const recv = this.selectReceiver(p, kind, aim);
    if (recv && this.phase === "play" && this.isOffside(p, this.players[recv.id])) {
      this.callOffside(this.players[recv.id]);
      return true;
    }
    const dir = this.attackDir(p.team);
    let tx = recv ? recv.x : this.ball.x + (aim ? aim.x : 0) * 16;
    let tz = recv ? recv.z : this.ball.z + (aim ? aim.z : dir) * 18;
    if (!recv && !aim) tz = this.ball.z + dir * 18;
    const scale = p.team === 1 ? this.diff.passErr : 1.15;
    const jitter = (1.04 - p.pass) * scale * (kind === "lob" ? 1.25 : 1) * (1 + (100 - p.stamina) / 180);
    tx += (Math.random() * 2 - 1) * jitter;
    tz += (Math.random() * 2 - 1) * jitter;
    this.launch(p, tx, tz, kind);
    return true;
  }

  private tryShot(p: Player, power: number, input: FrameInput | null) {
    if (!this.canStrike(p)) return false;
    if (this.kickoffLock || this.setKind === "throw" || this.setKind === "goalkick" || this.setKind === "corner") {
      return this.tryPass(p, "lob", input);
    }
    this.fireShot(p, power, input);
    return true;
  }

  private fireShot(p: Player, power: number, input: FrameInput | null) {
    const b = this.ball;
    const dir = this.attackDir(p.team);
    const goalZ = dir * PITCH.halfL;
    let aimX: number;
    if (input && p.team === 0) aimX = Math.cos(this.camYaw) * clamp(input.moveX, -1, 1) * 3.15;
    else aimX = (Math.random() * 2 - 1) * (0.55 + (1 - p.shot) * 1.4);
    const errScale = p.team === 1 ? this.diff.shotErr : 0.4;
    const err = (1.05 - p.shot) * errScale + this.pressure(p) * 0.85 + (1 - p.stamina / 100) * 0.3;
    aimX += (Math.random() * 2 - 1) * err * 1.55;
    let aimY = 0.42 + power * 1.5 + (Math.random() * 2 - 1) * err * 0.42;
    aimY = clamp(aimY, 0.18, 2.9);
    const dx = aimX - b.x;
    const dz = goalZ - b.z;
    const dist = Math.max(1, Math.hypot(dx, dz));
    const speed = 15.5 + power * 17 + p.shot * 3.5;
    const flight = dist / speed;
    this.release(p, dx / flight, (aimY - b.y) / flight + 0.5 * GRAV * flight, dz / flight, "shot");
    this.stats.shots[p.team]++;
    if (Math.abs(aimX) < PITCH.goalHalf && aimY < PITCH.goalH && aimY > 0.12) this.stats.onTarget[p.team]++;
    this.shake = Math.max(this.shake, 0.05 + power * 0.07);
    p.kick = 0.3;
  }

  private launch(p: Player, tx: number, tz: number, kind: PassKind) {
    const b = this.ball;
    const dx = tx - b.x;
    const dz = tz - b.z;
    const dist = Math.max(1, Math.hypot(dx, dz));
    let flight: number;
    let vy: number;
    if (kind === "lob") {
      flight = clamp(dist / 12.2, 0.72, 2.1);
      vy = (0.3 - b.y) / flight + 0.5 * GRAV * flight;
    } else if (kind === "through") {
      flight = clamp(dist / 20.5, 0.3, 1.3);
      vy = 0.42;
    } else {
      flight = clamp(dist / 16.2, 0.26, 1.15);
      vy = 0.62;
    }
    this.release(p, dx / flight, vy, dz / flight, "pass");
    p.kick = 0.26;
  }

  private release(p: Player, vx: number, vy: number, vz: number, intent: "pass" | "shot") {
    const b = this.ball;
    b.vx = vx;
    b.vy = vy;
    b.vz = vz;
    b.owner = null;
    b.lastTouch = p.id;
    b.lastTeam = p.team;
    b.intent = intent;
    b.passFrom = p.id;
    b.passTeam = p.team;
    b.reclaimT = this.t + 0.4;
    b.releaseT = this.t + 0.1;
    b.touchTime = this.t;
    b.lockedId = -1;
    b.lockUntil = 0;
    this.pinned = false;
    this.kickoffLock = false;
    this.setKind = null;
    this.takerId = -1;
    this.clearHolds();
    for (const pl of this.players) pl.frozen = false;
    if (this.phase !== "goal") this.phase = "play";
    this.sfx.push(intent === "shot" ? "kick" : "kick");
    const sp = Math.hypot(vx, vz);
    if (sp > 42) {
      const s = 42 / sp;
      b.vx *= s;
      b.vz *= s;
    }
  }

  private updateBall(dt: number) {
    const b = this.ball;
    if (this.pinned) {
      b.x = this.pinX;
      b.z = this.pinZ;
      b.y = 0.22;
      b.vx = b.vy = b.vz = 0;
      if (this.takerId >= 0) b.owner = this.takerId;
      return;
    }
    if (b.owner != null) {
      const p = this.players[b.owner];
      const fx = -Math.sin(p.yaw);
      const fz = -Math.cos(p.yaw);
      const tx = p.x + fx * 0.62;
      const tz = p.z + fz * 0.62;
      const k = 1 - Math.exp(-16 * dt);
      b.x += (tx - b.x) * k;
      b.z += (tz - b.z) * k;
      const sp = Math.hypot(p.vx, p.vz);
      b.y = 0.23 + Math.abs(Math.sin(p.anim * 2)) * 0.045 * Math.min(1, sp / 5);
      b.vx = p.vx;
      b.vz = p.vz;
      b.vy = 0;
      return;
    }

    this.prevX = b.x;
    this.prevY = b.y;
    this.prevZ = b.z;
    b.vy -= GRAV * dt;
    b.x += b.vx * dt;
    b.y += b.vy * dt;
    b.z += b.vz * dt;
    this.collidePosts();
    if (this.phase !== "play" && this.phase !== "kickoff") return;

    if (this.crossedBoundary()) return;

    if (b.y <= 0.22) {
      b.y = 0.22;
      if (b.vy < -0.55) {
        b.vy = -b.vy * 0.5;
        if (this.t - this.lastBounce > 0.16) {
          this.sfx.push("bounce");
          this.lastBounce = this.t;
        }
      } else b.vy = 0;
      const fr = Math.exp(-3.1 * dt);
      b.vx *= fr;
      b.vz *= fr;
      if (Math.hypot(b.vx, b.vz) < 0.18) {
        b.vx = 0;
        b.vz = 0;
      }
    }
    this.pickup();
    if (this.live() === "setpiece") this.holdWall();
  }

  private crossedBoundary() {
    const b = this.ball;
    let bestT = 2;
    let kind: "goal" | "side" | null = null;
    let sign = 1;
    for (const s of [1, -1]) {
      const wasIn = this.prevZ * s < PITCH.halfL - 0.01;
      const nowOut = b.z * s >= PITCH.halfL;
      if (!wasIn || !nowOut) continue;
      const dz = b.z - this.prevZ;
      const t = dz !== 0 ? (s * PITCH.halfL - this.prevZ) / dz : 0;
      if (t >= 0 && t <= 1 && t < bestT) {
        bestT = t;
        kind = "goal";
        sign = s;
      }
    }
    if (Math.abs(this.prevX) <= PITCH.halfW && Math.abs(b.x) > PITCH.halfW) {
      const line = Math.sign(b.x) * PITCH.halfW;
      const dx = b.x - this.prevX;
      const t = dx !== 0 ? (line - this.prevX) / dx : 0;
      if (t >= 0 && t <= 1 && t < bestT) {
        bestT = t;
        kind = "side";
        sign = Math.sign(b.x) || 1;
      }
    }
    if (kind === "goal") {
      const cx = this.prevX + (b.x - this.prevX) * bestT;
      const cy = this.prevY + (b.y - this.prevY) * bestT;
      if (Math.abs(cx) < PITCH.goalHalf - 0.05 && cy > 0.05 && cy < PITCH.goalH - 0.02) this.scoreGoal(sign, cx, cy);
      else this.goalOrCorner(sign);
      return true;
    }
    if (kind === "side") {
      const z = clamp(this.prevZ + (b.z - this.prevZ) * bestT, -50, 50);
      const team: TeamId = this.ball.lastTeam === 0 ? 1 : 0;
      this.placeRestart(team, "throw", sign * (PITCH.halfW - 0.15), z, this.nearestTaker(team, sign * PITCH.halfW, z));
      const taker = this.players[this.takerId];
      taker.x = sign * (PITCH.halfW + 0.45);
      taker.z = z;
      taker.yaw = yawFromDir(-sign, 0);
      this.say("Throw-in", CLUBS[team].name);
      return true;
    }
    return false;
  }

  private scoreGoal(sign: number, cx: number, cy: number) {
    const scoring: TeamId = this.attackDir(0) === sign ? 0 : 1;
    const scorer = this.players[this.ball.lastTouch] ?? this.players.find((p) => p.team === scoring)!;
    const own = scorer.team !== scoring;
    this.score[scoring] += 1;
    this.phase = "goal";
    this.goalT = 3.15;
    this.concedeTeam = scoring === 0 ? 1 : 0;
    this.goalSide = sign;
    this.pinned = false;
    const b = this.ball;
    b.owner = null;
    b.x = cx;
    b.y = clamp(cy, 0.22, 2.2);
    b.z = sign * (PITCH.halfL + 0.85);
    b.vx = b.vy = b.vz = 0;
    for (const p of this.players) {
      p.celebrate = p.team === scoring ? 1 : 0;
      p.sad = p.team !== scoring && p.line === "GK" ? 1 : 0;
      p.vx = 0;
      p.vz = 0;
    }
    this.flash = 1;
    this.shake = 0.28;
    this.crowd = 1;
    this.sfx.push("goal");
    this.sfx.push("net");
    this.say("GOAL", own ? `Own goal · ${scorer.name}` : scorer.name);
  }

  private goalOrCorner(sign: number) {
    const attacking: TeamId = this.attackDir(0) === sign ? 0 : 1;
    const defending: TeamId = attacking === 0 ? 1 : 0;
    if (this.ball.lastTeam === attacking) {
      const dir = this.attackDir(defending);
      const z = -dir * PITCH.halfL + dir * 5.4;
      const gk = this.players.find((p) => p.team === defending && p.line === "GK")!;
      this.placeRestart(defending, "goalkick", 0, z, gk);
      this.say("Goal kick", CLUBS[defending].name);
    } else {
      const side = Math.sign(this.ball.x) || 1;
      const dir = this.attackDir(attacking);
      const z = dir * PITCH.halfL - dir * 0.35;
      const x = side * (PITCH.halfW - 0.35);
      const slot = side > 0 ? 10 : 8;
      const taker = this.players.find((p) => p.team === attacking && p.slot === slot) ?? this.nearestTaker(attacking, x, z);
      this.placeRestart(attacking, "corner", x, z, taker);
      taker.x = side * (PITCH.halfW + 0.2);
      taker.z = z - dir * 0.4;
      taker.yaw = yawFromDir(-side * 0.6, -dir);
      this.stats.corners[attacking]++;
      this.say("Corner", CLUBS[attacking].name);
    }
  }

  private pickup() {
    const b = this.ball;
    if (b.owner != null || this.pinned) return;
    const sp = Math.hypot(b.vx, b.vz);
    let best: Player | null = null;
    let bestD = 99;
    for (const p of this.players) {
      if (p.frozen) continue;
      if (this.t < b.releaseT && Math.hypot(p.x - b.x, p.z - b.z) > 0.62) continue;
      if (p.id === b.lockedId && this.t < b.lockUntil) continue;
      if (p.id === b.lastTouch && this.t < b.reclaimT) continue;
      const d = Math.hypot(p.x - b.x, p.z - b.z);
      const gk = p.line === "GK";
      if (b.y > (gk ? 2.65 : 0.95)) continue;
      const reach = gk ? 1.8 : 1.05;
      if (d > reach) continue;
      if (!gk && sp > 10 && d > 0.6) continue;
      if (gk && b.intent === "shot" && sp > 9 && d < 2.1) {
        const chance = 0.12 + p.defend * 0.58 + (d < 1.05 ? 0.18 : 0) - sp * 0.013 - (p.team === 1 ? (1 - this.diff.iq) * 0.2 : 0);
        if (Math.random() < chance) {
          this.stats.saves[p.team]++;
          this.sfx.push("save");
          this.shake = Math.max(this.shake, 0.08);
          this.say("Saved", p.name);
          if (sp < 18 && Math.random() < 0.42 + p.defend * 0.4) {
            this.claim(p, false);
            return;
          }
          b.vx = (Math.random() * 2 - 1) * 7;
          b.vz = -Math.sign(b.vz || 1) * (3.5 + Math.random() * 4);
          b.vy = 2.2 + Math.random() * 2.4;
          b.intent = "loose";
          b.lastTouch = p.id;
          b.lastTeam = p.team;
          b.reclaimT = this.t + 0.28;
          b.touchTime = this.t;
          return;
        }
      }
      if (sp > (gk ? 24 : 11)) continue;
      if (d < bestD) {
        bestD = d;
        best = p;
      }
    }
    if (best) this.claim(best, true);
  }

  private claim(p: Player, countPass: boolean) {
    const b = this.ball;
    const fromPass = countPass && b.intent === "pass" && b.passTeam === p.team && b.passFrom !== p.id;
    if (fromPass) this.stats.passes[p.team]++;
    b.owner = p.id;
    b.vx = 0;
    b.vy = 0;
    b.vz = 0;
    b.lastTouch = p.id;
    b.lastTeam = p.team;
    b.touchTime = this.t;
    b.intent = null;
    b.lockedId = -1;
    if (p.team === 0 && (fromPass || this.autoCd <= 0 || p.id === this.controlledId)) {
      this.controlledId = p.id;
      if (fromPass) this.camYaw = p.yaw;
    }
  }

  private collidePosts() {
    const b = this.ball;
    for (const sign of [1, -1]) {
      const gz = sign * PITCH.halfL;
      if (Math.abs(b.z - gz) > 1.4 && Math.abs(this.prevZ - gz) > 1.4) continue;
      for (const px of [-PITCH.goalHalf, PITCH.goalHalf]) this.hitPost(px, gz);
      if (Math.abs(b.x) <= PITCH.goalHalf + 0.15 && Math.abs(b.z - gz) < 0.42 && Math.abs(b.y - PITCH.goalH) < 0.26) {
        b.vy = Math.abs(b.vy) * 0.4 + 1.4;
        b.y = PITCH.goalH + 0.28;
        this.sfx.push("post");
        this.shake = Math.max(this.shake, 0.12);
      }
    }
  }

  private hitPost(px: number, pz: number) {
    const b = this.ball;
    if (b.y > PITCH.goalH) return;
    const dx = b.x - px;
    const dz = b.z - pz;
    const d = Math.hypot(dx, dz);
    const min = 0.22 + PITCH.postR;
    if (d >= min || d < 0.0001) return;
    const nx = dx / d;
    const nz = dz / d;
    b.x = px + nx * min;
    b.z = pz + nz * min;
    const vn = b.vx * nx + b.vz * nz;
    if (vn < 0) {
      b.vx -= 1.65 * vn * nx;
      b.vz -= 1.65 * vn * nz;
      this.sfx.push("post");
      this.shake = Math.max(this.shake, 0.1);
    }
  }

  private startLunge(p: Player) {
    if (p.tackleCd > 0 || p.lunge > 0 || p.frozen) return;
    const dx = this.ball.x - p.x;
    const dz = this.ball.z - p.z;
    const d = Math.hypot(dx, dz) || 1;
    p.lungeX = dx / d;
    p.lungeZ = dz / d;
    p.lunge = 0.26;
    p.lungeUsed = false;
    p.tackleCd = 0.9;
    p.yaw = yawFromDir(p.lungeX, p.lungeZ);
  }

  private resolveLunge(p: Player) {
    if (this.phase !== "play") return;
    const b = this.ball;
    const ballD = Math.hypot(p.x - b.x, p.z - b.z);
    let opp: Player | null = null;
    let od = 1.25;
    for (const o of this.players) {
      if (o.team === p.team) continue;
      const d = Math.hypot(p.x - o.x, p.z - o.z);
      if (d < od) {
        od = d;
        opp = o;
      }
    }
    let behind = false;
    if (opp) {
      const fx = -Math.sin(opp.yaw);
      const fz = -Math.cos(opp.yaw);
      const bx = p.x - opp.x;
      const bz = p.z - opp.z;
      const bl = Math.hypot(bx, bz) || 1;
      behind = (bx / bl) * fx + (bz / bl) * fz < -0.32;
    }
    if (ballD < 1.1 && (!behind || ballD < 0.72)) {
      p.lungeUsed = true;
      b.owner = null;
      b.y = Math.max(b.y, 0.32);
      b.vx = p.lungeX * 6.5;
      b.vz = p.lungeZ * 6.5;
      b.vy = 1.15;
      b.lastTouch = p.id;
      b.lastTeam = p.team;
      b.intent = "loose";
      b.passFrom = p.id;
      b.reclaimT = this.t + 0.08;
      b.releaseT = this.t + 0.05;
      b.touchTime = this.t;
      b.lockedId = opp ? opp.id : -1;
      b.lockUntil = this.t + 0.48;
      this.pinned = false;
      return;
    }
    if (opp && od < 1.15 && behind && ballD > 0.85) {
      p.lungeUsed = true;
      this.callFoul(p, opp);
    }
  }

  private callFoul(tackler: Player, victim: Player) {
    this.stats.fouls[tackler.team]++;
    this.sfx.push("whistle");
    const dir = this.attackDir(tackler.team);
    const own = -dir * PITCH.halfL;
    const along = (victim.z - own) * dir;
    const inBox = along > 0 && along < 16.5 && Math.abs(victim.x) < 20.16;
    if (inBox) {
      this.placePenalty(victim.team);
      this.say("Penalty", `${tackler.name} fouls`);
    } else {
      this.placeRestart(victim.team, "freekick", victim.x, victim.z, this.bestOutfield(victim.team, Math.abs(this.attackDir(victim.team) * PITCH.halfL - victim.z) < 30 ? "shot" : "pass"));
      this.wall(tackler.team, this.pinX, this.pinZ);
      this.say("Free kick", `${tackler.name} fouls`);
    }
    this.aborted = true;
  }

  private callOffside(recv: Player) {
    const def: TeamId = recv.team === 0 ? 1 : 0;
    this.stats.offsides[recv.team]++;
    this.sfx.push("whistle");
    this.placeRestart(def, "freekick", recv.x, recv.z, this.bestOutfield(def, "pass"));
    this.say("Offside", recv.name);
    this.aborted = true;
  }

  private isOffside(passer: Player, recv: Player) {
    const dir = this.attackDir(passer.team);
    if (recv.z * dir <= 1) return false;
    const line = this.secondLastZ(passer.team === 0 ? 1 : 0);
    const aheadLine = (recv.z - line) * dir > 0.25;
    const aheadBall = (recv.z - this.ball.z) * dir > 0.35;
    return aheadLine && aheadBall;
  }

  private placePenalty(team: TeamId) {
    const dir = this.attackDir(team);
    const goalZ = dir * PITCH.halfL;
    const spotZ = goalZ - dir * 11;
    const taker = this.bestOutfield(team, "shot");
    this.placeRestart(team, "penalty", 0, spotZ, taker);
    taker.x = 0;
    taker.z = spotZ - dir * 2.5;
    taker.yaw = dir > 0 ? Math.PI : 0;
    const def: TeamId = team === 0 ? 1 : 0;
    const gk = this.players.find((p) => p.team === def && p.line === "GK")!;
    gk.frozen = false;
    gk.x = 0;
    gk.z = goalZ - dir * 0.55;
    gk.vx = gk.vz = 0;
    gk.yaw = dir > 0 ? 0 : Math.PI;
    let i = 0;
    for (const p of this.players) {
      if (p.id === taker.id || p.id === gk.id) continue;
      p.frozen = true;
      p.vx = p.vz = 0;
      p.x = -16 + (i % 8) * 4.4;
      p.z = spotZ - dir * (9 + Math.floor(i / 8) * 1.6);
      i++;
    }
    if (team === 0) this.controlledId = taker.id;
    else this.controlledId = this.players.find((p) => p.team === 0 && p.line === "GK")!.id;
    this.camYaw = this.controlled().yaw;
    this.takeLock = 0.55;
  }

  private placeRestart(team: TeamId, kind: Exclude<SetKind, null>, x: number, z: number, taker: Player) {
    this.phase = "setpiece";
    this.setKind = kind;
    this.kickoffLock = false;
    this.takingTeam = team;
    this.pinned = true;
    this.pinX = clamp(x, -33, 33);
    this.pinZ = clamp(z, -51, 51);
    this.takerId = taker.id;
    this.takeLock = kind === "penalty" ? 0.6 : 0.4;
    const b = this.ball;
    b.x = this.pinX;
    b.z = this.pinZ;
    b.y = 0.22;
    b.vx = b.vy = b.vz = 0;
    b.owner = taker.id;
    b.lastTouch = taker.id;
    b.lastTeam = team;
    b.intent = null;
    b.lockedId = -1;
    this.clearHolds();
    for (const p of this.players) {
      p.frozen = false;
      p.lunge = 0;
    }
    const dir = this.attackDir(team);
    if (kind !== "throw" && kind !== "corner") {
      taker.x = this.pinX;
      taker.z = this.pinZ - dir * 0.95;
      taker.yaw = dir > 0 ? Math.PI : 0;
    }
    taker.vx = taker.vz = 0;
    taker.think = (team === 1 ? this.diff.reaction : 0.2) + 0.45;
    if (team === 0 && kind !== "penalty") this.controlledId = taker.id;
    if (team === 0) this.camYaw = this.controlled().yaw;
    this.pushCircle(team === 0 ? 1 : 0, this.pinX, this.pinZ, kind === "throw" ? 3.2 : 7.4);
  }

  private wall(defending: TeamId, bx: number, bz: number) {
    const attack: TeamId = defending === 0 ? 1 : 0;
    const dir = this.attackDir(attack);
    const goalZ = dir * PITCH.halfL;
    const dx = -bx;
    const dz = goalZ - bz;
    const dist = Math.hypot(dx, dz);
    if (dist > 34 || dist < 8) return;
    const ux = dx / dist;
    const uz = dz / dist;
    const px = -uz;
    const pz = ux;
    const defs = this.players.filter((p) => p.team === defending && p.line === "DEF").slice(0, 3);
    defs.forEach((p, i) => {
      const o = (i - 1) * 0.72;
      p.hold = true;
      p.frozen = false;
      p.holdX = bx + ux * 8.1 + px * o;
      p.holdZ = bz + uz * 8.1 + pz * o;
      p.x = p.holdX;
      p.z = p.holdZ;
      p.vx = p.vz = 0;
    });
  }

  private pushCircle(team: TeamId, x: number, z: number, radius: number) {
    for (const p of this.players) {
      if (p.team !== team || p.frozen) continue;
      const dx = p.x - x;
      const dz = p.z - z;
      const d = Math.hypot(dx, dz) || 0.01;
      if (d < radius) {
        p.hold = true;
        p.holdX = x + (dx / d) * (radius + 0.3);
        p.holdZ = z + (dz / d) * (radius + 0.3);
        p.x = p.holdX;
        p.z = p.holdZ;
      }
    }
  }

  private holdWall() {
    const radius = this.setKind === "throw" ? 2.6 : 6.8;
    const opp: TeamId = this.takingTeam === 0 ? 1 : 0;
    for (const p of this.players) {
      if (p.team !== opp || p.frozen || p.line === "GK") continue;
      const d = Math.hypot(p.x - this.ball.x, p.z - this.ball.z);
      if (d < radius) {
        const dx = p.x - this.ball.x || 1;
        const dz = p.z - this.ball.z;
        const len = Math.hypot(dx, dz) || 1;
        p.x = this.ball.x + (dx / len) * radius;
        p.z = this.ball.z + (dz / len) * radius;
      }
    }
  }

  private beginKickoff(team: TeamId) {
    this.phase = "kickoff";
    this.kickoffLock = true;
    this.setKind = null;
    this.takingTeam = team;
    this.pinned = true;
    this.pinX = 0;
    this.pinZ = 0;
    this.clearHolds();
    this.charge = 0;
    for (const p of this.players) {
      p.frozen = false;
      p.celebrate = 0;
      p.sad = 0;
      p.vx = 0;
      p.vz = 0;
      p.lunge = 0;
      p.hold = false;
      const slot = FORM[p.slot];
      const dir = this.attackDir(p.team);
      const depth = 0.07 + Math.min(slot.d, 0.8) * 0.38;
      p.x = slot.x;
      p.z = -dir * PITCH.halfL + dir * depth * 105;
      p.yaw = dir > 0 ? Math.PI : 0;
      p.tx = p.x;
      p.tz = p.z;
      p.think = Math.random() * 0.25;
    }
    const taker = this.players.find((p) => p.team === team && p.slot === 9)!;
    const dir = this.attackDir(team);
    taker.x = -1.6;
    taker.z = -dir * 1.2;
    taker.yaw = dir > 0 ? Math.PI : 0;
    taker.think = 0.7;
    this.takerId = taker.id;
    const b = this.ball;
    b.x = 0;
    b.z = 0;
    b.y = 0.22;
    b.vx = b.vy = b.vz = 0;
    b.owner = taker.id;
    b.lastTouch = taker.id;
    b.lastTeam = team;
    b.intent = null;
    b.lockedId = -1;
    b.reclaimT = 0;
    b.releaseT = 0;
    this.takeLock = 0.3;
    if (team === 0) this.controlledId = taker.id;
    else this.controlledId = this.players.find((p) => p.team === 0 && p.slot === 6)!.id;
    this.camYaw = this.controlled().yaw;
    this.autoCd = 0.6;
    this.lineFor[0] = this.secondLastZ(0);
    this.lineFor[1] = this.secondLastZ(1);
  }

  private presentLineup() {
    this.phase = "menu";
    this.half = 1;
    this.pinned = false;
    this.kickoffLock = false;
    this.setKind = null;
    this.takerId = -1;
    this.ball.owner = null;
    this.ball.x = 0;
    this.ball.z = 0;
    this.ball.y = 0.22;
    this.ball.vx = this.ball.vy = this.ball.vz = 0;
    for (const p of this.players) {
      const slot = FORM[p.slot];
      const dir = this.attackDir(p.team);
      const depth = 0.08 + slot.d * 0.36;
      p.x = slot.x;
      p.z = -dir * PITCH.halfL + dir * depth * 105;
      p.vx = p.vz = 0;
      p.yaw = dir > 0 ? Math.PI : 0;
      p.celebrate = 0;
      p.sad = 0;
      p.frozen = false;
      p.tx = p.x;
      p.tz = p.z;
    }
    this.controlledId = this.players.find((p) => p.team === 0 && p.slot === 9)!.id;
    this.camYaw = this.controlled().yaw;
    this.lineFor[0] = this.secondLastZ(0);
    this.lineFor[1] = this.secondLastZ(1);
  }

  private finish() {
    if (this.phase === "fulltime") return;
    this.phase = "fulltime";
    this.pinned = false;
    const note = this.score[0] > this.score[1] ? "North Lantern take the night" : this.score[0] < this.score[1] ? "Harbor Vale leave with the points" : "Honours even under the lights";
    this.say("Full time", note);
    this.sfx.push("whistle3");
    if (this.saved) return;
    this.saved = true;
    const r = loadRecord();
    r.played += 1;
    if (this.score[0] > this.score[1]) r.won += 1;
    else if (this.score[0] < this.score[1]) r.lost += 1;
    else r.drawn += 1;
    r.gf += this.score[0];
    r.ga += this.score[1];
    saveRecord(r);
    this.record = r;
  }

  private threatening() {
    const b = this.ball;
    if (b.owner != null) return false;
    if (Math.hypot(b.vx, b.vz) < 9) return false;
    if (Math.abs(b.z) < 28) return false;
    return b.z * b.vz > 0;
  }

  private autoSwitch(input: FrameInput) {
    if (this.phase !== "play" || this.autoCd > 0) return;
    if (this.ball.owner === this.controlledId) return;
    const me = this.controlled();
    const myD = Math.hypot(me.x - this.ball.x, me.z - this.ball.z);
    let best = me;
    let bestD = myD;
    for (const p of this.players) {
      if (p.team !== 0) continue;
      const d = Math.hypot(p.x - this.ball.x, p.z - this.ball.z);
      if (d < bestD) {
        best = p;
        bestD = d;
      }
    }
    const closing = myD < this.prevD - 0.04;
    this.prevD = myD;
    const moving = Math.hypot(input.moveX, input.moveY) > 0.25;
    if (best.id !== me.id && bestD + 8 < myD && !(closing && moving)) {
      this.controlledId = best.id;
      this.autoCd = 0.9;
    }
  }

  private cycleSwitch() {
    const ranked = this.players
      .filter((p) => p.team === 0)
      .map((p) => ({ p, d: Math.hypot(p.x - this.ball.x, p.z - this.ball.z) }))
      .sort((a, b) => a.d - b.d);
    const idx = ranked.findIndex((r) => r.p.id === this.controlledId);
    const next = ranked[(idx + 1) % ranked.length];
    if (!next) return;
    this.controlledId = next.p.id;
    this.autoCd = 1.6;
  }

  private canStrike(p: Player) {
    if (this.takeLock > 0 || p.frozen) return false;
    if (this.pinned && this.takerId === p.id) return true;
    return this.ball.owner === p.id;
  }

  private aimOf(input: FrameInput | null) {
    if (!input) return null;
    if (Math.hypot(input.moveX, input.moveY) < 0.28) return null;
    const fx = -Math.sin(this.camYaw);
    const fz = -Math.cos(this.camYaw);
    const rx = Math.cos(this.camYaw);
    const rz = -Math.sin(this.camYaw);
    return { x: rx * input.moveX + fx * input.moveY, z: rz * input.moveX + fz * input.moveY };
  }

  private selectReceiver(passer: Player, kind: PassKind, aim: { x: number; z: number } | null) {
    const dir = this.attackDir(passer.team);
    let best: { id: number; x: number; z: number } | null = null;
    let bestS = 0.2;
    for (const tm of this.players) {
      if (tm.team !== passer.team || tm.id === passer.id) continue;
      if (tm.line === "GK" && kind === "through") continue;
      const lead = kind === "through" ? 6.5 + tm.pace * 4 : kind === "lob" ? 3.2 : 1.3;
      const tx = tm.x + tm.vx * 0.3;
      const tz = tm.z + tm.vz * 0.3 + dir * lead;
      const dx = tx - this.ball.x;
      const dz = tz - this.ball.z;
      const dist = Math.hypot(dx, dz);
      const minD = kind === "short" ? 3.2 : 6.5;
      const maxD = kind === "short" ? 32 : kind === "through" ? 46 : 52;
      if (dist < minD || dist > maxD) continue;
      const ux = dx / dist;
      const uz = dz / dist;
      let align: number;
      if (aim) {
        const am = Math.hypot(aim.x, aim.z) || 1;
        align = (ux * aim.x + uz * aim.z) / am;
        if (align < 0.02) continue;
      } else align = 0.4 + uz * dir * 0.6;
      const open = this.nearestOppDist(tx, tz, passer.team);
      const ideal = kind === "short" ? 13 : 22;
      let s = align * 2.5 + Math.min(open, 14) * 0.07 - Math.abs(dist - ideal) * 0.028;
      if (tm.id === this.controlledId && passer.team === 0 && passer.id !== tm.id) s += 0.85;
      if (s > bestS) {
        bestS = s;
        best = { id: tm.id, x: tx, z: tz };
      }
    }
    return best;
  }

  private attackDir(team: TeamId) {
    const base = team === 0 ? 1 : -1;
    return this.half === 1 ? base : -base;
  }

  private anchor(p: Player) {
    const slot = FORM[p.slot];
    const dir = this.attackDir(p.team);
    let depth = slot.d;
    if (p.line !== "GK") {
      const ment = p.team === 0 ? this.mentality * 0.5 : this.diff.iq > 0.9 ? 0.25 : 0;
      const have = this.ball.owner != null && this.players[this.ball.owner].team === p.team;
      depth += ment * 0.08;
      if (have && p.line !== "DEF") depth += 0.03;
      if (!have && p.line === "DEF") depth -= 0.04;
      depth = clamp(depth, p.line === "DEF" ? 0.14 : 0.2, 0.9);
    }
    const side = clamp(this.ball.x / 42, -1, 1);
    const xMul = p.line === "GK" ? 2 : p.line === "DEF" ? 5.5 : 8;
    const x = clamp(slot.x + side * xMul, -31, 31);
    const z = -dir * PITCH.halfL + dir * depth * 105;
    return { x, z };
  }

  private updatePressers() {
    for (const team of [0, 1] as const) {
      let best = -1;
      let bestD = Infinity;
      let second = -1;
      let secondD = Infinity;
      for (const p of this.players) {
        if (p.team !== team || p.line === "GK") continue;
        const d = Math.hypot(p.x - this.ball.x, p.z - this.ball.z);
        if (d < bestD) {
          second = best;
          secondD = bestD;
          best = p.id;
          bestD = d;
        } else if (d < secondD) {
          second = p.id;
          secondD = d;
        }
      }
      this.press1[team] = best;
      this.press2[team] = second;
    }
  }

  private secondLastZ(defending: TeamId) {
    const attackers: TeamId = defending === 0 ? 1 : 0;
    const dir = this.attackDir(attackers);
    const zs = this.players.filter((p) => p.team === defending).map((p) => p.z);
    zs.sort((a, b) => (b - a) * dir);
    return zs[1] ?? zs[0] ?? 0;
  }

  private nearestOppDist(x: number, z: number, team: TeamId) {
    let best = 99;
    for (const p of this.players) {
      if (p.team === team) continue;
      const d = Math.hypot(p.x - x, p.z - z);
      if (d < best) best = d;
    }
    return best;
  }

  private nearestOpp(p: Player) {
    let best: Player | null = null;
    let dMin = 99;
    for (const o of this.players) {
      if (o.team === p.team) continue;
      const d = Math.hypot(o.x - p.x, o.z - p.z);
      if (d < dMin) {
        dMin = d;
        best = o;
      }
    }
    return best;
  }

  private pressure(p: Player) {
    const d = this.nearestOppDist(p.x, p.z, p.team);
    return d > 5 ? 0 : (5 - d) / 5;
  }

  private bestOutfield(team: TeamId, attr: "shot" | "pass") {
    let best = this.players.find((p) => p.team === team && p.line !== "GK")!;
    let s = -1;
    for (const p of this.players) {
      if (p.team !== team || p.line === "GK") continue;
      const v = attr === "shot" ? p.shot : p.pass;
      if (v > s) {
        s = v;
        best = p;
      }
    }
    return best;
  }

  private nearestTaker(team: TeamId, x: number, z: number) {
    let best = this.bestOutfield(team, "pass");
    let dMin = Infinity;
    for (const p of this.players) {
      if (p.team !== team || p.line === "GK") continue;
      const d = Math.hypot(p.x - x, p.z - z);
      if (d < dMin) {
        dMin = d;
        best = p;
      }
    }
    return best;
  }

  private separate() {
    const n = this.players.length;
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const a = this.players[i];
        const b = this.players[j];
        if (a.frozen && b.frozen) continue;
        let dx = b.x - a.x;
        let dz = b.z - a.z;
        let d = Math.hypot(dx, dz);
        const min = 0.92;
        if (d >= min) continue;
        if (d < 0.0001) {
          dx = 1;
          dz = 0;
          d = 1;
        }
        const push = (min - d) / 2;
        const nx = dx / d;
        const nz = dz / d;
        if (!a.frozen) {
          a.x -= nx * push;
          a.z -= nz * push;
        }
        if (!b.frozen) {
          b.x += nx * (a.frozen ? push * 2 : push);
          b.z += nz * (a.frozen ? push * 2 : push);
        }
      }
    }
  }

  private clampPitch() {
    for (const p of this.players) {
      p.x = clamp(p.x, -33.1, 33.1);
      p.z = clamp(p.z, -51.5, 51.5);
    }
  }

  private clearHolds() {
    for (const p of this.players) p.hold = false;
  }

  private clearBufs() {
    this.bufPass = this.bufThru = this.bufLob = this.bufShot = this.bufTackle = 0;
  }

  private say(message: string, sub = "") {
    this.message = message;
    this.sub = sub;
    this.messageTtl = 2.7;
    this.log.unshift(sub ? `${message} — ${sub}` : message);
    if (this.log.length > 6) this.log.pop();
  }
}
