// The leaderboard (index.html): the region's players by rating, in tier bands, a page at a time, and
// the filter that picks which of them show (lib/board-filter.ts).
import "@genji-ball-team/ui/button.js";
import "@genji-ball-team/ui/chip.js";
import "@genji-ball-team/ui/chip-select.js";
import "@genji-ball-team/ui/delta.js";
import "@genji-ball-team/ui/empty.js";
import "@genji-ball-team/ui/field.js";
import "@genji-ball-team/ui/pager.js";
import "@genji-ball-team/ui/popover.js";
import "@genji-ball-team/ui/segmented.js";
import "@genji-ball-team/ui/count.js";
import type { GbCount } from "@genji-ball-team/ui/count.js";
import { moveRow } from "@genji-ball-team/ui/motion.js";
import type { GbChipSelect } from "@genji-ball-team/ui/chip-select.js";
import { tiers } from "@genji-ball-team/ui/chip.js";
import type { GbPager } from "@genji-ball-team/ui/pager.js";
import type { GbPopover } from "@genji-ball-team/ui/popover.js";
import type { GbSegmented } from "@genji-ball-team/ui/segmented.js";
import { api, inRegion, playerLink } from "../lib/api";
import { boardParams, boardQuery } from "../lib/board-filter";
import { ago, date, num, rating, tierChip, tierName, title, winRate } from "../lib/format";
import { byId, html, raw, render, type Html } from "../lib/html";
import { loaded, pastEnd, showError, within } from "../lib/load";
import { me } from "../lib/me";
import { lastShown, playNews } from "../lib/news";
import { celebrate, lastSeen, markTier, newTier } from "../lib/seen";
import { site } from "../lib/site";
import type { BoardFilter, Leaderboard, PlayerPage, TitleName, Titles } from "../lib/types";
import { start } from "../shell";
import { restOffscreen, rowLooks, titleChip, titleFx } from "../titles";
import { defined, required } from "../lib/defined";

/**
 * The rows, with a band heading wherever the tier changes. A table for screen readers (`tableRoles`):
 * each row reads with its column's name, and a band is a row of one cell across them all.
 */
type Row = Leaderboard["players"][number];

const titledRow = ".entry:has(gb-chip[title-chip])";

// The titles are the Discord bot's to tell. The board doesn't wait longer than this for them.
const titlesWaitMs = 500;

/** The columns, as `.cols` in index.html heads them. */
const columns = 7;

function ladder(players: Row[], titles: Map<number, TitleName>, days: number): Html {
  let band: string | undefined;
  const rows = players.map((p) => {
    let head: Html | "" = "";
    if (p.siteTier?.label !== band) {
      band = p.siteTier?.label;
      const tier = tierName(p.siteTier);
      head = html`<li class="band" role="row"${tier && html` data-tier="${tier}"`}><span role="cell" aria-colspan="${columns}">${
        p.siteTier
          ? html`${tierChip(p.siteTier)}<span class="num">${num(p.siteTier.threshold)}+</span>`
          : "No tier yet"
      }</span></li>`;
    }
    return html`${head}${entry(p, titles.get(p.id), days)}`;
  });
  byId("floor-note").hidden = !players.some((p) => p.rating <= 0);
  return html`${rows}`;
}

/** The rating change over the last days: "new" for a player with no rating back then. */
function change(p: Row): Html {
  return p.change === null
    ? html`<span class="muted">new</span>`
    : html`<gb-delta value="${p.change}"></gb-delta>`;
}

/**
 * A player's row. The whole row is their link: the name's link covers it (`.go`), so the row can be
 * a table row and its figures cells. On a phone, the 7-day change shows under the rating and the
 * rounds and win rate in one line under the name (an inactive player's: that, and their rounds).
 */
