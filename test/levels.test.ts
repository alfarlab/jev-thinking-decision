import { describe, expect, it } from "bun:test";
import { BANDS, isBand, pickLevel, reasoningLevels } from "../src/levels.ts";
import type { Band } from "../src/levels.ts";

const reasoningCases: ReadonlyArray<{
  name: string;
  available: string[];
  expected: string[];
}> = [
  {
    name: "full model drops off and keeps rank order",
    available: ["off", "minimal", "low", "medium", "high", "xhigh"],
    expected: ["minimal", "low", "medium", "high", "xhigh"],
  },
  {
    name: "model without minimal",
    available: ["off", "low", "medium", "high"],
    expected: ["low", "medium", "high"],
  },
  {
    name: "two-level model",
    available: ["off", "low", "high"],
    expected: ["low", "high"],
  },
  {
    name: "off only",
    available: ["off"],
    expected: [],
  },
  {
    name: "empty list",
    available: [],
    expected: [],
  },
  {
    name: "duplicates collapse",
    available: ["off", "low", "low", "high", "high", "minimal"],
    expected: ["minimal", "low", "high"],
  },
  {
    name: "unknown values like turbo are dropped",
    available: ["off", "turbo", "low", "max", "warp"],
    expected: ["low", "max"],
  },
  {
    name: "unordered input is sorted by rank",
    available: ["max", "off", "medium", "minimal"],
    expected: ["minimal", "medium", "max"],
  },
];

const pickCases: ReadonlyArray<{
  name: string;
  available: string[];
  expected: Record<Band, string | null>;
}> = [
  {
    name: "full model maps to minimal / medium / xhigh",
    available: ["off", "minimal", "low", "medium", "high", "xhigh"],
    expected: { light: "minimal", standard: "medium", deep: "xhigh" },
  },
  {
    name: "model without minimal maps to low / medium / high",
    available: ["off", "low", "medium", "high"],
    expected: { light: "low", standard: "medium", deep: "high" },
  },
  {
    name: "two-level model collapses standard and deep onto high",
    available: ["off", "low", "high"],
    expected: { light: "low", standard: "high", deep: "high" },
  },
  {
    name: "single usable level serves every band",
    available: ["off", "medium"],
    expected: { light: "medium", standard: "medium", deep: "medium" },
  },
  {
    name: "off only yields null for every band",
    available: ["off"],
    expected: { light: null, standard: null, deep: null },
  },
  {
    name: "empty list yields null for every band",
    available: [],
    expected: { light: null, standard: null, deep: null },
  },
  {
    name: "duplicates and unknown values are ignored",
    available: ["off", "turbo", "low", "high", "low"],
    expected: { light: "low", standard: "high", deep: "high" },
  },
];

describe("reasoningLevels", () => {
  for (const testCase of reasoningCases) {
    it(testCase.name, () => {
      expect(reasoningLevels(testCase.available)).toEqual(testCase.expected);
    });
  }

  it("does not mutate the input", () => {
    const available = ["off", "high", "low"];
    reasoningLevels(available);
    expect(available).toEqual(["off", "high", "low"]);
  });
});

describe("pickLevel", () => {
  for (const testCase of pickCases) {
    it(testCase.name, () => {
      for (const band of BANDS) {
        expect(pickLevel(band, testCase.available)).toBe(testCase.expected[band]);
      }
    });
  }

  it('returns null for deep on an off-only model', () => {
    expect(pickLevel("deep", ["off"])).toBeNull();
  });
});

describe("band predicate", () => {
  it("exposes the three bands in order", () => {
    expect(BANDS).toEqual(["light", "standard", "deep"]);
  });

  it("accepts known bands only", () => {
    expect(isBand("light")).toBe(true);
    expect(isBand("standard")).toBe(true);
    expect(isBand("deep")).toBe(true);
    expect(isBand("off")).toBe(false);
    expect(isBand("turbo")).toBe(false);
    expect(isBand(undefined)).toBe(false);
    expect(isBand(42)).toBe(false);
  });
});
