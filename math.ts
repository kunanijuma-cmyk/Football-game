export const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

export function turnToward(from: number, to: number, maxStep: number) {
  const d = Math.atan2(Math.sin(to - from), Math.cos(to - from));
  return from + clamp(d, -maxStep, maxStep);
}

export function yawFromDir(x: number, z: number) {
  return Math.atan2(-x, -z);
}