function entry(p: Row, titled: TitleName | undefined, days: number): Html {
  const inactive = p.inactiveSince && `Inactive since ${date(p.inactiveSince)}`;
  const look = titled && rowLooks[titled];
  const mine = p.id === me();
  const classes = [
    "entry gb-wash",
    p.rank <= 3 && "top3",
    inactive && "inactive",
    mine && "me",
    look,
  ]
    .filter(Boolean)
    .join(" ");
  const cell = raw('role="cell"');
  // The effect's layer goes last: the columns are counted from the first child.
  return html`<li class="${classes}" role="row"${mine && raw(' id="me"')}${tierName(p.siteTier) && html` data-tier="${tierName(p.siteTier)}"`}>
    <span class="pos num" ${cell}>${p.rank}</span>
    <span class="who" ${cell}><b><a class="go name" href="${playerLink(p.id)}">${p.name}</a>${mine && html`<span class="you">You</span>`}${titled && html` ${titleChip(titled)}`}</b>${
      inactive && html`<small class="inactive-note">${inactive}</small>`
    }<small class="stats">${inactive ? `Inactive · ${num(p.rounds)} rounds` : `${num(p.rounds)} rounds · ${winRate(p.wins, p.rounds)} won`}</small></span>
    <span class="rating num${p.rating > 0 ? "" : " floor"}" ${cell}>${rating(p.rating)}${
      p.change
        ? html`<small class="stats"><gb-delta value="${p.change}"></gb-delta><span class="sr"> in ${days} days</span></small>`
        : ""
    }</span>
    <span class="num" ${cell}>${change(p)}</span>
    <span class="num muted" ${cell}>${num(p.rounds)}</span>
    <span class="num muted" ${cell}>${winRate(p.wins, p.rounds)}</span>
    <span class="muted played" ${cell}>${ago(p.lastPlayedAt)}</span>${look && titleFx(titled, "row")}</li>`;
}

/** The titled players' rows again, for titles that came after the board. */
function addTitles(box: HTMLElement, board: Leaderboard, titles: Map<number, TitleName>): void {
  const rows = [...box.querySelectorAll(".entry")];
  board.players.forEach((p, i) => {
    const row = titles.has(p.id) && rows[i];
    if (row) row.outerHTML = entry(p, titles.get(p.id), board.changeDays).value;
  });
  restOffscreen(box.querySelectorAll(titledRow));
}

/** The board as a table while it has rows; a plain list for a placeholder, an empty board or an error. */
function tableRoles(on: boolean): void {
  const board = byId("board");
  const cols = byId("cols");
  const list = byId("list");
  // The name goes with the role: on the table, else on the list.
  const label = on ? board : list;
  (on ? list : board).removeAttribute("aria-label");
  label.setAttribute("aria-label", "Leaderboard");
  if (on) {
    board.setAttribute("role", "table");
    cols.setAttribute("role", "row");
    cols.removeAttribute("aria-hidden");
    list.setAttribute("role", "rowgroup");
  } else {
    board.removeAttribute("role");
    cols.removeAttribute("role");
    cols.setAttribute("aria-hidden", "true");
    list.removeAttribute("role");
  }
}

/**
 * This browser's player in a place other than the one they last saw: their row is held where it was,
 * with its old place, until the function this returns lets it slide home. From another page of the
 * board it comes from the edge of this one.
 */
function yourMove(box: HTMLElement, players: Row[]): (() => void) | undefined {
  const at = players.findIndex((p) => p.id === me());
  const mine = players[at];
  if (!mine) return;
  const last = lastShown(`place:${site.region}`, { id: mine.id, place: mine.rank });
  if (last?.id !== mine.id || !Number.isInteger(last.place)) return;
  const from = Math.max(0, Math.min(players.length - 1, at + last.place - mine.rank));
  const rows = [...box.querySelectorAll(".entry")];
  const row = rows[at];
  const go = moveRow(rows, from, at);
  if (!row || !go) return;
  const place = required(row.querySelector(".pos"));
  render(place, html`<gb-count plain value="${last.place}"></gb-count>`);
  return () =>
    // Any row that moves: with its old place below the screen, it comes up from there.
    playNews(rows.slice(Math.min(from, at), Math.max(from, at) + 1), () => {
      go();
      required(place.querySelector<GbCount>("gb-count")).value = mine.rank;
    });
}

/** "Jump to me": the remembered player's row, on the full board's page it's on. A tier they reached since they last looked shows here first: it's over once this resolves. */
async function jumpToMe(pageSize: number): Promise<void> {
  const id = me();
  if (id === null) return;
  const button = byId("jump");
  // Their page answers with their rank: the board's page follows from it. Off the board, no button.
  const r = await api<PlayerPage>(`players/${id}?${inRegion()}`).then(
    (p) => p.player.rating,
    () => null,
  );
  if (!r || me() !== id) return;
  const seen = lastSeen(site.region, id);
  const celebrated = newTier(seen, r)
    ? celebrate(site.region, seen, r).catch(() => undefined)
    : undefined;
  if (!celebrated) markTier(site.region, id, r);
  const { rank } = r;
  if (!rank) return celebrated;
  button.hidden = false;
  button.addEventListener("click", () => {
    const row = document.getElementById("me");
    if (row) return row.scrollIntoView({ block: "center", behavior: "smooth" });
    location.href = `?${inRegion()}&page=${Math.ceil(rank / pageSize)}#me`;
  });
  await celebrated;
}

