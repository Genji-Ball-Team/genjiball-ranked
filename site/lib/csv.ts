// One CSV cell. Text that a spreadsheet would read as a formula (a name starting with `=`, `+`,
// `-`, `@`, a tab or a carriage return) gets a leading `'`, so it stays text. Numbers pass as they
// are: a negative number is a number, not a formula.
export const csvCell = (value: string | number | null): string => {
  if (value === null) return "";
  let text = String(value);
  if (typeof value === "string" && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};
