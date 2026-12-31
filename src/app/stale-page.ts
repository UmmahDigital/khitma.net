// The app has no service worker (README, "Updates"): every time it's opened, it comes from the server in the current
// release. A page that stays open keeps the release and the round it loaded, though, and a release replaces the files
// of the one before. These bring such a page up to date by loading it again.

/** How long a page may stay in the background before it loads again when it's back on the screen. */
export const STALE_AFTER_MS = 60 * 60 * 1000;

/** When the page last reloaded for a missing file (sessionStorage); index.html's guard for its own scripts shares it. */
export const MISSING_FILE_RELOAD_KEY = 'reloadedForMissingFile';
const MISSING_FILE_RELOAD_GAP_MS = 60 * 1000;

/** Whether the server can be reached now: a reload while offline would trade the phone's copy for an error page. */
export function serverAnswers(win: Window, timeoutMs = 3000): Promise<boolean> {
  return new Promise((resolve) => {
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = win.setTimeout(() => {
      controller?.abort();
      resolve(false);
    }, timeoutMs);
    win
      .fetch('/index.html', { method: 'HEAD', cache: 'no-store', signal: controller?.signal })
      .then((response) => resolve(response.ok), () => resolve(false))
      .then(() => win.clearTimeout(timer));
  });
}

const NOT_TYPED = ['button', 'checkbox', 'radio', 'range', 'color', 'file', 'image', 'reset', 'submit', 'hidden'];

/** Whether someone is typing: a text field or editable text has the focus (a name in the names list, a title…). */
export function isTyping(doc: Document): boolean {
  const element = doc.activeElement as HTMLElement | null;
  if (!element) {
    return false;
  }
  if (element.isContentEditable || element.tagName === 'TEXTAREA') {
    return true;
  }
  return element.tagName === 'INPUT' && NOT_TYPED.indexOf((element as HTMLInputElement).type) < 0;
}

/**
 * Loads the page again when it's back on the screen after STALE_AFTER_MS or more in the background: it may show a
 * round that has ended, in a release since replaced. Not while `busy()` (a dialog open, a text being typed: that
 * would be lost), and only if the server answers: offline, the page stays as it is, with the phone's copy.
 */
export function reloadWhenBackAfterLong(
  win: Window,
  busy: () => boolean,
  { now = () => Date.now(), answers = () => serverAnswers(win), reload = () => win.location.reload() } = {}
): void {
  const doc = win.document;
  let hiddenSince: number | null = doc.visibilityState === 'hidden' ? now() : null;
  const left = () => {
    if (hiddenSince === null) {
      hiddenSince = now();
    }
  };
  const back = () => {
    if (hiddenSince === null) {
      return;
    }
    const away = now() - hiddenSince;
    hiddenSince = null;
    if (away < STALE_AFTER_MS || busy()) {
      return;
    }
    answers().then((ok) => {
      if (ok && !busy()) {
        reload();
      }
    });
  };
  doc.addEventListener('visibilitychange', () => (doc.visibilityState === 'hidden' ? left() : back()));
  // A page kept in the back-forward cache comes back without becoming visible first on some browsers.
  win.addEventListener('pagehide', left);
  win.addEventListener('pageshow', (event) => {
    if ((event as PageTransitionEvent).persisted) {
      back();
    }
  });
}

// The last one is Safari's, when it gets the app's page in place of the file (Hosting answers any unknown path with it).
const MISSING_FILE =
  /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|is not a valid JavaScript MIME type/i;

/** Whether an error says that a file loaded on demand (a page, a library) couldn't be loaded. */
export function isMissingFileError(error: unknown): boolean {
  const message = typeof error === 'string' ? error : (error as { message?: unknown } | null)?.message;
  return typeof message === 'string' && MISSING_FILE.test(message);
}

const reloading = new WeakSet<Window>();

/**
 * After a release, a page opened before it can't load the files it hasn't loaded yet: Hosting serves only the current
 * release's. It loads again, at `url` (where a navigation was going) or where it is. Only if the server answers (files
 * don't load offline either), and once a minute at most, so that a file really missing doesn't make it reload in a
 * loop. Resolves to whether it reloads.
 */
export function reloadForMissingFile(win: Window, url?: string, clock?: ReloadClock): Promise<boolean> {
  return reloadAtMostEvery(win, MISSING_FILE_RELOAD_KEY, MISSING_FILE_RELOAD_GAP_MS, url, clock);
}

interface ReloadClock {
  now?: () => number;
  answers?: () => Promise<boolean>;
}

/** The same for any reason, each with its own `key` (sessionStorage) and gap between two reloads. */
export function reloadAtMostEvery(
  win: Window,
  key: string,
  gapMs: number,
  url?: string,
  { now = () => Date.now(), answers = () => serverAnswers(win) }: ReloadClock = {}
): Promise<boolean> {
  if (reloading.has(win)) {
    return Promise.resolve(false);
  }
  try {
    if (now() - (Number(win.sessionStorage.getItem(key)) || 0) < gapMs) {
      return Promise.resolve(false);
    }
  } catch {
    // Without sessionStorage (old Safari in private mode), a reload couldn't be counted: no reload.
    return Promise.resolve(false);
  }
  reloading.add(win);
  return answers().then((ok) => {
    if (ok) {
      try {
        win.sessionStorage.setItem(key, String(now()));
        if (url) {
          win.location.assign(url);
        } else {
          win.location.reload();
        }
        return true;
      } catch {
        // As above: no reload that couldn't be counted.
      }
    }
    reloading.delete(win);
    return false;
  });
}

/** For error handlers: reloads the page if `error` is a missing file (see reloadForMissingFile). */
export function recoverFromMissingFile(error: unknown, win: Window = window): void {
  if (isMissingFileError(error)) {
    reloadForMissingFile(win);
  }
}
