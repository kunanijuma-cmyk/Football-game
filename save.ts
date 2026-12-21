import type { ClubRecord } from "./types";

const KEY = "floodlight-record-v1";

export function emptyRecord(): ClubRecord {
  return { v: 1, played: 0, won: 0, drawn: 0, lost: 0, gf: 0, ga: 0 };
}

export function loadRecord(): ClubRecord {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return emptyRecord();
    const parsed = JSON.parse(raw) as ClubRecord;
    if (!parsed || parsed.v !== 1) return emptyRecord();
    return { ...emptyRecord(), ...parsed, v: 1 };
  } catch {
    return emptyRecord();
  }
}

export function saveRecord(record: ClubRecord) {
  try {
    localStorage.setItem(KEY, JSON.stringify(record));
  } catch {
    /* private mode */
  }
}

const MUTE_KEY = "floodlight-mute";

export function loadMuted() {
  try {
    return localStorage.getItem(MUTE_KEY) === "1";
  } catch {
    return false;
  }
}

export function saveMuted(muted: boolean) {
  try {
    localStorage.setItem(MUTE_KEY, muted ? "1" : "0");
  } catch {
    /* ignore */
  }
}
