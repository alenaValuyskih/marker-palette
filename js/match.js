// Shortlist and memory of picks. Pure logic over plain objects: unit-tested in tests/match.test.mjs.
import { deltaE2000, chroma } from "./color.js";

/** Below this chroma a legend colour is treated as a grey: compare lightness only, among near-neutral markers. */
const NEUTRAL_CHROMA = 6;
const NEUTRAL_POOL_CHROMA = 10;
/** A remembered pick is offered for a new legend colour closer than this. */
export const MEMORY_RADIUS = 8;

/**
 * Candidates for a legend colour.
 * @param {number[]} lab legend colour
 * @param {Array<{id:string, lab:number[]|null, status:string, flags:string[], set:string}>} markers
 * @param {{limit?:number, includeDry?:boolean, includeMetallic?:boolean, sets?:Set<string>|null}} opt
 * @returns {Array<{marker:object, de:number}>}
 */
export function shortlist(lab, markers, opt = {}) {
  const { limit = 8, includeDry = false, includeMetallic = false, sets = null } = opt;
  const neutral = chroma(lab) < NEUTRAL_CHROMA;
  const q = neutral ? [lab[0], 0, 0] : lab;
  const out = [];
  for (const m of markers) {
    if (!m.lab) continue;
    if (m.status === "missing") continue;
    if (m.status === "dry" && !includeDry) continue;
    if (!includeMetallic && m.flags?.includes("metallic")) continue;
    if (sets && !sets.has(m.set)) continue;
    if (neutral && chroma(m.lab) >= NEUTRAL_POOL_CHROMA) continue;
    out.push({ marker: m, de: deltaE2000(q, m.lab) });
  }
  out.sort((a, b) => a.de - b.de);
  return out.slice(0, limit);
}

/**
 * Earlier picks for colours close to this one, best first, one per marker.
 * @param {number[]} lab
 * @param {Array<{lab:number[], markerId?:string|null, manual?:string|null, projectTitle?:string, label?:string, ts:number}>} picks
 */
export function remembered(lab, picks, limit = 3) {
  const best = new Map();
  for (const p of picks) {
    if (!p.lab) continue;
    const de = deltaE2000(lab, p.lab);
    if (de > MEMORY_RADIUS) continue;
    const key = p.markerId || "manual:" + p.manual;
    const prev = best.get(key);
    if (!prev || de < prev.de || (de === prev.de && p.ts > prev.pick.ts)) best.set(key, { pick: p, de, count: (prev?.count || 0) + 1 });
    else prev.count += 1;
  }
  return [...best.values()].sort((a, b) => a.de - b.de).slice(0, limit);
}

/** Default legend label sequence used by Hachette: digits, then letters without g, i, l, o. */
export const DEFAULT_LABELS = "1234567890abcdefhjkmnpqrstuvwxyz".split("");

/** Next label after the ones already used, following DEFAULT_LABELS. */
export function nextLabel(used) {
  const set = new Set(used);
  return DEFAULT_LABELS.find((l) => !set.has(l)) ?? String(used.length + 1);
}

/** Closeness wording for the UI. Photo-based colours carry ~5 ΔE of noise, so keep it coarse. */
export function closeness(de) {
  if (de < 5) return { word: "близко", level: 3 };
  if (de < 10) return { word: "похоже", level: 2 };
  return { word: "далеко", level: 1 };
}
