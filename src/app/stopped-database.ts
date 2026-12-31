import { reloadAtMostEvery } from './stale-page';

// Firestore sometimes stops for good: a fault of its own («INTERNAL ASSERTION FAILED»), or the phone deleted the site's
// data while the page was open. From then on nothing is read or saved until the page is loaded again, and nothing on it
// said so. So it loads again by itself, and in that tab Firestore works in memory for a day (firestore.ts).

/** When the page last loaded again for this (sessionStorage). */
export const STOPPED_DATABASE_KEY = 'databaseStopped';
const RELOAD_GAP_MS = 10 * 60 * 1000;
const IN_MEMORY_FOR_MS = 24 * 60 * 60 * 1000;

const STOPPED = /INTERNAL ASSERTION FAILED|refusing to open IndexedDB database|client has already been terminated/i;
/** Something was asked of Firestore after it had stopped: what the person just did isn't saved. */
const USED_AFTER_STOPPING = /ID: b815|client has already been terminated/i;

const messageOf = (error: unknown) => String((error as { message?: unknown } | null)?.message ?? error);

export function isStoppedDatabaseError(error: unknown): boolean {
  return STOPPED.test(messageOf(error));
}

/** Whether it stopped in this tab during the last day. */
export function databaseStoppedBefore(win: Window = window, now = Date.now()): boolean {
  try {
    return now - (Number(win.sessionStorage.getItem(STOPPED_DATABASE_KEY)) || 0) < IN_MEMORY_FOR_MS;
  } catch {
    return false;
  }
}

/**
 * For error handlers: loads the page again, at `url` or where it is, if `error` says that Firestore has stopped. While
 * the person is in the middle of something (`busy`), only once they need it: when what they did couldn't be saved.
 */
export function recoverFromStoppedDatabase(error: unknown, busy: () => boolean, url?: string, win: Window = window): void {
  if (isStoppedDatabaseError(error) && (url || USED_AFTER_STOPPING.test(messageOf(error)) || !busy())) {
    reloadAtMostEvery(win, STOPPED_DATABASE_KEY, RELOAD_GAP_MS, url);
  }
}

/** Typing, answering a question, or reading the mushaf, which would open at the juz's first page again. */
export function isBusy(win: Window, typing: boolean): boolean {
  return typing || !!win.document.querySelector('mat-dialog-container') || /^\/quran(\/|$)/.test(win.location.pathname);
}
