// The head script (build/head.js): a classic script in every page's <head>, above the stylesheet so
// it runs without waiting for it, and before the page paints. It picks the region and puts it on
// <html data-region>, then leaves it on `window.gbSite` for the page's module (lib/site.ts). It also
// asks for the page's first API reads (lib/early.ts), so they load alongside the page's module, and
// names the page's canonical address for search engines (lib/canonical.ts). So the page doesn't move
// as it loads, it draws the last visit's banners (lib/banners.ts), and marks what the address asks
// for (markAddress) for site.css to keep room for.
import { earlyBanners } from "./lib/banners";
import { canonicalPath, setCanonical } from "./lib/canonical";
import { askEarly, earlyPaths, markAddress } from "./lib/early";
import { createSite } from "./lib/region";

window.gbSite = createSite();
window.gbEarly = askEarly(earlyPaths(location.pathname, location.search, window.gbSite.region));
setCanonical(canonicalPath(location.pathname, location.search, window.gbSite.region));
earlyBanners(window.gbSite);
markAddress(document.documentElement, location.search);