/** The tier options, best first as on the board, then the players below the first tier. */
const tierOptions = [...tiers]
  .reverse()
  .map((t) => ({ value: t, label: defined(t[0]).toUpperCase() + t.slice(1) }));
const noTier = { value: "none", label: "No tier" };

/** A set part of the filter, as a removable pill: what it's about, what it's set to, and the parameters it clears. */
interface Part {
  name: string;
  value: string;
  clears: string[];
}

function setParts(filter: BoardFilter): Part[] {
  const { tiers: picked, played, rounds, min, max } = filter;
  const parts: Part[] = [];
  if (picked.length) {
    // Best first, as the board and the chips show them.
    const names = [...tierOptions, noTier]
      .filter((t) => picked.includes(t.value))
      .map((t) => t.label);
    parts.push({ name: "Tier", value: names.join(", "), clears: ["tier"] });
  }
  if (played !== null)
    parts.push({ name: "Played", value: `last ${played} days`, clears: ["played", "active"] });
  if (rounds !== null) parts.push({ name: "Rounds", value: `${num(rounds)}+`, clears: ["rounds"] });
  if (min !== null || max !== null) {
    const range =
      min !== null && max !== null
        ? `${num(min)}–${num(max)}`
        : min !== null
          ? `${num(min)}+`
          : `up to ${num(required(max))}`;
    parts.push({ name: "Rating", value: range, clears: ["min", "max"] });
  }
  return parts;
}

/** The filter's controls, count and pills, as the board's answer says the filter is. */
function showFilter(filter: BoardFilter, matched: number | null): void {
  byId<GbChipSelect>("filter-tier").values = filter.tiers;
  byId<GbSegmented>("filter-played").value = filter.played === null ? "" : String(filter.played);
  for (const name of ["rounds", "min", "max"] as const) {
    const input = byId<HTMLInputElement>(`filter-${name}`);
    // Not while it's being typed in: the answer is to an older value.
    if (document.activeElement !== input)
      input.value = filter[name] === null ? "" : String(filter[name]);
  }
  const parts = setParts(filter);
  const count = byId("filter-count");
  count.textContent = String(parts.length);
  count.hidden = !parts.length;
  byId("filter-open").setAttribute(
    "aria-label",
    parts.length ? `Filter, ${parts.length} set` : "Filter",
  );
  render(
    byId("filter-pills"),
    html`${parts.map(
      (p) =>
        html`<button type="button" class="filter-pill" data-clears="${p.clears.join(",")}" aria-label="Remove filter: ${p.name} ${p.value}">${p.name} <b>${p.value}</b><span class="x" aria-hidden="true">✕</span></button>`,
    )}${parts.length > 1 ? html`<button type="button" class="filter-pill-clear" data-clears="${boardParams.join(",")}">Clear all</button>` : ""}`,
  );
  const line = byId("matched");
  line.hidden = matched === null;
  line.textContent =
    matched === null ? "" : `${num(matched)} ${matched === 1 ? "player" : "players"}`;
}

/** The filter as the controls are set, in the order the API echoes it (`none`, then the tiers lowest first). */
function controlsQuery(): URLSearchParams {
  const query = new URLSearchParams();
  const picked = byId<GbChipSelect>("filter-tier").values;
  const tierParam = [noTier.value, ...tiers].filter((t) => picked.includes(t)).join(",");
  if (tierParam) query.set("tier", tierParam);
  const played = byId<GbSegmented>("filter-played").value;
  if (played) query.set("played", played);
  for (const name of ["rounds", "min", "max"] as const) {
    // What the API wouldn't take (a fraction, rounds below 1) is left out rather than failing the board.
    const typed = byId<HTMLInputElement>(`filter-${name}`).value.trim();
    const value = Math.trunc(Number(typed));
    if (typed !== "" && Number.isFinite(value) && (name !== "rounds" || value >= 1))
      query.set(name, String(value));
  }
  return query;
}

