// Titles (/api/titles): God and Demigod, the 1v1 tourney's winners. They keep their real place on the
// leaderboard; their row and profile stand out instead (site.css, "Titles"). God is light: a white rim
// running round the row, a glowing place, sparkles and motes. Demigod is dark red: on the leaderboard
// only its chip (the row keeps its tier's look), and on the profile a red rim and red mist.
import "@genji-ball-team/ui/chip.js";
import { html, raw, type Html } from "./lib/html";
import type { TitleName } from "./lib/types";

/** The class that gives a profile the title's look. */
export const titleLooks: Record<TitleName, string> = { God: "god", Demigod: "demi" };

/** The class that gives a leaderboard row the title's look, null for none: a Demigod row shows only its chip. */
export const rowLooks: Record<TitleName, string | null> = { God: "god", Demigod: null };

/** The seal on a titled profile: what the title is, and what it was won with. */
export const titleSeals: Record<TitleName, [string, string]> = {
  God: ["Reigning God", "1v1 champion"],
  Demigod: ["Demigod", "1v1 top 4"],
};

export const titleChip = (title: TitleName): Html =>
  html`<gb-chip title-chip="${title === "God" ? "god" : "demigod"}">${title}</gb-chip>`;

/** A title's effect, as markup, for the end of a leaderboard row or a profile: its rim, then its background. */
export const titleFx = (title: TitleName, where: "row" | "profile"): Html =>
  html`<span class="rim" aria-hidden="true"></span><span class="fx" aria-hidden="true">${raw(titleBits(title, where))}</span>`;

let seen: IntersectionObserver | undefined;

/**
 * Stops the effects of `titled` (a row or profile with a title chip) while it's off screen: unlike a
 * transform, a light sweeping over text or a chip repaints on every frame, also where nobody sees it.
 * Each call is for all of the page's, so what an earlier one watched is let go.
 */
export function restOffscreen(titled: Iterable<Element>): void {
  seen?.disconnect();
  seen = new IntersectionObserver((entries) => {
    for (const { target, isIntersecting } of entries)
      target.classList.toggle("resting", !isIntersecting);
  });
  for (const element of titled) seen.observe(element);
}

/** The effect's randomly placed bits. */
function titleBits(title: TitleName, where: "row" | "profile"): string {
  const between = (a: number, b: number) => (a + Math.random() * (b - a)).toFixed(2);
  const bits = (n: number, cls: string, style: () => string) =>
    Array.from({ length: n }, () => `<i class="${cls}" style="${style()}"></i>`).join("");
  if (title === "Demigod")
    return bits(
      4,
      "mist",
      () =>
        `left:${between(-5, 80)}%;--w:${between(150, 220)}px;--t:${between(6, 9)}s;--dx:${between(-30, 20)}px;animation-delay:${between(0, 4)}s`,
    );
  const motes = bits(
    where === "row" ? 8 : 16,
    "mote",
    () =>
      `left:${between(2, 98)}%;bottom:${between(-5, 30)}%;--s:${between(2, 4)}px;--t:${between(2.5, 5)}s;--dx:${between(-14, 14)}px;--dy:${between(-90, -40)}px;animation-delay:${between(0, 4)}s`,
  );
  const sparks =
    where === "row"
      ? bits(
          6,
          "spark",
          () =>
            `left:${between(3, 95)}%;top:${between(5, 80)}%;--t:${between(1.6, 3)}s;animation-delay:${between(0, 3)}s`,
        )
      : "";
  return motes + sparks;
}
