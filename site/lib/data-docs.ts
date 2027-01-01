// The /data page's endpoint list and examples (pages/data.ts). No DOM and no page state: the build
// renders them into data.html (scripts/build-site.mjs), so they're there from the first paint, and the
// page draws them again with its own region, address and a newest match's ids.
import { html, type Html } from "./html";

export interface Ids {
  match?: number;
  player?: number;
  rival?: number;
}

interface Endpoint {
  /** The live answer's path, or undefined when it needs an id there isn't one for. */
  path: (ids: Ids, region: string) => string | undefined;
  label: string;
  what: string;
}

const inRegion = (region: string): string => `region=${encodeURIComponent(region)}`;

const endpoints: Endpoint[] = [
  {
    label: "leaderboard?page=1",
    path: (_, region) => `leaderboard?page=1&${inRegion(region)}`,
    what: "The board a page at a time, with each player's tier and change this week.",
  },
  {
    label: "players?search=",
    path: (_, region) => `players?search=gen&${inRegion(region)}`,
    what: "Players whose name or an old name contains the text.",
  },
  {
    label: "players/:id",
    path: (ids, region) => (ids.player ? `players/${ids.player}?${inRegion(region)}` : undefined),
    what: "A player's rating, newest matches and rivals.",
  },
  {
    label: "players/:id/history",
    path: (ids, region) =>
      ids.player ? `players/${ids.player}/history?${inRegion(region)}` : undefined,
    what: "Their rating after each match, peak, streaks and form.",
  },
  {
    label: "head-to-head?a=&b=",
    path: (ids, region) =>
      ids.player && ids.rival
        ? `head-to-head?a=${ids.player}&b=${ids.rival}&${inRegion(region)}`
        : undefined,
    what: "Two players' rounds and kills against each other.",
  },
  {
    label: "recent",
    path: (_, region) => `recent?${inRegion(region)}`,
    what: "The newest matches with their places.",
  },
  {
    label: "matches/:id",
    path: (ids) => (ids.match ? `matches/${ids.match}` : undefined),
    what: "One match, round by round, with every player's stats.",
  },
  {
    label: "matches?after=",
    path: (_, region) => `matches?after=0&${inRegion(region)}`,
    what: "The match feed: every match that changed after a cursor, oldest first.",
  },
  {
    label: "records",
    path: (_, region) => `records?${inRegion(region)}`,
    what: "The records, recent activity and the top hosts.",
  },
  {
    label: "lobbies",
    path: (_, region) => `lobbies?${inRegion(region)}`,
    what: "The ranked lobbies open now.",
  },
  {
    label: "tourneys",
    path: (_, region) => `tourneys?${inRegion(region)}`,
    what: "Upcoming and past tourneys with their standings.",
  },
  {
    label: "rules",
    path: () => "rules",
    what: "The tiers and how far a match can move a rating.",
  },
];

/** The endpoints, each linking to its live answer in `region` when it can. */
export function endpointList(ids: Ids, region: string): Html {
  const rows = endpoints.map((e) => {
    const path = e.path(ids, region);
    const name = html`<code>/api/${e.label}</code>`;
    return html`<dt>
        ${path ? html`<a href="/api/${path}" target="_blank" rel="noopener">${name}</a>` : name}
      </dt>
      <dd>${e.what}</dd>`;
  });
  return html`${rows}`;
}

function code(title: string, source: string): Html {
  return html`<figure class="example">
    <figcaption>${title}</figcaption>
    <pre><code>${source}</code></pre>
  </figure>`;
}

/** The examples, calling the API at `base` ("https://ranked.genjiball.us/api") in `region`. */
export function examples(base: string, region: string): Html {
  return html`${code(
    "The top 10",
    `const res = await fetch("${base}/leaderboard?region=${region}");
const { players } = await res.json();
for (const p of players.slice(0, 10)) console.log(p.rank, p.name, p.rating);`,
  )}${code(
    "Every match, then only the new ones",
    `let cursor = 0; // keep it, and start from it next time
for (;;) {
  const res = await fetch(\`${base}/matches?after=\${cursor}&limit=20&region=${region}\`);
  const feed = await res.json();
  for (const match of feed.matches) save(match); // match.removed: take it down
  cursor = feed.cursor;
  if (!feed.hasMore) break;
}`,
  )}`;
}
