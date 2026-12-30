// The live lobbies page (live.html): the ranked lobbies open in the region right now, asked again
// every few seconds while the page is in view.
import "@genji-ball-team/ui/chip.js";
import "@genji-ball-team/ui/empty.js";
import { rearrange, rollOver } from "@genji-ball-team/ui/motion.js";
import { api, inRegion } from "../lib/api";
import { plural, title } from "../lib/format";
import { byId, html, render, type Html } from "../lib/html";
import { loaded, showError } from "../lib/load";
import { site } from "../lib/site";
import { start } from "../shell";
import { defined } from "../lib/defined";

/** A lobby of `GET /api/lobbies`. */
interface Lobby {
  /** The lobby's own name, when the host gave it one. */
  name: string | null;
  hostName: string;
  tourney: boolean;
  players: number;
  /** The players' names, in the order they joined; null from a host tool that doesn't send them. */
  names: string[] | null;
  openedAt: string;
}

// How often the list asks again: the API's `lobbiesCacheSeconds`, so every ask can be a fresh answer.
const lobbiesRefreshMs = 15000;

/** "12 min", "1 h 5 min": how long a lobby has been open. */
function openFor(iso: string): string {
  const minutes = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 60000));
  if (minutes < 1) return "<1 min";
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ""}`;
}

/** What a lobby's row says. The list is a live region: its times aren't read out as they pass. */
function lobbyParts(l: Lobby): Html {
  return html`<span class="dot" aria-hidden="true"></span>
    <span class="what"><b>${l.name ?? `${l.hostName}'s lobby`}</b><small>Hosted by ${l.hostName}</small>
      ${l.names && l.names.length > 0 && html`<small class="names">${l.names.map((name, i) => html`${i ? ", " : ""}<span>${name}</span>`)}</small>`}</span>
    ${l.tourney && html`<gb-chip title="A tourney lobby: counts more on the leaderboard">Tourney</gb-chip>`}
    <span class="figure"><b class="num players">${l.players}</b><small>${plural(l.players, "player")}</small></span>
    <span class="figure"><b class="num" data-opened="${l.openedAt}" aria-live="off">${openFor(l.openedAt)}</b><small>open</small></span>`;
}

/** Brings the "open" times up to date in place, touching only the ones that changed. */
function updateTimes(box: HTMLElement): void {
  for (const time of box.querySelectorAll<HTMLElement>("[data-opened]")) {
    const text = openFor(defined(time.dataset.opened));
    if (time.textContent !== text) time.textContent = text;
  }
}

function lobbyRows(lobbies: Lobby[]): Html {
  if (lobbies.length) return html`${lobbies.map((l) => html`<li>${lobbyParts(l)}</li>`)}`;
  return html`<li><gb-empty>No ranked lobby is open in ${site.label(site.region)} right now.<a slot="action" href="https://discord.gg/sv9VVjh5pT">Ask on the Discord when the next one opens, or how to host</a></gb-empty></li>`;
}

/** The same lobby in two answers: a host has one open at a time. */
const lobbyKey = (l: Lobby): string => `${l.hostName} ${l.openedAt}`;

/** Brings a lobby's row up to date: its count rolls over, and who joined fades in. */
function updateRow(row: Element, before: Lobby, now: Lobby): void {
  if (JSON.stringify(before) === JSON.stringify(now)) return;
  render(row, lobbyParts(now));
  const count = row.querySelector(".players");
  if (count && before.players !== now.players) rollOver(count, now.players > before.players);
  const joined = now.names?.map((name) => !before.names?.includes(name)) ?? [];
  if (before.names)
    row.querySelectorAll(".names span").forEach((name, i) => joined[i] && rollOver(name, true));
}

/** The list from one answer to the next: a lobby that stays keeps its row, and the rows make room. */
function updateRows(box: HTMLElement, before: Lobby[], now: Lobby[]): void {
  const rows = new Map(before.map((l, i) => [lobbyKey(l), { row: box.children[i], was: l }]));
  const kept = new Set(now.map(lobbyKey));
  rearrange(box, () => {
    for (const [key, { row }] of rows) if (!kept.has(key)) row?.remove();
    let at = box.firstElementChild;
    for (const lobby of now) {
      const old = rows.get(lobbyKey(lobby));
      if (old?.row) updateRow(old.row, old.was, lobby);
      const row = old?.row ?? document.createElement("li");
      if (!old?.row) render(row, lobbyParts(lobby));
      if (row === at) at = row.nextElementSibling;
      else box.insertBefore(row, at);
    }
  });
}

async function livePage(): Promise<void> {
  const short = site.short(site.region);
  title(`${short} live lobbies`);
  const box = byId("lobbies");
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Each ask is numbered: an answer that comes back after a newer ask started is dropped, and only
  // the newest ask sets the next timer, so there's never more than one.
  let asked = 0;
  // What the list shows. It's a live region, so only what changed is touched, not all of it on every ask.
  let shown: Lobby[] | "error" | undefined;
  const refresh = async (): Promise<void> => {
    clearTimeout(timer);
    const ask = ++asked;
    try {
      const { lobbies } = await api<{ lobbies: Lobby[] }>(`lobbies?${inRegion()}`);
      if (ask !== asked) return;
      // The count in the tab's title, to see from another tab when a lobby opens.
      title(`${lobbies.length ? `(${lobbies.length}) ` : ""}${short} live lobbies`);
      if (Array.isArray(shown) && shown.length && lobbies.length) {
        updateRows(box, shown, lobbies);
        updateTimes(box);
      } else if (!Array.isArray(shown) || shown.length || lobbies.length)
        loaded(box, lobbyRows(lobbies));
      shown = lobbies;
      byId("checked").textContent =
        `Checked ${new Date().toLocaleTimeString(undefined, { timeStyle: "short" })}.`;
    } catch (error) {
      if (ask !== asked) return;
      if (shown !== "error") showError(box, error, "lobby list");
      shown = "error";
    }
    // Only while the page is in view: a background tab doesn't ask.
    if (!document.hidden) timer = setTimeout(() => void refresh(), lobbiesRefreshMs);
  };
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) void refresh();
    else clearTimeout(timer);
  });
  await refresh();
}

start("live", livePage);
