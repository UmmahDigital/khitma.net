import {
  isMissingFileError,
  isTyping,
  MISSING_FILE_RELOAD_KEY,
  reloadForMissingFile,
  reloadWhenBackAfterLong,
  serverAnswers,
  STALE_AFTER_MS,
} from './stale-page';

/** A page to switch between the screen and the background, with a clock. */
function fakePage(visibility: 'visible' | 'hidden' = 'visible') {
  const doc = Object.assign(new EventTarget(), { visibilityState: visibility });
  const win = Object.assign(new EventTarget(), { document: doc });
  let time = 1_000_000;
  const page = {
    win: win as unknown as Window,
    now: () => time,
    wait: (ms: number) => (time += ms),
    hide: () => {
      doc.visibilityState = 'hidden';
      doc.dispatchEvent(new Event('visibilitychange'));
    },
    show: () => {
      doc.visibilityState = 'visible';
      doc.dispatchEvent(new Event('visibilitychange'));
    },
    pageshow: (persisted: boolean) => win.dispatchEvent(Object.assign(new Event('pageshow'), { persisted })),
    pagehide: () => win.dispatchEvent(new Event('pagehide')),
  };
  return page;
}

const settle = () => new Promise((resolve) => setTimeout(resolve));

describe('stale page: back on the screen after a long time', () => {
  function watch(
    page: ReturnType<typeof fakePage>,
    { busy = () => false, answers = () => Promise.resolve(true) }: { busy?: () => boolean; answers?: () => Promise<boolean> } = {}
  ) {
    const reload = jasmine.createSpy('reload');
    reloadWhenBackAfterLong(page.win, busy, { now: page.now, answers, reload });
    return reload;
  }

  it('loads again after an hour or more in the background, when the server answers', async () => {
    const page = fakePage();
    const reload = watch(page);
    page.hide();
    page.wait(STALE_AFTER_MS);
    page.show();
    await settle();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('stays as it is after a shorter time away', async () => {
    const page = fakePage();
    const reload = watch(page);
    page.hide();
    page.wait(STALE_AFTER_MS - 1);
    page.show();
    await settle();
    expect(reload).not.toHaveBeenCalled();
  });

  it('stays as it is offline, or while a dialog is open or someone types', async () => {
    for (const options of [{ answers: () => Promise.resolve(false) }, { busy: () => true }]) {
      const page = fakePage();
      const reload = watch(page, options);
      page.hide();
      page.wait(2 * STALE_AFTER_MS);
      page.show();
      await settle();
      expect(reload).not.toHaveBeenCalled();
    }
  });

  it('stays as it is if someone starts typing while the server is asked', async () => {
    const page = fakePage();
    let busy = false;
    const reload = watch(page, { busy: () => busy, answers: () => new Promise((resolve) => setTimeout(() => resolve(true), 10)) });
    page.hide();
    page.wait(STALE_AFTER_MS);
    page.show();
    busy = true;
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(reload).not.toHaveBeenCalled();
  });

  it('counts each time away on its own', async () => {
    const page = fakePage();
    const reload = watch(page);
    page.hide();
    page.wait(STALE_AFTER_MS / 2);
    page.show();
    page.hide();
    page.wait(STALE_AFTER_MS / 2);
    page.show();
    await settle();
    expect(reload).not.toHaveBeenCalled();
  });

  it('counts from the start for a page opened in the background', async () => {
    const page = fakePage('hidden');
    const reload = watch(page);
    page.wait(STALE_AFTER_MS);
    page.show();
    await settle();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('loads again when restored from the back-forward cache after an hour, once', async () => {
    const page = fakePage();
    const reload = watch(page);
    page.pagehide();
    page.wait(STALE_AFTER_MS);
    page.pageshow(true);
    page.show();
    await settle();
    expect(reload).toHaveBeenCalledTimes(1);

    const fresh = fakePage();
    const notRestored = watch(fresh);
    fresh.pagehide();
    fresh.wait(STALE_AFTER_MS);
    fresh.pageshow(false);
    await settle();
    expect(notRestored).not.toHaveBeenCalled();
  });
});

describe('stale page: typing', () => {
  let field: HTMLElement;

  afterEach(() => field?.remove());

  function focus(element: HTMLElement): void {
    field = element;
    document.body.appendChild(element);
    element.focus();
  }

  it('is typing in a text field, a text area or editable text', () => {
    const input = document.createElement('input');
    focus(input);
    expect(isTyping(document)).toBeTrue();
    field.remove();

    focus(document.createElement('textarea'));
    expect(isTyping(document)).toBeTrue();
    field.remove();

    const editable = document.createElement('div');
    editable.contentEditable = 'true';
    focus(editable);
    expect(isTyping(document)).toBeTrue();
  });

  it('is not typing on a button, a check box, or with nothing focused', () => {
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    focus(checkbox);
    expect(isTyping(document)).toBeFalse();
    field.remove();

    focus(document.createElement('button'));
    expect(isTyping(document)).toBeFalse();
    field.remove();

    expect(isTyping(document)).toBeFalse();
  });
});

describe('stale page: a missing file', () => {
  it('recognizes the browsers’ errors for a file loaded on demand', () => {
    expect(isMissingFileError(new TypeError('Failed to fetch dynamically imported module: https://khitma.net/chunk-AB12.js'))).toBeTrue();
    expect(isMissingFileError(new TypeError('error loading dynamically imported module: https://khitma.net/chunk-AB12.js'))).toBeTrue();
    expect(isMissingFileError(new TypeError('Importing a module script failed.'))).toBeTrue();
    expect(isMissingFileError(new TypeError("'text/html' is not a valid JavaScript MIME type."))).toBeTrue();
    expect(isMissingFileError(new TypeError('Cannot read properties of undefined'))).toBeFalse();
    expect(isMissingFileError(null)).toBeFalse();
    expect(isMissingFileError(undefined)).toBeFalse();
  });

  /** A page with its own sessionStorage, whose reloads are recorded. */
  function fakeWindow(storage: Record<string, string> | null = {}) {
    const location = jasmine.createSpyObj<Location>('location', ['assign', 'reload']);
    const sessionStorage = storage
      ? { getItem: (key: string) => storage[key] ?? null, setItem: (key: string, value: string) => (storage[key] = value) }
      : {
          getItem: () => {
            throw new Error('SecurityError');
          },
        };
    return { win: { location, sessionStorage } as unknown as Window, location, storage };
  }

  it('loads the page again where it was going, once the server answers, and remembers when', async () => {
    const { win, location, storage } = fakeWindow();
    expect(await reloadForMissingFile(win, '/about', { now: () => 5_000_000, answers: () => Promise.resolve(true) })).toBeTrue();
    expect(location.assign).toHaveBeenCalledOnceWith('/about');
    expect(storage![MISSING_FILE_RELOAD_KEY]).toBe('5000000');

    const here = fakeWindow();
    expect(await reloadForMissingFile(here.win, undefined, { answers: () => Promise.resolve(true) })).toBeTrue();
    expect(here.location.reload).toHaveBeenCalledTimes(1);
  });

  it('does not load again within a minute of the last time: the file may really be missing', async () => {
    const { win, location } = fakeWindow({ [MISSING_FILE_RELOAD_KEY]: '5000000' });
    expect(await reloadForMissingFile(win, '/about', { now: () => 5_000_000 + 59_000, answers: () => Promise.resolve(true) })).toBeFalse();
    expect(location.assign).not.toHaveBeenCalled();
    expect(await reloadForMissingFile(win, '/about', { now: () => 5_000_000 + 61_000, answers: () => Promise.resolve(true) })).toBeTrue();
  });

  it('does not load again offline, and tries again next time', async () => {
    const { win, location } = fakeWindow();
    expect(await reloadForMissingFile(win, '/about', { answers: () => Promise.resolve(false) })).toBeFalse();
    expect(location.assign).not.toHaveBeenCalled();
    expect(await reloadForMissingFile(win, '/about', { answers: () => Promise.resolve(true) })).toBeTrue();
  });

  it('loads again once for errors arriving together', async () => {
    const { win, location } = fakeWindow();
    const answers = () => Promise.resolve(true);
    const results = await Promise.all([reloadForMissingFile(win, '/about', { answers }), reloadForMissingFile(win, undefined, { answers })]);
    expect(results).toEqual([true, false]);
    expect(location.assign).toHaveBeenCalledTimes(1);
    expect(location.reload).not.toHaveBeenCalled();
  });

  it('does not load again when it could not count it (no sessionStorage)', async () => {
    const { win, location } = fakeWindow(null);
    expect(await reloadForMissingFile(win, '/about', { answers: () => Promise.resolve(true) })).toBeFalse();
    expect(location.assign).not.toHaveBeenCalled();
  });
});

describe('stale page: does the server answer', () => {
  function windowFetching(fetchImpl: () => Promise<Response>) {
    return {
      fetch: jasmine.createSpy('fetch').and.callFake(fetchImpl),
      setTimeout: (handler: () => void, ms: number) => setTimeout(handler, ms),
      clearTimeout: (id: number) => clearTimeout(id),
    } as unknown as Window;
  }

  it('answers when it responds, and not when it fails or takes too long', async () => {
    expect(await serverAnswers(windowFetching(() => Promise.resolve(new Response(null, { status: 200 }))))).toBeTrue();
    expect(await serverAnswers(windowFetching(() => Promise.resolve(new Response(null, { status: 503 }))))).toBeFalse();
    expect(await serverAnswers(windowFetching(() => Promise.reject(new TypeError('Failed to fetch'))))).toBeFalse();
    expect(await serverAnswers(windowFetching(() => new Promise(() => {})), 10)).toBeFalse();
  });

  it('asks without any cache', async () => {
    const win = windowFetching(() => Promise.resolve(new Response(null, { status: 200 })));
    await serverAnswers(win);
    expect(win.fetch).toHaveBeenCalledWith('/index.html', jasmine.objectContaining({ method: 'HEAD', cache: 'no-store' }));
  });
});
