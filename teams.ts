import type { Line, RosterEntry, TeamId } from "./types";

export const PITCH = {
  halfL: 52.5,
  halfW: 34,
  goalHalf: 3.66,
  goalH: 2.44,
  postR: 0.12,
};

export const CLUBS = [
  { name: "North Lantern", short: "Lantern", abbr: "NL", city: "North Dock" },
  { name: "Harbor Vale", short: "Vale", abbr: "HV", city: "The Harbor" },
] as const;

export const KITS = {
  home: { shirt: 0xf0b429, shorts: 0x1a140c, sock: 0xe0a020, trim: 0x1a140c, gk: 0x6e8f74 },
  away: { shirt: 0xd7e7ea, shorts: 0x17324a, sock: 0xc5dbe0, trim: 0x17324a, gk: 0x2c6e72 },
};

export const SKIN = [0xf0c7a2, 0xddaa7c, 0xc48445, 0x8d5524, 0x5c3a28];
export const HAIR = [0x141414, 0x3a2414, 0x6a4322, 0xc4a46a, 0x22252c];

export const FORM: { x: number; d: number }[] = [
  { x: 0, d: 0.05 },
  { x: -24, d: 0.22 },
  { x: -8, d: 0.18 },
  { x: 8, d: 0.18 },
  { x: 24, d: 0.22 },
  { x: 0, d: 0.4 },
  { x: -14, d: 0.5 },
  { x: 13, d: 0.54 },
  { x: -22, d: 0.72 },
  { x: 0, d: 0.78 },
  { x: 22, d: 0.72 },
];

function p(
  name: string,
  number: number,
  pos: string,
  line: Line,
  pace: number,
  shot: number,
  pass: number,
  dribble: number,
  defend: number,
  skin: number,
  hair: number,
): RosterEntry {
  return { name, number, pos, line, pace, shot, pass, dribble, defend, skin, hair };
}

export const HOME: RosterEntry[] = [
  p("Ade Okonkwo", 1, "GK", "GK", 0.46, 0.18, 0.58, 0.32, 0.9, 4, 0),
  p("Luca Ferran", 3, "LB", "DEF", 0.82, 0.34, 0.7, 0.68, 0.72, 1, 2),
  p("Kenji Sato", 4, "LCB", "DEF", 0.7, 0.28, 0.66, 0.48, 0.84, 0, 0),
  p("Idris Bello", 5, "RCB", "DEF", 0.66, 0.3, 0.62, 0.44, 0.88, 3, 0),
  p("Marco Voss", 2, "RB", "DEF", 0.8, 0.36, 0.68, 0.64, 0.74, 0, 3),
  p("Noah Keller", 6, "DM", "MID", 0.68, 0.48, 0.8, 0.66, 0.78, 1, 1),
  p("Amir Haddad", 8, "CM", "MID", 0.74, 0.62, 0.84, 0.76, 0.58, 2, 0),
  p("Soren Vale", 10, "AM", "MID", 0.8, 0.82, 0.94, 0.96, 0.36, 0, 3),
  p("Yuki Tanaka", 11, "LW", "FWD", 0.9, 0.7, 0.66, 0.86, 0.3, 0, 0),
  p("Callum Drake", 9, "ST", "FWD", 0.84, 0.94, 0.58, 0.72, 0.28, 1, 2),
  p("Rio Mendes", 7, "RW", "FWD", 0.92, 0.74, 0.64, 0.88, 0.32, 2, 1),
];

export const AWAY: RosterEntry[] = [
  p("Tomas Ruiz", 1, "GK", "GK", 0.44, 0.16, 0.52, 0.3, 0.86, 1, 0),
  p("Owen Price", 3, "LB", "DEF", 0.78, 0.32, 0.64, 0.6, 0.7, 0, 2),
  p("Jonas Berg", 4, "LCB", "DEF", 0.64, 0.26, 0.6, 0.42, 0.86, 0, 3),
  p("Malik Diop", 5, "RCB", "DEF", 0.68, 0.3, 0.58, 0.46, 0.84, 4, 0),
  p("Eli Ward", 2, "RB", "DEF", 0.8, 0.38, 0.66, 0.62, 0.72, 1, 1),
  p("Hugo Silva", 6, "DM", "MID", 0.7, 0.5, 0.78, 0.64, 0.76, 2, 0),
  p("Ben Cho", 8, "CM", "MID", 0.76, 0.6, 0.8, 0.74, 0.55, 0, 0),
  p("Rafael Nunez", 10, "AM", "MID", 0.78, 0.8, 0.86, 0.88, 0.34, 1, 2),
  p("Samir Kade", 11, "LW", "FWD", 0.88, 0.72, 0.6, 0.84, 0.3, 3, 0),
  p("Viktor Holm", 9, "ST", "FWD", 0.8, 0.92, 0.54, 0.66, 0.26, 0, 3),
  p("Nate Okoye", 7, "RW", "FWD", 0.9, 0.76, 0.62, 0.86, 0.3, 4, 0),
];

export function roster(team: TeamId) {
  return team === 0 ? HOME : AWAY;
}

export function overall(e: Pick<RosterEntry, "line" | "pace" | "shot" | "pass" | "dribble" | "defend">) {
  const w =
    e.line === "GK"
      ? e.defend * 0.52 + e.pass * 0.2 + e.pace * 0.14 + e.dribble * 0.08 + e.shot * 0.06
      : e.line === "DEF"
        ? e.defend * 0.36 + e.pace * 0.22 + e.pass * 0.18 + e.dribble * 0.12 + e.shot * 0.12
        : e.line === "FWD"
          ? e.shot * 0.32 + e.pace * 0.24 + e.dribble * 0.22 + e.pass * 0.14 + e.defend * 0.08
          : (e.pace + e.shot + e.pass + e.dribble + e.defend) / 5;
  return Math.round(60 + w * 36);
}
