// Banners above the header, from /api/server: on the test server, so its ratings aren't taken for
// the real ones, and while this region's ratings are being recomputed (docs/rating.md, "Ratings in
// the database"). The test server's stays on top. Kept apart from the shell so a Node test can run it.
//
// /api/server answers after the page has painted, and a banner then would push the page down. So the
// head script draws the last visit's banners first (earlyBanners): their text in custom properties on
// <html>, drawn by site.css before the header. Once /api/server answers, the real ones take over.
import type { BannerFlags, Site } from "./region";
import { required } from "./defined";

/** Each banner's text, or null for none. */
function texts(flags: BannerFlags, site: Site): { test: string | null; updating: string | null } {
  return {
    test: flags.testServer ? "Test server: ratings here aren't real." : null,
    updating: flags.ratingsUpdating.includes(site.region)
      ? `${site.label(site.region)} ratings are being recalculated. Some numbers may not match until it's done.`
      : null,
  };
}

/** The head script's banners: the last visit's flags, on `<html data-banners>` for site.css. */
export function earlyBanners(site: Site): void {
  const root = document.documentElement;
  const shown = site.flags ? texts(site.flags, site) : { test: null, updating: null };
  const names: string[] = [];
  for (const [name, text] of Object.entries(shown)) {
    if (text === null) continue;
    names.push(name);
    // A JSON string is a CSS string too, for text like this.
    root.style.setProperty(`--${name}-banner`, JSON.stringify(text));
  }
  if (names.length) root.dataset["banners"] = names.join(" ");
  else delete root.dataset["banners"];
}

function banner(className: string, text: string | null): void {
  let p = document.querySelector(`body > .${className}`);
  if (text === null) return p?.remove();
  if (!p) {
    p = document.createElement("p");
    p.className = className;
    const test = document.querySelector("body > .test-banner");
    if (test) test.after(p);
    else document.body.prepend(p);
  }
  p.textContent = text;
}

/** Shows the banners once /api/server answers, and keeps the ratings one on the page's region. */
export function showBanners(site: Site): void {
  let answered = false;
  const draw = (): void => {
    // Until /api/server answers, the early banners follow the region the page shows.
    if (!answered) return earlyBanners(site);
    const shown = texts(required(site.flags), site);
    banner("updating-banner", shown.updating);
    banner("test-banner", shown.test);
    // In the same frame as the real ones, so the page doesn't move when they swap.
    delete document.documentElement.dataset["banners"];
  };
  site.watch(draw);
  site.server
    .then(() => {
      answered = true;
      draw();
    })
    .catch(() => {});
}
