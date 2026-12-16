import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";

const css = readFileSync(new URL("../src/tokens.css", import.meta.url), "utf8");

/** The colour tokens of the rule that starts with `selector`. */
function tokens(selector: string): Record<string, string> {
  const start = css.indexOf(`${selector} {`);
  const body = css.slice(start, css.indexOf("}", start));
  return Object.fromEntries(
    [...body.matchAll(/--([a-z-]+): (#[0-9a-f]{6});/g)].map((m) => [m[1], m[2]]),
  );
}

const dark = tokens(":root");
const light = { ...dark, ...tokens(':root[data-theme="light"]') };

/** The table in the handoff: token, dark, light. */
const TABLE = `
bg #161c1a #e7edef
panel #202825 #f5f8f8
ink #e9eeea #20241f
muted #a2aea7 #57625b
line #44504a #c2ccce
grid #2c3531 #d7dfe0
field #121715 #ffffff
field-line #6b7972 #7d8984
good #82d088 #2e7d32
nav-bg #0d1110 #20241f
nav-active-bg #2a3430 #e7edef
straw #e3b23c #e3b23c`;

test("the tokens are exactly those of the handoff", () => {
  for (const row of TABLE.trim().split("\n")) {
    const [name, inDark, inLight] = row.split(" ") as [string, string, string];
    expect([name, dark[name], light[name]]).toEqual([name, inDark, inLight]);
  }
});

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** The contrast ratio of WCAG 2. */
function contrast(theme: Record<string, string>, a: string, b: string): number {
  const [low, high] = [theme[a] as string, theme[b] as string]
    .map(luminance)
    .sort((x, y) => x - y) as [number, number];
  return (high + 0.05) / (low + 0.05);
}

describe.each([
  ["dark", dark],
  ["light", light],
])("%s theme: text meets WCAG AA, 4.5 to 1", (_name, theme) => {
  test.each([
    ["ink", "bg"],
    ["ink", "panel"],
    ["ink", "field"],
    ["muted", "bg"],
    ["muted", "panel"],
    ["muted", "field"],
    // Passed checks stand on cards and fields only. On the light ground
    // itself this colour is at 4.3 to 1: see Q2 in DECISIONS.md.
    ["good", "panel"],
    ["good", "field"],
    ["nav-ink", "nav-bg"],
    ["nav-active-ink", "nav-active-bg"],
    ["on-straw", "straw"],
  ])("%s on %s", (text, ground) => {
    expect(contrast(theme, text, ground)).toBeGreaterThanOrEqual(4.5);
  });

  test("a focus ring shows on every ground, 3 to 1", () => {
    for (const ground of ["bg", "panel", "field"]) {
      const rings = [contrast(theme, "straw", ground), contrast(theme, "ink", ground)];
      expect(Math.max(...rings)).toBeGreaterThanOrEqual(3);
    }
    // The sidebar is dark in both themes.
    expect(contrast(theme, "straw", "nav-bg")).toBeGreaterThanOrEqual(3);
  });

  test("the border of an input shows on every ground, 3 to 1", () => {
    for (const ground of ["bg", "panel", "field"]) {
      expect(contrast(theme, "field-line", ground)).toBeGreaterThanOrEqual(3);
    }
  });
});
