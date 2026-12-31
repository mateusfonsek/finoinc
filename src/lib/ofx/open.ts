import { push } from "svelte-spa-router";
import { loadStatementFromPath, type LoadResult } from "$lib/statement/load";

/** What Import reads on mount. `watchHash` only exists when the file came from
 *  a watched folder — it is what allows marking it imported at the end. */
export type PendingImport = LoadResult & { watchHash?: string };

/** A statement opened from the file manager, or why it could not be read. */
export type Stashed = PendingImport | { error: string };

/** Fired once for each group of files queued together, for an Import screen already on display:
 *  navigating to the route it is on remounts nothing. */
export const STASHED_EVENT = "finoinc:stashed";

// The file manager can hand over several files at once; each waits its turn.
const queue: Stashed[] = [];

export function takeStashed(): Stashed | undefined {
  return queue.shift();
}

/** How many are still waiting. */
export function stashedCount(): number {
  return queue.length;
}

/** Queues statements for Import and navigates there. */
export function stash(...items: Stashed[]): void {
  queue.push(...items);
  window.dispatchEvent(new Event(STASHED_EVENT));
  push("/import");
}

/** Loads the statements opened with Finoinc from the file manager, queues them
 *  and navigates to Import. */
export async function openStatementPaths(paths: string[]): Promise<void> {
  const items: Stashed[] = [];
  for (const path of paths) {
    try {
      items.push(await loadStatementFromPath(path));
    } catch (e) {
      items.push({ error: e instanceof Error ? e.message : String(e) });
    }
  }
  if (items.length > 0) stash(...items);
}
