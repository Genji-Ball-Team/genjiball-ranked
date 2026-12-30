// The records page (records.html): the bests of every accepted match in the region, all time or this
// month, each with its top five; how much was played over the last weeks, and the hosts who hosted the most.
import "@genji-ball-team/ui/bar-chart.js";
import "@genji-ball-team/ui/chip.js";
import "@genji-ball-team/ui/count.js";
import "@genji-ball-team/ui/empty.js";
import "@genji-ball-team/ui/panel.js";
import "@genji-ball-team/ui/segmented.js";
import "@genji-ball-team/ui/stat.js";
import type { Bar, GbBarChart } from "@genji-ball-team/ui/bar-chart.js";
import type { GbCount } from "@genji-ball-team/ui/count.js";
import { slashAcross } from "@genji-ball-team/ui/slash.js";
import type { GbSegmented } from "@genji-ball-team/ui/segmented.js";
import { api, inRegion, matchLink, playerLink } from "../lib/api";
import { count, date, dateTime, num, rating, title } from "../lib/format";
import { byId, html, render, type Html } from "../lib/html";
import { loaded, showError } from "../lib/load";
import { lastShown, playNews } from "../lib/news";
import { site } from "../lib/site";
import { start } from "../shell";
import { defined } from "../lib/defined";

/** A record: its value, who set it, and where (a match, and the round in it, when it has them). */
interface RecordEntry {
  value: number;
  player: { id: number; name: string };
  matchId?: number;
  playedAt?: string;
  round?: number;
}

interface ActivityDay {
  date: string;
  matches: number;
  rounds: number;
  players: number;
}

/** Each record's holders, best first, each player once. */
type RecordLists = Partial<Record<string, RecordEntry[]>>;

/** `GET /api/records`. */
interface Records {
  region: string;
  /** When the records were last counted; null before the first count. */
  updatedAt: string | null;
  records: RecordLists;
  /** The match records again, from this month's matches only. */
  month: { since: string; records: RecordLists };
  activity: {
    days: number;
    matches: number;
    rounds: number;
    players: number;
    perDay: ActivityDay[];
  };
  topHosts: { name: string; matches: number }[];
}

/** The date of the match a record was set in, as a link to it. */
const playedOn = (r: RecordEntry): Html | "" =>
  r.matchId && r.playedAt ? html`<a href="${matchLink(r.matchId)}">${date(r.playedAt)}</a>` : "";

// The records, in the order the page shows them: what it is, the value as shown, and where it was set.
const recordList: {
  key: string;
  label: string;
  show: (r: RecordEntry) => string;
  where: (r: RecordEntry) => Html | string;
}[] = [
  {
    key: "highestRating",
    label: "Highest rating",
    show: (r) => rating(r.value),
    where: (r) => html`after the match of ${playedOn(r)}`,
  },
  { key: "winStreak", label: "Longest win streak", show: (r) => num(r.value), where: () => "" },
  {
    key: "matchWins",
    label: "Most rounds won in a match",
    show: (r) => num(r.value),
    where: playedOn,
  },
  { key: "matchKills", label: "Most kills in a match", show: (r) => num(r.value), where: playedOn },
  {
    key: "roundDeflects",
    label: "Most deflects in a round",
    show: (r) => num(r.value),
    where: (r) => html`round ${r.round}, ${playedOn(r)}`,
  },
  { key: "mostWins", label: "Most rounds won", show: (r) => num(r.value), where: () => "" },
  { key: "mostRounds", label: "Most rounds played", show: (r) => num(r.value), where: () => "" },
];

/** The records broken since this browser last showed them, by key: what each one was. */
type Beaten = Map<string, number>;

/** The records' values, as they're remembered for the next visit. */
const values = (lists: RecordLists): Record<string, number> =>
  Object.fromEntries(
    recordList.flatMap(({ key }) => (lists[key]?.[0] ? [[key, lists[key][0].value]] : [])),
  );

function beaten(before: Record<string, number> | undefined, lists: RecordLists): Beaten {
  const now = Object.entries(values(lists));
  return new Map(
    now.flatMap(([key, value]) => {
      const was = before?.[key];
      return was !== undefined && was < value ? [[key, was]] : [];
    }),
  );
}

/** What was broken, all time and this month (a new month starts its own records). */
function brokenSince(d: Records): { all: Beaten; month: Beaten } {
  const last = lastShown(`records:${site.region}`, {
    all: values(d.records),
    since: d.month.since,
    month: values(d.month.records),
  });
  const month = last?.since === d.month.since ? last.month : undefined;
  return { all: beaten(last?.all, d.records), month: beaten(month, d.month.records) };
}

