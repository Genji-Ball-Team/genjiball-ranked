/**
 * `value`, which the code around it makes sure is there: an index inside the array, a key it has
 * just set, a regex group that always matches. Replaces TypeScript's `!`, which only tells the type
 * checker. `undefined` here is a bug (STYLE.md, Errors), so it throws instead of letting `undefined`
 * run on; `null` is a value and passes, as it did through `!`.
 */
export function defined<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("A value the code relies on is missing: this is a bug");
  return value;
}

/**
 * `value`, which the code around it makes sure isn't null either: a row it has just written, an
 * object it is about to read from. Throws for `null` or `undefined`, as reading from one would.
 */
export function required<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) {
    throw new Error("A value the code relies on is missing: this is a bug");
  }
  return value;
}
