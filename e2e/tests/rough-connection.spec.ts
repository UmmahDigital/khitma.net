import { expect, Page, test } from '@playwright/test';
import { analyticsEvents, joinedGroups, openApp } from '../support/app';
import { forwardFirestore } from '../support/forwarder';
import { getDoc, setDoc } from '../support/firestore';
import { createSequentialGroup, JUZ_STATUS, newGroupId } from '../support/fixtures';

// Many people open the app on a poor connection. When the server couldn't be reached and the phone had no copy of the
// khitma, its page opened empty («السلام عليكم يا ،», no juz) and the join page never said why its button stayed grey.

const { BOOKED, DONE } = JUZ_STATUS;
const ADMIN = 'أبو أحمد';
const SERVER = /localhost:8080/;
const NOTICE = 'تعذّر التحميل. تأكّد من الاتصال بالإنترنت ثمّ أعد المحاولة.';

const cutOff = (page: Page) => page.route(SERVER, (route) => route.abort());
const notice = (page: Page) => page.locator('app-cannot-load');
const errors = async (page: Page) => (await analyticsEvents(page)).filter(([name]) => name === 'app_error');

test.describe('when the server can’t be reached', () => {
  test('a member’s khitma says so instead of opening empty, and opens by itself once it can', async ({ page }) => {
    const groupId = newGroupId('reach-member');
    await createSequentialGroup(groupId, { title: 'ختمة العائلة', author: ADMIN, assigned: { 5: { owner: 'سارة', status: BOOKED } } });
    await cutOff(page);
    await openApp(page, `/group/${groupId}`, { storage: { groups: joinedGroups({ [groupId]: 'سارة' }) } });

    await expect(notice(page)).toContainText(NOTICE, { timeout: 20_000 });
    await expect(notice(page).getByRole('button', { name: 'إعادة المحاولة' })).toBeVisible();
    await expect(page.getByText('السلام عليكم يا')).toHaveCount(0);

    await page.unroute(SERVER);
    await expect(page.getByRole('button', { name: 'أتممت قراءة جزء 5' })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText('السلام عليكم يا سارة')).toBeVisible();
    await expect(notice(page)).toHaveCount(0);
    expect(await errors(page)).toEqual([]);
  });

  // Firestore hears of changes through one request that waits for them. When one failed without any answer, in a module
  // script like ours, its library missed the failure and never asked again (webchannel-wrapper before 1.0.5): after the
  // briefest loss of connection, an open khitma stopped following what others did until the page was loaded again.
  test('a loss that the phone doesn’t notice: the page follows what others do again, by itself', async ({ page }) => {
    const groupId = newGroupId('reach-again');
    await createSequentialGroup(groupId, { author: ADMIN, assigned: { 5: { owner: 'سارة', status: BOOKED } } });
    const connection = await forwardFirestore(page);
    await openApp(page, `/group/${groupId}`, { storage: { groups: joinedGroups({ [groupId]: 'سارة' }) } });
    await expect(page.getByRole('button', { name: 'أتممت قراءة جزء 5' })).toBeVisible();

    connection.cut();
    await page.waitForTimeout(1000);
    connection.restore();
    const { id, ...group } = (await getDoc(`groups/${groupId}`))!;
    await setDoc(`groups/${groupId}`, { ...group, ajza: { ...group.ajza, '5': { index: 5, owner: 'هدى', status: BOOKED } } });
    await expect(page.locator('app-juz-grid .juz-toggle').nth(5)).toHaveClass(/booked/, { timeout: 30_000 });
    connection.close();
  });

  test('so does an invitation, and the name typed meanwhile stays', async ({ page }) => {
    const groupId = newGroupId('reach-join');
    await createSequentialGroup(groupId, { title: 'ختمة العائلة', author: ADMIN });
    await cutOff(page);
    await openApp(page, `/group/${groupId}`);
    await expect(notice(page)).toContainText(NOTICE, { timeout: 20_000 });
    await page.getByLabel('اسمك').fill('سارة');

    await page.unroute(SERVER);
    await expect(page.locator('.khitma-info .title')).toContainText('ختمة العائلة', { timeout: 30_000 });
    await expect(notice(page)).toHaveCount(0);
    await expect(page.getByLabel('اسمك')).toHaveValue('سارة');
    await expect(page.getByRole('button', { name: 'الانضمام للختمة' })).toBeEnabled();
    expect(await errors(page)).toEqual([]);
  });

  test('the home page still lists the khitmas the phone has, and adds the others once it can', async ({ page }) => {
    const known = newGroupId('reach-known');
    const other = newGroupId('reach-other');
    await createSequentialGroup(known, { title: 'ختمة العائلة', author: ADMIN, assigned: { 5: { owner: 'سارة', status: BOOKED } } });
    await createSequentialGroup(other, { title: 'ختمة الجيران', author: ADMIN });
    await openApp(page, `/group/${known}`, { storage: { groups: joinedGroups({ [known]: 'سارة', [other]: 'سارة' }) } });
    await expect(page.getByRole('button', { name: 'أتممت قراءة جزء 5' })).toBeVisible();

    await cutOff(page);
    await page.goto('/');
    await expect(page.getByRole('link', { name: 'ختمة العائلة' })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole('link', { name: 'ختمة الجيران' })).toHaveCount(0);

    await page.unroute(SERVER);
    await expect(page.getByRole('link', { name: 'ختمة الجيران' })).toBeVisible({ timeout: 30_000 });
    expect(await errors(page)).toEqual([]);
  });

  test('the big screen doesn’t say that the khitma doesn’t exist', async ({ page }) => {
    const groupId = newGroupId('reach-screen');
    await createSequentialGroup(groupId, { title: 'ختمة العائلة', author: ADMIN });
    await cutOff(page);
    await openApp(page, `/group/${groupId}/screen`);
    await expect(notice(page)).toContainText(NOTICE, { timeout: 20_000 });
    await expect(page.getByText('لم يتم العثور على الختمة المطلوبة.')).toHaveCount(0);
    await page.unroute(SERVER);
    await expect(page.getByRole('heading', { name: 'ختمة العائلة' })).toBeVisible({ timeout: 30_000 });
  });
});

