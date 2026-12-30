// What "This is me" last saw (site/lib/seen.ts): the start of the rating count-up, and when a rank-up plays.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { build } from "esbuild";

// The rank-up itself needs a whole page: here it only says that it played.
const moments = {
  name: "moments",
  setup({ onLoad }) {
    onLoad({ filter: /\/site\/moments\.ts$/ }, () => ({
      contents: "export const rankUp = async (shown) => void played.push(shown);",
    }));
  },
};
const built = await build({
  entryPoints: [fileURLToPath(new URL("../site/lib/seen.ts", import.meta.url))],
  bundle: true,
  format: "iife",
  globalName: "seen",
  write: false,
  plugins: [moments],
});
const code = built.outputFiles[0].text;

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
  const played = [];
  const context = { localStorage, HTMLElement, customElements, played };
  return { ...runInNewContext(`${code}; seen`, context), storage, played };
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

test("a new tier plays its rank-up once, from what they last saw", async () => {
  const stored = { me: "12", "seen:eu": JSON.stringify({ id: 12, rating: 1850, tier: "master" }) };
  const { celebrate, lastSeen, played } = load(stored);
  const now = rated(1950, "Grandmaster");
  await celebrate("eu", lastSeen("eu", 12), now);
  await celebrate("eu", lastSeen("eu", 12), now);
  assert.deepEqual(plain(played), [
    {
      from: { tier: "master", label: "Master" },
      to: { tier: "grandmaster", label: "Grandmaster" },
      rating: { from: 1850, to: 1950 },
    },
  ]);
});

test("a rank-up that can't be remembered doesn't play, or it would on every visit", async () => {
  const stored = { me: "12", "seen:eu": JSON.stringify({ id: 12, rating: 1850, tier: "master" }) };
  const { celebrate, lastSeen, markSeen, played } = load(stored, { full: true });
  const now = rated(1950, "Grandmaster");
  assert.equal(markSeen("eu", 12, now), false);
  await celebrate("eu", lastSeen("eu", 12), now);
  assert.equal(played.length, 0);
});

test("a tier this site doesn't know is no tier to go up from, but none is", () => {
  const kept = (tier) => ({ "seen:eu": JSON.stringify({ id: 12, rating: 1850, tier }) });
  assert.equal(load(kept("legend")).lastSeen("eu", 12), null);
  assert.equal(load(kept(undefined)).lastSeen("eu", 12), null);
  assert.equal(load(kept(null)).lastSeen("eu", 12).tier, null);
});

test("the leaderboard remembers the tier, and leaves the rating for their own page", () => {
  const { lastSeen, markSeen, markTier, newTier } = load();
  markSeen("eu", 12, rated(1910, "Grandmaster"));
  markTier("eu", 12, rated(1880, "Master"));
  assert.deepEqual(plain(lastSeen("eu", 12)), { id: 12, rating: 1910, tier: "master" });
  // Won back: a rank-up again.
  assert.equal(newTier(lastSeen("eu", 12), rated(1905, "Grandmaster")), "grandmaster");
  // A first look in a region is where it counts from.
  markTier("na", 12, rated(1500, "Master"));
  assert.deepEqual(plain(lastSeen("na", 12)), { id: 12, rating: 1500, tier: "master" });
});

test("no rank-up for someone who isn't this browser's player any more, and nothing is kept", async () => {
  const before = JSON.stringify({ id: 12, rating: 1850, tier: "master" });
  const { celebrate, lastSeen, storage, played } = load({ me: "13", "seen:eu": before });
  await celebrate("eu", lastSeen("eu", 12), rated(1950, "Grandmaster"));
  assert.equal(played.length, 0);
  assert.equal(storage.get("seen:eu"), before);
});
