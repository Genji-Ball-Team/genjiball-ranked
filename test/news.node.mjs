// What's news to this browser (site/lib/news.ts), and when a rating is a new best (site/your-rating.ts).
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { buildSync } from "esbuild";

const bundle = (file, globalName) =>
  buildSync({
    entryPoints: [fileURLToPath(new URL(`../site/${file}`, import.meta.url))],
    bundle: true,
    format: "iife",
    globalName,
    write: false,
  }).outputFiles[0].text;
const news = bundle("lib/news.ts", "news");
const yourRating = bundle("your-rating.ts", "yourRating");

function load(code, name, { full = false } = {}) {
  const storage = new Map();
  const localStorage = {
    getItem: (key) => storage.get(key) ?? null,
    setItem(key, value) {
      if (full) throw new Error("storage is off");
      storage.set(key, value);
    },
  };
  class HTMLElement {}
  const customElements = { get: () => HTMLElement, define() {} };
  const window = { gbSite: { region: "eu", regions: [] } };
  const globals = { window, localStorage, HTMLElement, customElements };
  return runInNewContext(`${code}; ${name}`, globals);
}
const plain = (value) => JSON.parse(JSON.stringify(value));

test("the first time there's no before, then it's what was shown last", () => {
  const { lastShown } = load(news, "news");
  assert.equal(lastShown("place:eu", { id: 12, place: 9 }), null);
  assert.deepEqual(plain(lastShown("place:eu", { id: 12, place: 7 })), { id: 12, place: 9 });
  assert.deepEqual(plain(lastShown("place:eu", { id: 12, place: 7 })), { id: 12, place: 7 });
  assert.equal(lastShown("place:na", { id: 12, place: 3 }), null);
});

test("what can't be remembered isn't news, or it would play on every visit", () => {
  const { lastShown } = load(news, "news", { full: true });
  assert.equal(lastShown("place:eu", { id: 12, place: 9 }), null);
  assert.equal(lastShown("place:eu", { id: 12, place: 7 }), null);
});

test("something stays news for a week", () => {
  const { isNews } = load(news, "news");
  const daysAgo = (days) => new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
  assert.equal(isNews(daysAgo(6)), true);
  assert.equal(isNews(daysAgo(8)), false);
});

test("a new best is a rating at the peak, higher than the last one shown", () => {
  const { newBest } = load(yourRating, "yourRating");
  const peak = (rating) => ({ peak: { rating } });
  assert.equal(newBest(2301, { rating: 2314 }, peak(2314)), true);
  assert.equal(newBest(2301, { rating: 2314 }, peak(2340)), false);
  assert.equal(newBest(2320, { rating: 2314 }, peak(2314)), false);
  assert.equal(newBest(2301, { rating: 2314 }, { peak: null }), false);
  assert.equal(newBest(2301, { rating: 2314 }, null), false);
});
