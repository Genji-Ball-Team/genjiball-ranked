/* global URL */
// Saira's Latin Extended file (scripts/saira-range.mjs): the built stylesheet asks for it only for
// characters it can draw.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { narrowSaira } from "../scripts/saira-range.mjs";

const chunks = new URL("../public/build/chunks/", import.meta.url);
const file = readdirSync(chunks).find((name) => /^site-\w+\.css$/.test(name));
const css = readFileSync(new URL(file, chunks), "utf8");
const face = /@font-face\{[^}]*saira-latin-ext\.woff2[^}]*\}/.exec(css)[0];
const ranges = [...face.matchAll(/U\+([0-9a-f]+)(?:-([0-9a-f]+))?/gi)].map(([, from, to]) => [
  parseInt(from, 16),
  parseInt(to ?? from, 16),
]);
const asksFor = (char) =>
  ranges.some(([a, b]) => char.codePointAt(0) >= a && char.codePointAt(0) <= b);

test("a character Saira has no glyph for doesn't download the extended file", () => {
  for (const char of "ǃǀʞƀˈ") assert.equal(asksFor(char), false, char);
});

test("the ones it draws still do", () => {
  for (const char of "āčőşžŁǎǞẞ₹") assert.equal(asksFor(char), true, char);
});

test("a library with another range fails the build instead of keeping an old one", () => {
  assert.throws(() =>
    narrowSaira("@font-face{src:url(saira-latin-ext.woff2);unicode-range:U+0100;}"),
  );
});
