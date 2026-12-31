import { databaseStoppedBefore, recoverFromStoppedDatabase, STOPPED_DATABASE_KEY } from './stopped-database';

describe('a database that has stopped', () => {
  const FAULT = new Error('FIRESTORE (11.10.0) INTERNAL ASSERTION FAILED: Unexpected state (ID: ca9) CONTEXT: {"ve":-1}');
  const NOT_SAVED = new Error('FIRESTORE (11.10.0) INTERNAL ASSERTION FAILED: Unexpected state (ID: b815) CONTEXT: {}');

  function phone() {
    const store = new Map<string, string>();
    const loads: string[] = [];
    return {
      loads,
      sessionStorage: { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => store.set(key, value) },
      location: { reload: () => loads.push('again'), assign: (url: string) => loads.push(url) },
      fetch: () => Promise.resolve({ ok: true }),
      setTimeout: () => 0,
      clearTimeout: () => {},
    };
  }

  async function loadsAfter(error: unknown, busy: boolean, url?: string) {
    const win = phone();
    recoverFromStoppedDatabase(error, () => busy, url, win as unknown as Window);
    await new Promise((resolve) => setTimeout(resolve));
    return win.loads;
  }

  it('loads the page again, but not under someone typing or reading, unless what they did was lost', async () => {
    expect(await loadsAfter(FAULT, false)).toEqual(['again']);
    expect(await loadsAfter(FAULT, true)).toEqual([]);
    expect(await loadsAfter(NOT_SAVED, true)).toEqual(['again']);
    expect(await loadsAfter(NOT_SAVED, false, '/group/abc')).toEqual(['/group/abc']);
    expect(await loadsAfter(new Error('Something else'), false)).toEqual([]);
  });

  it('is remembered for a day', () => {
    const win = phone();
    expect(databaseStoppedBefore(win as unknown as Window)).toBe(false);
    win.sessionStorage.setItem(STOPPED_DATABASE_KEY, '1000');
    expect(databaseStoppedBefore(win as unknown as Window, 1000 + 3_600_000)).toBe(true);
    expect(databaseStoppedBefore(win as unknown as Window, 1000 + 25 * 3_600_000)).toBe(false);
  });
});
