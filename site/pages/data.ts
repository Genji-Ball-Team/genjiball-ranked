// Use the data (data.html): the public API (docs/api.md, "Site") for anyone building their own tools.
// The endpoints and examples are in the built page (lib/data-docs.ts); drawn again here, the endpoints
// link to live answers in this page's region, with ids from the newest match; the
// leaderboard downloads as a CSV, read page by page from the same API the site uses.
import "@genji-ball-team/ui/button.js";
import { api, inRegion } from "../lib/api";
import { csvCell } from "../lib/csv";
import { endpointList, examples, type Ids } from "../lib/data-docs";
import { byId, render } from "../lib/html";
import { site } from "../lib/site";
import type { Leaderboard } from "../lib/types";
import { start } from "../shell";

function drawEndpoints(ids: Ids): void {
  render(byId("endpoints"), endpointList(ids, site.region));
}

/** The newest match's id and its top two players, for the links that need an id. */
async function sampleIds(): Promise<Ids> {
  const res = await fetch(`/api/recent?limit=1&${inRegion()}`);
  showCaching(res.headers.get("Cache-Control"));
  if (!res.ok) return {};
  const { matches } = (await res.json()) as {
    matches: { id: number; players: { id: number }[] }[];
  };
  const match = matches[0];
  return match
    ? {
        match: match.id,
        player: match.players[0]?.id,
        rival: match.players[1]?.id,
      }
    : {};
}

function showCaching(header: string | null): void {
  const seconds = Number(/max-age=(\d+)/.exec(header ?? "")?.[1]);
  if (!seconds) return;
  const time =
    seconds % 60 === 0
      ? `${seconds / 60} minute${seconds === 60 ? "" : "s"}`
      : `${seconds} seconds`;
  byId("caching").textContent =
    `Answers are cached for ${time === "1 minute" ? "a minute" : time}: asking again sooner gets the same answer.`;
}

const csvColumns = [
  "rank",
  "id",
  "name",
  "rating",
  "rounds",
  "wins",
  "tier",
  "lastPlayedAt",
  "inactiveSince",
] as const;

async function downloadCsv(
  button: HTMLElement & { disabled: boolean },
): Promise<void> {
  const state = byId("csv-state");
  button.disabled = true;
  const lines = [csvColumns.join(",")];
  try {
    for (let page = 1; ; page++) {
      state.textContent = `Reading page ${page}…`;
      const board = await api<Leaderboard>(
        `leaderboard?page=${page}&${inRegion()}`,
      );
      for (const p of board.players) {
        const row = {
          ...p,
          rating: Math.round(p.rating),
          tier: p.tier?.label ?? null,
        };
        lines.push(csvColumns.map((c) => csvCell(row[c])).join(","));
      }
      if (!board.hasMore) break;
    }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(
      new Blob([lines.join("\r\n") + "\r\n"], { type: "text/csv" }),
    );
    a.download = `genjiball-${site.region}-leaderboard-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    state.textContent = `${lines.length - 1} players, ${site.label(site.region)}.`;
  } catch (error) {
    console.error("leaderboard csv", error);
    state.textContent = "Couldn't read the leaderboard. Try again.";
  } finally {
    button.disabled = false;
  }
}

async function dataPage(): Promise<void> {
  const button = byId<HTMLElement & { disabled: boolean }>("csv");
  button.addEventListener("click", () => void downloadCsv(button));
  drawEndpoints({});
  render(byId("examples"), examples(`${location.origin}/api`, site.region));
  try {
    drawEndpoints(await sampleIds());
  } catch {
    // No sample: the endpoints that need an id stay without a link.
  }
}

start("data", dataPage);
