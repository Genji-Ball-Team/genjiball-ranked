/* global URL, URLSearchParams, setTimeout */
// Run the head script and the banners (site/head.ts and site/lib/banners.ts, bundled here as the
// build does) with a stubbed page: the ratings banner follows the region the page shows, also one a
// match page takes after /api/server answered, and a later visit draws the last banners before it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { buildSync } from "esbuild";

const bundle = (file, options = {}) =>
  buildSync({
    entryPoints: [fileURLToPath(new URL(file, import.meta.url))],
    bundle: true,
    format: "iife",
    write: false,
    ...options,
  }).outputFiles[0].text;
const head = bundle("../site/head.ts");
const banners = bundle("../site/lib/banners.ts", { globalName: "banners" });
const regions = [
  { id: "eu", label: "Europe" },
  { id: "na", label: "North America" },
];

// The body's paragraphs, top first, as `class: text`; `early()`, the head script's banners on <html>.
function page(server, stored = {}) {
  const body = [];
  const storage = new Map(
    Object.entries(stored).map(([key, value]) => [key, JSON.stringify(value)]),
  );
  const style = new Map();
  const element = () => {
    const p = {
      className: "",
      textContent: "",
      remove: () => body.splice(body.indexOf(p), 1),
      after: (next) => body.splice(body.indexOf(p) + 1, 0, next),
    };
    return p;
  };
  const document = {
    documentElement: {
      dataset: {},
      style: { setProperty: (name, value) => style.set(name, value) },
    },
    addEventListener() {},
    querySelector: (selector) => body.find((p) => selector === `body > .${p.className}`) ?? null,
    createElement: element,
    body: { prepend: (p) => body.unshift(p) },
  };
  const context = {
    URL,
    URLSearchParams,
    Intl: { DateTimeFormat: () => ({ resolvedOptions: () => ({ timeZone: "Europe/Amsterdam" }) }) },
    localStorage: {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value),
    },
    location: {
      pathname: "/match",
      search: "?region=eu",
      href: "https://example.com/match?region=eu",
      replace() {},
    },
    document,
    fetch: async () => ({ ok: true, json: async () => ({ regions, ...server }) }),
  };
  const site = runInNewContext(
    `var window = globalThis;\n${head}\n${banners}\nbanners.showBanners(window.gbSite);\nwindow.gbSite;`,
    context,
  );
  const early = () =>
    (document.documentElement.dataset.banners ?? "")
      .split(" ")
      .filter(Boolean)
      .map((name) => `${name}: ${style.get(`--${name}-banner`)}`);
  return {
    site,
    shown: () => body.map((p) => `${p.className}: ${p.textContent}`),
    early,
    stored: (key) => JSON.parse(storage.get(key) ?? "null"),
  };
}

const settle = async (site) => {
  await site.server;
  await new Promise((resolve) => setTimeout(resolve));
};

test("the ratings banner follows a match page's own region, under the test server's", async () => {
  const { site, shown } = page({ ratingsUpdating: ["na"], testServer: true });
  site.own = true;
  await settle(site);
  assert.deepEqual(shown(), ["test-banner: Test server: ratings here aren't real."]);
  site.use("na");
  assert.deepEqual(shown(), [
    "test-banner: Test server: ratings here aren't real.",
    "updating-banner: North America ratings are being recalculated. Some numbers may not match until it's done.",
  ]);
  site.use("eu");
  assert.deepEqual(shown(), ["test-banner: Test server: ratings here aren't real."]);
});

test("a region the page took before /api/server answered gets its banner once it does", async () => {
  const { site, shown } = page({ ratingsUpdating: ["na"] });
  site.own = true;
  site.use("na");
  assert.deepEqual(shown(), []);
  await settle(site);
  assert.deepEqual(shown(), [
    "updating-banner: North America ratings are being recalculated. Some numbers may not match until it's done.",
  ]);
});

test("a later visit draws the last visit's banners from the head script, then the real ones replace them", async () => {
  const { site, shown, early } = page(
    { ratingsUpdating: [], testServer: true },
    { regions, banners: { testServer: true, ratingsUpdating: ["eu"] } },
  );
  assert.deepEqual(early(), [
    'test: "Test server: ratings here aren\'t real."',
    'updating: "Europe ratings are being recalculated. Some numbers may not match until it\'s done."',
  ]);
  assert.deepEqual(shown(), []);
  await settle(site);
  // The recompute is over: only the test server's, now a real banner.
  assert.deepEqual(early(), []);
  assert.deepEqual(shown(), ["test-banner: Test server: ratings here aren't real."]);
});

test("the flags are kept for the next visit, and a first visit draws none early", async () => {
  const { site, early, stored } = page({ ratingsUpdating: ["na"], testServer: false });
  assert.deepEqual(early(), []);
  await settle(site);
  assert.deepEqual(stored("banners"), { testServer: false, ratingsUpdating: ["na"] });
});

test("before /api/server answers, the early ratings banner follows the region the page takes", async () => {
  const { site, early } = page(
    { ratingsUpdating: ["na"] },
    { regions, banners: { testServer: false, ratingsUpdating: ["na"] } },
  );
  site.own = true;
  assert.deepEqual(early(), []);
  site.show("na");
  assert.deepEqual(early(), [
    'updating: "North America ratings are being recalculated. Some numbers may not match until it\'s done."',
  ]);
  await settle(site);
});
