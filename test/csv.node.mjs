/* global URL */
// The leaderboard CSV's cells (site/lib/csv.ts): text a spreadsheet would run as a formula stays
// text, numbers stay numbers.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { buildSync } from "esbuild";

const code = buildSync({
  entryPoints: [fileURLToPath(new URL("../site/lib/csv.ts", import.meta.url))],
  bundle: true,
  format: "iife",
  globalName: "csv",
  write: false,
}).outputFiles[0].text;
const { csvCell } = runInNewContext(`${code}; csv`, {});

test("a name a spreadsheet would read as a formula gets a leading quote", () => {
  assert.equal(csvCell("=HYPERLINK(1)"), "'=HYPERLINK(1)");
  assert.equal(csvCell("+1"), "'+1");
  assert.equal(csvCell("-2"), "'-2");
  assert.equal(csvCell("@SUM(A1)"), "'@SUM(A1)");
  assert.equal(csvCell("\tx"), "'\tx");
  assert.equal(csvCell("\rx"), "\"'\rx\"");
  assert.equal(csvCell("=a,b"), "\"'=a,b\"");
});

test("numbers, empty cells and plain text pass as they are", () => {
  assert.equal(csvCell(-12), "-12");
  assert.equal(csvCell(1500), "1500");
  assert.equal(csvCell(null), "");
  assert.equal(csvCell("Genji"), "Genji");
  assert.equal(csvCell('a "b", c'), '"a ""b"", c"');
});