test.describe('when the texts can’t be loaded at first', () => {
  for (const [what, respond] of [
    ['the connection drops', { abort: true }],
    ['the answer is empty', { body: 'null' }],
  ] as const) {
    test(`they are asked for again: ${what}`, async ({ page }) => {
      let asked = 0;
      await page.route(/assets\/translate\/en\.json/, (route) => {
        asked++;
        if (asked > 2) return route.continue();
        return 'abort' in respond ? route.abort() : route.fulfill({ contentType: 'application/json', body: respond.body });
      });
      await openApp(page, '/new?type=onetime', { storage: { lng: 'en' } });
      // Until then, the form can still be read and sent.
      await expect(page.locator('form button[type=submit]')).toHaveText(/\S/);
      await expect(page.getByRole('heading', { name: 'What is this khitma for?' })).toBeVisible({ timeout: 20_000 });
      await expect(page.locator('body')).toHaveClass(/ltr/);
      expect(await errors(page)).toEqual([]);
    });
  }
});

// The database library sometimes stops for good (a fault of its own, or the phone deleting the site's data while the
// page is open): from then on nothing is saved, and nothing said so.
test.describe('when the database stops working', () => {
  test('the page loads again by itself, and the juz can be finished', async ({ page, context }) => {
    const groupId = newGroupId('stopped');
    await createSequentialGroup(groupId, { author: ADMIN, assigned: { 5: { owner: 'سارة', status: BOOKED } } });
    await openApp(page, `/group/${groupId}`, { storage: { groups: joinedGroups({ [groupId]: 'سارة' }) } });
    const finish = page.getByRole('button', { name: 'أتممت قراءة جزء 5' });
    await expect(finish).toBeVisible();
    await page.evaluate(() => ((window as any).__sameLoad = true));

    const devtools = await context.newCDPSession(page);
    await devtools.send('Storage.clearDataForOrigin', { origin: new URL(page.url()).origin, storageTypes: 'indexeddb' });
    await expect
      .poll(
        async () => {
          if (await finish.count()) {
            await finish.click({ timeout: 2000 }).catch(() => {});
            await page.getByRole('button', { name: 'نعم، أتممته' }).click({ timeout: 2000 }).catch(() => {});
          }
          return (await getDoc(`groups/${groupId}`))!.ajza['4'].status;
        },
        { timeout: 40_000, intervals: [2000] }
      )
      .toBe(DONE);
  });

  test('a failure of the library loads the page again, once', async ({ page }) => {
    await openApp(page, '/about');
    await expect(page.locator('mat-toolbar')).toBeVisible();
    const fail = () =>
      page.evaluate(() => {
        (window as any).__sameLoad = true;
        setTimeout(() => {
          throw new Error('FIRESTORE (11.10.0) INTERNAL ASSERTION FAILED: Unexpected state (ID: ca9) CONTEXT: {"ve":-1}');
        });
      });
    const sameLoad = () => page.evaluate(() => (window as any).__sameLoad === true).catch(() => null);
    await fail();
    await expect.poll(sameLoad).toBe(false);
    await expect(page.locator('mat-toolbar')).toBeVisible();
    // Once a minute at most, so a fault that comes back doesn't reload the page in a loop.
    await fail();
    await page.waitForTimeout(2500);
    expect(await sameLoad()).toBe(true);
  });
});
