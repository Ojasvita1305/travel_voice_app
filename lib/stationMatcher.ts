import type { Station, StationRef, StationResolution } from './types';

/**
 * Station resolution is backend code and the only authority on which stations
 * exist. The language model may propose text; this matcher decides whether it
 * is a real station, and never guesses below the confidence threshold.
 */

export function normalizeStation(text: string): string {
  return text
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\b(junction|jn|station|railway|terminus|terminal)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + cost);
    }
    previous = current;
  }
  return previous[b.length];
}

function similarity(a: string, b: string): number {
  if (!a || !b) return 0;
  return 1 - levenshtein(a, b) / Math.max(a.length, b.length);
}

function scoreCandidate(query: string, candidate: string): number {
  const q = normalizeStation(query);
  const c = normalizeStation(candidate);
  if (!q || !c) return 0;
  if (q === c) return 1;
  // A spoken answer often carries extra words: "indore junction please".
  if (q.includes(c) || c.includes(q)) return 0.93;
  return similarity(q, c) * 0.9;
}

const MATCH_THRESHOLD = 0.8;
const UNCLEAR_THRESHOLD = 0.55;

export function matchStation(query: string, stations: Station[]): StationResolution {
  const cleaned = normalizeStation(query);
  if (!cleaned) return { status: 'not_found', candidates: [], confidence: 0 };

  const scored = stations
    .map((station) => {
      const names = [station.name, station.code, station.city, ...station.aliases];
      const best = Math.max(...names.map((name) => scoreCandidate(query, name)));
      return { station, score: best };
    })
    .sort((a, b) => b.score - a.score);

  const top = scored[0];
  if (!top || top.score < UNCLEAR_THRESHOLD) {
    return { status: 'not_found', candidates: [], confidence: top?.score ?? 0 };
  }

  const ref: StationRef = { code: top.station.code, name: top.station.name };

  if (top.score >= MATCH_THRESHOLD) {
    return { status: 'matched', station: ref, candidates: [], confidence: top.score };
  }

  const candidates = scored
    .filter((entry) => entry.score >= UNCLEAR_THRESHOLD)
    .slice(0, 3)
    .map((entry) => ({ code: entry.station.code, name: entry.station.name }));

  return { status: 'unclear', candidates, confidence: top.score };
}
