import { expect, Page, test } from '@playwright/test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { openApp } from '../support/app';

// Every time the app is opened it comes from the server, in the current release: it has no service worker (README,
// "Updates"). A page that stays open keeps what it loaded, though, so it catches up (src/app/stale-page.ts), and phones
// that still have the service worker the app had until November 2026 get one that removes it (src/ngsw-worker.js).

test.describe('phones that have the old service worker', () => {
  test.use({ serviceWorkers: 'allow' });

  test.afterEach(async ({ request }) => {
    await request.get('/__e2e/old-worker?on=0');
  });

  test('are moved to the current release when the app is next opened, and the worker and its copies are gone', async ({ page, context, request }) => {
    // Before: the old worker serves an old release from the phone, in every tab.
    await request.get('/__e2e/old-worker?on=1');
    await page.goto('/');
    await page.evaluate(async () => {
      await navigator.serviceWorker.register('/ngsw-worker.js');
      await navigator.serviceWorker.ready;
    });
    await page.reload();
    await expect(page.locator('#old-release')).toBeVisible();
    const otherTab = await context.newPage();
    await otherTab.goto('/about');
    await expect(otherTab.locator('#old-release')).toBeVisible();

    // The release that removed it. Opening the app shows the phone's copy once more, while the browser fetches the
    // worker that replaces the old one: it removes itself and loads the app's pages again, from the server.
    await request.get('/__e2e/old-worker?on=0');
    await page.reload();
    await expect(page.locator('app-root app-home')).toBeVisible({ timeout: 20_000 });
    await expect(otherTab.locator('app-root app-about')).toBeVisible({ timeout: 20_000 });

    expect(await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length)).toBe(0);
    expect(await page.evaluate(async () => (await caches.keys()).filter((name) => name.startsWith('ngsw:')))).toEqual([]);
    await page.reload();
    await expect(page.locator('app-root app-home')).toBeVisible();
    expect(await page.evaluate(() => navigator.serviceWorker.controller)).toBeNull();
  });
});

/** The about page's file in the e2e build, loaded when the page is first opened. */
function aboutChunk(): string {
  const dist = join(__dirname, '../../dist/khitma-e2e');
  const file = readdirSync(dist).find((name) => /^chunk-\w+\.js$/.test(name) && readFileSync(join(dist, name), 'utf8').includes('"app-about"'));
  if (!file) throw new Error('No chunk with the about page in dist/khitma-e2e (npm run e2e:build)');
  return file;
}

test.describe('a page opened before a release', () => {
  test('going to a page whose file the release has replaced loads the app again, at that page, once', async ({ page }) => {
    await openApp(page, '/');
    await expect(page.locator('app-root app-home')).toBeVisible();
    await page.evaluate(() => ((window as any).__openedBeforeTheRelease = true));

    // Hosting now has the release's files only: the about page's, as this page knows it, is gone.
    const file = aboutChunk();
    let requests = 0;
    await page.route(`**/${file}`, (route) => (requests++ === 0 ? route.fulfill({ status: 404, body: 'Not found' }) : route.continue()));

    await page.getByRole('link', { name: 'شرح الاستخدام' }).click();
    await expect(page.locator('app-root app-about')).toBeVisible();
    await expect(page).toHaveURL(/\/about$/);
    expect(await page.evaluate(() => (window as any).__openedBeforeTheRelease)).toBeUndefined();
    expect(requests).toBe(2);
  });
});

/** As a phone does when the app goes to the background and comes back. */
async function setVisibility(page: Page, state: 'hidden' | 'visible'): Promise<void> {
  await page.evaluate((visibility) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => visibility === 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  }, state);
}

async function awayFor(page: Page, time: string): Promise<void> {
  await setVisibility(page, 'hidden');
  await page.clock.fastForward(time);
  await setVisibility(page, 'visible');
}

test.describe('a page back on the screen', () => {
  test('after an hour or more loads again; not after less, and not while a dialog is open', async ({ page }) => {
    await page.clock.install();
    await openApp(page, '/');
    await expect(page.locator('app-root app-home')).toBeVisible();
    const mark = () => page.evaluate(() => ((window as any).__sameLoad = true));
    const sameLoad = () => page.evaluate(() => (window as any).__sameLoad === true).catch(() => null);
    await mark();

    await awayFor(page, '59:00');
    await page.waitForTimeout(1500);
    expect(await sameLoad()).toBe(true);

    await page.getByRole('button', { name: 'القائمة' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await awayFor(page, '01:00:01');
    await page.waitForTimeout(1500);
    expect(await sameLoad()).toBe(true);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toBeHidden();

    await awayFor(page, '01:00:01');
    await expect.poll(sameLoad, { timeout: 10_000 }).toBe(false);
    await expect(page.locator('app-root app-home')).toBeVisible();
  });
});
