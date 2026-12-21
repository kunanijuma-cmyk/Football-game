import { EMPTY_INPUT, type FrameInput } from "./types";

const GAME_KEYS = new Set([
  "KeyW",
  "KeyA",
  "KeyS",
  "KeyD",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "Space",
  "ShiftLeft",
  "ShiftRight",
  "KeyJ",
  "KeyK",
  "KeyL",
  "KeyC",
  "KeyQ",
  "Digit1",
  "Digit2",
  "Digit3",
  "Escape",
]);

export class InputManager {
  private keys = new Set<string>();
  private probe = new Set<string>();
  private steer: number | null = null;
  private stickX = 0;
  private stickY = 0;
  private touchSprint = false;
  private touchShoot = false;
  private pulse = { pass: false, through: false, lob: false, tackle: false, switch: false };
  private prev = { shoot: false, pause: false, pass: false, through: false, lob: false, tackle: false, switch: false, m1: false, m0: false, m2: false };
  pauseEdge = false;

  private onDown = (e: KeyboardEvent) => {
    if (GAME_KEYS.has(e.code)) e.preventDefault();
    this.keys.add(e.code);
  };
  private onUp = (e: KeyboardEvent) => {
    this.keys.delete(e.code);
  };
  private clearKeys = () => {
    this.keys.clear();
  };

  constructor() {
    window.addEventListener("keydown", this.onDown);
    window.addEventListener("keyup", this.onUp);
    window.addEventListener("blur", this.clearKeys);
    document.addEventListener("visibilitychange", this.clearKeys);
  }

  dispose() {
    window.removeEventListener("keydown", this.onDown);
    window.removeEventListener("keyup", this.onUp);
    window.removeEventListener("blur", this.clearKeys);
    document.removeEventListener("visibilitychange", this.clearKeys);
  }

  setProbe(codes: string[]) {
    this.probe.clear();
    for (const code of codes) this.probe.add(code);
  }

  setSteer(v: number) {
    this.steer = Math.max(-1, Math.min(1, v));
  }

  setStick(x: number, y: number) {
    this.stickX = x;
    this.stickY = y;
  }

  setHold(name: "sprint" | "shoot", down: boolean) {
    if (name === "sprint") this.touchSprint = down;
    else this.touchShoot = down;
  }

  pulseAction(name: "pass" | "through" | "lob" | "tackle" | "switch") {
    this.pulse[name] = true;
  }

  consumePause() {
    const edge = this.pauseEdge;
    this.pauseEdge = false;
    return edge;
  }

  private down(code: string) {
    return this.keys.has(code) || this.probe.has(code);
  }

  private edge(name: keyof typeof this.prev, held: boolean) {
    const fired = held && !this.prev[name];
    this.prev[name] = held;
    return fired;
  }

  sample(): FrameInput {
    let moveX = 0;
    let moveY = 0;
    if (this.down("KeyA") || this.down("ArrowLeft")) moveX -= 1;
    if (this.down("KeyD") || this.down("ArrowRight")) moveX += 1;
    if (this.down("KeyW") || this.down("ArrowUp")) moveY += 1;
    if (this.down("KeyS") || this.down("ArrowDown")) moveY -= 1;
    if (this.steer != null) moveX += -this.steer;
    moveX += this.stickX;
    moveY += this.stickY;

    let sprint = this.down("ShiftLeft") || this.down("ShiftRight") || this.touchSprint;
    let shoot = this.down("Space") || this.touchShoot;
    let passHeld = this.down("KeyJ") || this.pulse.pass;
    let throughHeld = this.down("KeyK") || this.pulse.through;
    let lobHeld = this.down("KeyL") || this.pulse.lob;
    let tackleHeld = this.down("KeyC") || this.pulse.tackle;
    let switchHeld = this.down("KeyQ") || this.pulse.switch;
    this.pulse.pass = this.pulse.through = this.pulse.lob = this.pulse.tackle = this.pulse.switch = false;

    const pad = navigator.getGamepads?.()[0] ?? null;
    if (pad?.connected) {
      const ax = pad.axes[0] ?? 0;
      const ay = pad.axes[1] ?? 0;
      const mag = Math.hypot(ax, ay);
      if (mag > 0.18) {
        const scale = (mag - 0.18) / 0.82 / mag;
        moveX += ax * scale;
        moveY += -ay * scale;
      }
      const pressed = (i: number) => !!pad.buttons[i]?.pressed;
      const value = (i: number) => pad.buttons[i]?.value ?? 0;
      if (pressed(14)) moveX -= 1;
      if (pressed(15)) moveX += 1;
      if (pressed(12)) moveY += 1;
      if (pressed(13)) moveY -= 1;
      if (value(7) > 0.45) sprint = true;
      if (pressed(1)) shoot = true;
      if (pressed(0)) passHeld = true;
      if (pressed(2)) throughHeld = true;
      if (pressed(3)) lobHeld = true;
      if (pressed(5)) tackleHeld = true;
      if (pressed(4)) switchHeld = true;
    }
    const pauseHeld = this.down("Escape") || (!!pad?.connected && !!pad.buttons[9]?.pressed);
    if (pauseHeld && !this.prev.pause) this.pauseEdge = true;
    this.prev.pause = pauseHeld;

    const len = Math.hypot(moveX, moveY);
    if (len > 1) {
      moveX /= len;
      moveY /= len;
    }

    const shootRelease = this.prev.shoot && !shoot;
    this.prev.shoot = shoot;

    let mentality: FrameInput["mentality"] = null;
    const m1 = this.down("Digit1");
    const m0 = this.down("Digit2");
    const m2 = this.down("Digit3");
    if (m1 && !this.prev.m1) mentality = -1;
    else if (m0 && !this.prev.m0) mentality = 0;
    else if (m2 && !this.prev.m2) mentality = 1;
    this.prev.m1 = m1;
    this.prev.m0 = m0;
    this.prev.m2 = m2;

    return {
      ...EMPTY_INPUT,
      moveX,
      moveY,
      sprint,
      shoot,
      shootRelease,
      pass: this.edge("pass", passHeld),
      through: this.edge("through", throughHeld),
      lob: this.edge("lob", lobHeld),
      tackle: this.edge("tackle", tackleHeld),
      switchPlayer: this.edge("switch", switchHeld),
      mentality,
    };
  }
}