async function leaderboardPage(): Promise<void> {
  const box = byId("list");
  // The site's own address keeps the title in the HTML, in a search too.
  if (site.asked) title(`${site.short(site.region)} leaderboard`);
  // No titles when the site can't say: the board shows without them.
  const titles = api<Titles>(`titles?${inRegion()}`).then(
    (t) => new Map(t.titles.map((p) => [p.id, p.title])),
    () => new Map<number, TitleName>(),
  );
  render(
    byId("filter-tier"),
    html`${[...tierOptions, noTier].map((t) => html`<button value="${t.value}"${t === noTier ? "" : html` tier="${t.value}"`}>${t.label}</button>`)}`,
  );

  let asked = 0;
  // The first board shown scrolls to #me and sets up "Jump to me", whichever request it answered.
  let answered = false;
  async function show(search: string): Promise<void> {
    const query = new URLSearchParams(search);
    const page = Math.max(1, Number(query.get("page")) || 1);
    const filter = boardQuery(query);
    const mine = ++asked;
    box.setAttribute("aria-busy", "true");
    try {
      const board = await api<Leaderboard>(`leaderboard?${inRegion()}&page=${page}${filter}`);
      const titled = await within(titles, titlesWaitMs);
      // A later change asked again: its answer is the one to show. Checked after every wait.
      if (mine !== asked) return;
      tableRoles(board.players.length > 0);
      loaded(
        box,
        board.players.length
          ? ladder(board.players, titled ?? new Map<number, TitleName>(), board.changeDays)
          : page > 1
            ? pastEnd(page, `?${inRegion()}${filter}`)
            : html`<li><gb-empty>${
                board.matched === null
                  ? "No one has enough rated rounds for the leaderboard yet."
                  : "No players match this filter."
              }</gb-empty></li>`,
      );
      restOffscreen(box.querySelectorAll(titledRow));
      if (!titled) void titles.then((late) => mine === asked && addTitles(box, board, late));
      showFilter(board.filter, board.matched);
      byId("change-days").textContent = `${board.changeDays} days`;
      const pager = byId<GbPager>("pager");
      pager.setAttribute("href", `?${inRegion()}${filter}&page={page}`);
      pager.toggleAttribute("more", board.hasMore);
      // "Page 2 of 28": from how many the filter picks, or the whole board's count. That count is the
      // rating writes' (a minute behind at most), so the pages go at least as far as `hasMore` says.
      const players = board.matched ?? board.total;
      pager.pages =
        players === null || !board.players.length
          ? 0
          : Math.max(Math.ceil(players / board.pageSize), board.hasMore ? page + 1 : page);
      pager.page = page;
      pager.hidden = page === 1 && !board.hasMore;
      if (!answered) {
        answered = true;
        if (location.hash === "#me")
          document.getElementById("me")?.scrollIntoView({ block: "center" });
        // Only on the whole board: a filter changes who is around them.
        const move = board.matched === null ? yourMove(box, board.players) : undefined;
        void jumpToMe(board.pageSize).finally(move);
      }
    } catch (error) {
      if (mine !== asked) return;
      tableRoles(false);
      showError(box, error, "leaderboard");
    }
  }

  /** Shows the board for `query`'s filter from its first page, and puts it in the address. */
  function apply(query: URLSearchParams): void {
    const search = `?${inRegion()}${boardQuery(query)}`;
    history.replaceState(history.state, "", search);
    void show(search);
  }

  const form = byId<HTMLFormElement>("filter");
  form.addEventListener("submit", (event) => event.preventDefault());
  // A chip or a segment is picked at once; a number once it's typed (on Enter or leaving the box).
  form.addEventListener("change", () => apply(controlsQuery()));
  byId("filter-clear").addEventListener("click", () => apply(new URLSearchParams()));
  // Every change applies at once: Done only closes the box (a number being typed applies as it loses focus).
  byId("filter-done").addEventListener("click", () => byId<GbPopover>("filter-popover").hide());
  byId("filter-pills").addEventListener("click", (event) => {
    const pill =
      event.target instanceof Element ? event.target.closest<HTMLElement>("[data-clears]") : null;
    if (!pill) return;
    const query = new URLSearchParams(location.search);
    for (const name of defined(pill.dataset.clears).split(",")) query.delete(name);
    apply(query);
    byId("filter-open").focus();
  });

  await show(location.search);
}

start("leaderboard", leaderboardPage);
