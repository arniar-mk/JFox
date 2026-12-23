/** The files being imported, one after the other: the first is in the drawer. */
export interface ImportQueue<T> {
  readonly files: readonly T[];
  /** Changes with the file in the drawer, which starts afresh then. */
  readonly turn: number;
}

/** New files come in place of the one in the drawer, before those that wait. */
export function putFirst<T>({ files, turn }: ImportQueue<T>, added: readonly T[]): ImportQueue<T> {
  return { files: [...added, ...files.slice(1)], turn: turn + 1 };
}

/**
 * `done` is imported or skipped: the next one follows. An import can end after
 * its file was skipped; another file is in the drawer then, and stays.
 */
export function after<T>(queue: ImportQueue<T>, done: T | null): ImportQueue<T> {
  if (queue.files[0] !== done) return queue;
  const files = queue.files.slice(1);
  // The last file keeps its turn: the drawer closes with it still in view.
  return { files, turn: files.length > 0 ? queue.turn + 1 : queue.turn };
}
