/**
 * The ids a bank gave, made unique within one account's statement.
 *
 * Some banks reuse one id across distinct transactions. Nubank does it
 * within a day (the IOF fee and its purchase); others repeat a constant
 * id on every row. Each row still needs an id unique in the file, for the
 * selection and the database's UNIQUE.
 * So repeats are numbered within their day ("#2", "#3" — what Nubank rows
 * have always been stored as), and an id that recurs on other days also
 * carries its date. A bank may list them in another order in the next file, so
 * the same row can come with another number: `bank_id` in the transactions
 * command takes both off to find what is stored. Rows are stored with these
 * ids, so their form can't change without it.
 *
 * Pass every line, also the ones left out of the import: the ids of the ones
 * that stay are stored, and must not depend on what is ignored.
 */
export function uniqueIds(rows: { id: string | null; date: string }[]): (string | null)[] {
  const daysOf = new Map<string, Set<string>>();
  for (const { id, date } of rows) {
    if (id) daysOf.set(id, (daysOf.get(id) ?? new Set()).add(date));
  }
  const seenThatDay = new Map<string, number>();
  return rows.map(({ id, date }) => {
    if (!id) return null;
    const dayKey = `${id}|${date}`;
    const nth = (seenThatDay.get(dayKey) ?? 0) + 1;
    seenThatDay.set(dayKey, nth);
    return id + (daysOf.get(id)!.size > 1 ? `#${date}` : "") + (nth > 1 ? `#${nth}` : "");
  });
}
