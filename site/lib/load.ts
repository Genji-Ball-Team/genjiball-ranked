// Lists that load after the page opens: placeholder rows until the answer, then the answer, or a line
// saying what went wrong.
import "@genji-ball-team/ui/empty.js";
import { enter } from "@genji-ball-team/ui/motion.js";
import { NotFound } from "./api";
import { html, render, type Html } from "./html";

/** Whether this page was opened with Back or Forward: it has been seen already. */
const cameBack = (): boolean =>
  performance
    .getEntriesByType("navigation")
    .some((entry) => (entry as PerformanceNavigationTiming).type === "back_forward");

/** What `answer` gives, or null when it takes longer than `ms`. */
export const within = <T>(answer: Promise<T>, ms: number): Promise<T | null> =>
  Promise.race([answer, new Promise<null>((resolve) => setTimeout(() => resolve(null), ms))]);

/** Puts what loaded in `box`, in place of its placeholder rows. */
export function loaded(box: HTMLElement, content: Html): void {
  // Placeholder rows wait a moment before they show, so a quick answer never replaced any.
  const placeholder = box.querySelector("gb-skeleton");
  const replacing = placeholder !== null && getComputedStyle(placeholder).visibility === "visible";
  render(box, content);
  // The first time only: not on every later answer, nor on a page gone back to.
  if (box.hasAttribute("data-loading") && !cameBack()) enter(box, { replacing });
  box.removeAttribute("aria-busy");
  box.removeAttribute("data-loading");
}

/** A list's row for a page past its end (`?page=` too high), with a link back to its first page. */
export const pastEnd = (page: number, first: string): Html =>
  html`<li><gb-empty>There's no page ${page}.<a slot="action" href="${first}">Back to page 1</a></gb-empty></li>`;

/** Says in `box` that `what` ("leaderboard", "player") didn't load, or doesn't exist. */
export function showError(box: HTMLElement, error: unknown, what: string): void {
  const line =
    error instanceof NotFound
      ? html`There's no ${what} with this link. Find players on the <a href="/">leaderboard</a>.`
      : html`The ${what} didn't load. Reload the page to try again.`;
  loaded(
    box,
    box.tagName === "OL" || box.tagName === "UL"
      ? html`<li class="empty">${line}</li>`
      : html`<gb-empty><span>${line}</span></gb-empty>`,
  );
}
