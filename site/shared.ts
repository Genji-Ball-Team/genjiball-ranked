// What most pages use, for every page to import: through shell.ts, and in what loads later
// (share-sheet.ts, moments.ts). The build puts modules in one file when the same pages need them, and
// nearly every page's own mix of these made 13 to 22 small files. Together they're one, which
// compresses better and is in the cache from the first page on.
import "@genji-ball-team/ui/button.js";
import "@genji-ball-team/ui/chip.js";
import "@genji-ball-team/ui/count.js";
import "@genji-ball-team/ui/delta.js";
import "@genji-ball-team/ui/empty.js";
import "@genji-ball-team/ui/icon.js";
import "@genji-ball-team/ui/motion.js";
import "@genji-ball-team/ui/nav.js";
import "@genji-ball-team/ui/panel.js";
import "@genji-ball-team/ui/search.js";
import "@genji-ball-team/ui/segmented.js";
import "@genji-ball-team/ui/skeleton.js";
import "@genji-ball-team/ui/slash.js";
import "./lib/api";
import "./lib/duels";
import "./lib/format";
import "./lib/html";
import "./lib/load";
import "./lib/me";
import "./lib/news";
