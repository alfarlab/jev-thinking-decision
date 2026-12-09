export type Band = "light" | "standard" | "deep";

export const BANDS: readonly Band[] = ["light", "standard", "deep"];

/** Closed set of thinking levels, ordered from cheapest to most expensive. */
const RANK: readonly string[] = ["minimal", "low", "medium", "high", "xhigh", "max"];

export function isBand(value: unknown): value is Band {
  return BANDS.some((band) => band === value);
}

/**
 * Levels usable for a decision band: "off" and unknown values are dropped,
 * duplicates collapse, and the result follows RANK order.
 */
export function reasoningLevels(available: readonly string[]): string[] {
  return RANK.filter((level) => available.includes(level));
}

/**
 * Maps a band onto one of the model's levels: light is the cheapest usable
 * level, deep the most expensive, standard the middle (rounded down the gap).
 * Returns null when the model supports only "off".
 */
export function pickLevel(band: Band, available: readonly string[]): string | null {
  const candidates = reasoningLevels(available);
  if (candidates.length === 0) {
    return null;
  }
  const index =
    band === "light"
      ? 0
      : band === "standard"
        ? Math.round((candidates.length - 1) / 2)
        : candidates.length - 1;
  return candidates[index] ?? null;
}