/** Each broken record counts up from the one before, with a gold slash across its tile. Once. */
function playBroken(box: HTMLElement, broken: Beaten): void {
  for (const count of box.querySelectorAll<GbCount>("gb-count[data-to]")) {
    const tile = count.closest("li");
    if (!tile) continue;
    playNews([tile], () => {
      count.value = Number(count.dataset.to);
      slashAcross(tile, { gold: true });
    });
  }
  broken.clear();
}

/** The records that exist, each as a tile: the record, its value in gold (earned) and who set it, then the next best. */
function recordRows(d: Records, lists: RecordLists, empty: string, broken: Beaten): Html {
  const set = recordList.filter((r) => lists[r.key]?.length);
  if (!set.length)
    return html`<li><gb-empty>${d.updatedAt ? empty : "The records are being counted. Check back in an hour."}</gb-empty></li>`;
  return html`${set.map(({ key, label, show, where }) => {
    const [best, ...rest] = defined(lists[key]);
    const r = defined(best);
    const at = where(r);
    const was = broken.get(key);
    const value =
      was === undefined
        ? show(r)
        : html`<gb-count plain value="${was}" data-to="${r.value}"></gb-count>`;
    return html`<li><span class="what">${label}</span>
      <span class="best"><b class="value num">${value}</b><a class="who" href="${playerLink(r.player.id)}">${r.player.name}</a></span>
      ${at && html`<small class="where">${at}</small>`}
      ${rest.length > 0 && html`<ol class="runners" start="2">${rest.map((o) => html`<li><a href="${playerLink(o.player.id)}">${o.player.name}</a><span class="num">${show(o)}</span></li>`)}</ol>`}</li>`;
  })}`;
}

/** All time or this month, switched in place. The switch shows from the start, and goes if the records have never been counted. */
function periods(d: Records): void {
  const box = byId("records");
  const period = byId<GbSegmented>("period");
  const where = site.label(site.region);
  const broken = brokenSince(d);
  const rows = () =>
    period.value === "month"
      ? recordRows(d, d.month.records, `No records in ${where} this month yet.`, broken.month)
      : recordRows(
          d,
          d.records,
          `No records in ${where} yet: they come with the first matches.`,
          broken.all,
        );
  const play = () => playBroken(box, period.value === "month" ? broken.month : broken.all);
  period.hidden = !d.updatedAt;
  period.value = "all";
  period.addEventListener("change", () => {
    render(box, rows());
    play();
  });
  loaded(box, rows());
  play();
}

const day = (iso: string, long = false): string =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString(
    undefined,
    long
      ? { weekday: "short", month: "short", day: "numeric" }
      : { month: "short", day: "numeric" },
  );

/** Rated rounds a day, oldest first, each bar's tooltip with the day's matches and players too. */
function activityBars(perDay: ActivityDay[]): Bar[] {
  return perDay.map((d, i) => ({
    value: d.rounds,
    label: day(d.date, true),
    text: count(d.rounds, "rated round"),
    detail: `${count(d.matches, "match", "matches")} · ${count(d.players, "player")}`,
    axis: i === perDay.length - 1 ? "Today" : day(d.date),
  }));
}

function activity(a: Records["activity"]): void {
  byId("activity-section").hidden = false;
  byId("activity-title").textContent = `The last ${a.days} days`;
  const stat = (label: string, value: string) => html`<gb-stat label="${label}">${value}</gb-stat>`;
  render(
    byId("activity-figures"),
    html`${stat("Matches", num(a.matches))}${stat("Rated rounds", num(a.rounds))}${stat("Players", num(a.players))}`,
  );
  byId<GbBarChart>("activity").bars = activityBars(a.perDay);
}

function topHosts(hosts: Records["topHosts"]): void {
  byId("hosts-section").hidden = false;
  render(
    byId("hosts"),
    html`${hosts.map(
      (h, i) =>
        html`<li><span class="pos num">${i + 1}</span><b>${h.name}</b><span class="num">${count(h.matches, "match", "matches")}</span></li>`,
    )}`,
  );
}

async function recordsPage(): Promise<void> {
  title(`${site.short(site.region)} records`);
  const box = byId("records");
  try {
    const d = await api<Records>(`records?${inRegion()}`);
    const updated = byId("updated");
    updated.hidden = !d.updatedAt;
    if (d.updatedAt) updated.textContent = `Updated ${dateTime(d.updatedAt)}`;
    periods(d);
    if (d.activity.perDay.length) activity(d.activity);
    if (d.topHosts.length) topHosts(d.topHosts);
  } catch (error) {
    byId("updated").hidden = true;
    byId("period").hidden = true;
    showError(box, error, "records");
  }
}

start("records", recordsPage);
