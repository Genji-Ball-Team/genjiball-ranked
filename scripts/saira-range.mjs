// Which characters the pages ask Saira's Latin Extended file for. @genji-ball-team/ui's base.css
// (0.5.0) names whole Unicode blocks, 1166 characters, and the file has a glyph for 266 of them. The
// others show in the system font either way, but one of them on a page (a name with ǃ, U+01C3) still
// downloaded the 67 kB. The build names only what the file can draw.
import { readFileSync } from "node:fs";

/** The library's range: another one means another file, and `drawn` is to be read again (or not needed). */
const named =
  "U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, " +
  "U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, " +
  "U+A720-A7FF";

/** The file's own characters (its cmap) within that range, and U+01DE, drawn from an A and two marks. */
const drawn =
  "U+0100-0130, U+0132-0151, U+0154-017F, U+018F, U+0192, U+019D, U+01A0-01A1, U+01AF-01B0, " +
  "U+01C4-01DC, U+01DE, U+01E6-01E7, U+01EA-01EB, U+01F1-01F5, U+01FA-021B, U+022A-022D, " +
  "U+0230-0233, U+0237, U+0259, U+0272, U+02B9-02BA, U+02C7, U+02C9, U+02DD, U+0304, U+0308, " +
  "U+1E0C-1E0D, U+1E24-1E25, U+1E44-1E45, U+1E5A-1E5B, U+1E62-1E63, U+1E6C-1E6D, U+1E80-1E85, " +
  "U+1E92-1E93, U+1E9E, U+1EF2-1EF9, U+2020, U+20A1, U+20A3-20A4, U+20A6-20A7, U+20A9, U+20AB, " +
  "U+20AD, U+20B1-20B2, U+20B5, U+20B9-20BA, U+20BC-20BD, U+2113, U+A78B-A78C";

/** base.css with the Latin Extended file's range narrowed to what it draws. */
export function narrowSaira(css) {
  const range = /(saira-latin-ext\.woff2[^}]*unicode-range:\s*)([^;]+)(;)/;
  if (range.exec(css)?.[2]?.replace(/\s+/g, " ") !== named)
    throw new Error(
      "@genji-ball-team/ui's base.css names another range for saira-latin-ext.woff2: update or drop scripts/saira-range.mjs",
    );
  return css.replace(range, `$1${drawn}$3`);
}

export const sairaRange = {
  name: "saira-range",
  setup(build) {
    build.onLoad({ filter: /[\\/]@genji-ball-team[\\/]ui[\\/]dist[\\/]base\.css$/ }, (args) => ({
      contents: narrowSaira(readFileSync(args.path, "utf8")),
      loader: "css",
    }));
  },
};
