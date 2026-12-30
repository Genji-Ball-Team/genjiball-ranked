// What "This is me" last saw (site/lib/seen.ts): the start of the rating count-up, and when a rank-up plays.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { buildSync } from "esbuild";

const code = buildSync({
  entryPoints: [fileURLToPath(new URL("../site/lib/seen.ts", import.meta.url))],
  bundle: true,
  format: "iife",
  globalName: "seen",
  write: false,
}).outputFiles[0].text;

/** The module in a browser whose storage holds `stored`, or throws when it's null; `full` only reads. */
function load(stored = {}, { full = false } = {}) {
  const storage = new Map(Object.entries(stored ?? {}));
  const localStorage = {
    getItem(key) {
      if (!stored) throw new Error("storage is off");
      return storage.get(key) ?? null;
    },
    setItem(key, value) {
      if (!stored || full) throw new Error("storage is off");
      storage.set(key, value);
    },
  };
  class HTMLElement {}
  const customElements = { get: () => HTMLElement, define() {} };
  return runInNewContext(`${code}; seen`, { localStorage, HTMLElement, customElements });
}

const rated = (rating, label) => ({ rating, siteTier: label ? { label } : null });
const plain = (value) => JSON.parse(JSON.stringify(value));

test("each region remembers its own rating and tier", () => {
  const { lastSeen, markSeen } = load();
  markSeen("eu", 12, rated(1950, "Grandmaster"));
  assert.deepEqual(plain(lastSeen("eu", 12)), { id: 12, rating: 1950, tier: "grandmaster" });
  assert.equal(lastSeen("na", 12), null);
});

test("another player, broken storage or none is a first visit", () => {
  const { lastSeen, markSeen } = load({ "seen:na": "{oops" });
  markSeen("eu", 12, rated(1950, "Grandmaster"));
  assert.equal(lastSeen("eu", 13), null);
  assert.equal(lastSeen("na", 12), null);
  const off = load(null);
  off.markSeen("eu", 12, rated(1950, "Grandmaster"));
  assert.equal(off.lastSeen("eu", 12), null);
});

test("only a higher tier than last time is a new one", () => {
  const { newTier } = load();
  const seen = { id: 12, rating: 1950, tier: "grandmaster" };
  assert.equal(newTier(seen, rated(2110, "Ascendant")), "ascendant");
  assert.equal(newTier({ ...seen, tier: null }, rated(1010, "Rookie")), "rookie");
  assert.equal(newTier(seen, rated(2000, "Grandmaster")), undefined);
  assert.equal(newTier(seen, rated(1890, "Master")), undefined);
  assert.equal(newTier(seen, rated(0, null)), undefined);
  assert.equal(newTier(null, rated(2110, "Ascendant")), undefined);
});

test("a rank-up that can't be remembered doesn't play, or it would on every visit", async () => {
  const stored = { "seen:eu": JSON.stringify({ id: 12, rating: 1850, tier: "master" }) };
  const { celebrate, lastSeen, markSeen } = load(stored, { full: true });
  const now = rated(1950, "Grandmaster");
  assert.equal(markSeen("eu", 12, now), false);
  // Playing it needs a document, which there is none of here: it would throw.
  await celebrate("eu", lastSeen("eu", 12), now);
});
