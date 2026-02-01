/**
 * Mock Presage vitals for hackathon/demo.
 * Presage SmartSpectra is camera/SDK-only (no web video upload API).
 * Replace this with real Presage integration (e.g. C++ service or mobile → server) when available.
 */

import type { PresageVitals } from "./types";

const PRESAGE_API_KEY = process.env.PRESAGE_API_KEY;

function seededRandom(seed: number) {
  const x = Math.sin(seed) * 10000;
  return x - Math.floor(x);
}

/**
 * Generate plausible mock vitals from session metadata.
 * Values vary with durationSeconds so HR/BR change over time (demo realism).
 * In production, vitals would come from Presage SDK processing the video.
 */
export function getMockVitals(durationSeconds: number, sessionId: string): PresageVitals {
  const seed = sessionId.split("").reduce((a, c) => a + c.charCodeAt(0), 0);
  const t = Math.floor(durationSeconds / 5);
  const hrBase = 62 + seededRandom(seed) * 14;
  const brBase = 12 + seededRandom(seed + 1) * 5;
  const hrJitter = (seededRandom(seed + t * 3) - 0.5) * 8;
  const brJitter = (seededRandom(seed + t * 7 + 100) - 0.5) * 4;
  const hr = Math.round(Math.max(55, Math.min(95, hrBase + hrJitter)));
  const br = Math.round(Math.max(10, Math.min(24, brBase + brJitter)));
  const hrv = 40 + Math.floor(seededRandom(seed + t * 2) * 60);
  const confidence = 0.75 + seededRandom(seed + t * 11) * 0.2;

  const samples: { t: number; hr: number; br: number }[] = [];
  const step = Math.max(1, Math.floor(durationSeconds / 20));
  for (let i = 0; i <= durationSeconds; i += step) {
    samples.push({
      t: i,
      hr: hr + (seededRandom(seed + i) - 0.5) * 6,
      br: br + (seededRandom(seed + i + 100) - 0.5) * 2,
    });
  }

  return {
    heartRateBpm: hr,
    breathingRateBpm: br,
    hrvMs: hrv,
    confidence,
    samples,
  };
}

/** Check if we have a Presage API key (for future real integration). */
export function hasPresageKey(): boolean {
  return Boolean(PRESAGE_API_KEY);
}
