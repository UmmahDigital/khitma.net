import { expect, Page, test } from '@playwright/test';
import { analyticsEvents, joinedGroups, openApp } from '../support/app';
import { getDoc, setDoc } from '../support/firestore';
import { ajzaMap, buildAjza, createSequentialGroup, JUZ_STATUS, JuzSpec, newGroupId } from '../support/fixtures';

// Organisers copy the group's WhatsApp replies into the app, most often five ajza or more at a time, and each took two
// taps. They can choose them all on the grid and mark them with one; tapping a juz still works as it did.

const { IDLE, BOOKED, DONE } = JUZ_STATUS;
const ADMIN = 'أبو أحمد';

/** Juz 1 is read, juz 2 is free, and everyone else is reading. */
const READING: Record<number, JuzSpec> = {
  ...Object.fromEntries(Array.from({ length: 30 }, (_, i) => [i + 1, { owner: `قارئة ${i + 1}`, status: BOOKED }])),
  1: { owner: 'قارئة 1', status: DONE },
  2: { owner: '', status: IDLE },
};

async function open(page: Page, groupId: string, username = ADMIN) {
  await openApp(page, `/group/${groupId}`, { storage: { groups: joinedGroups({ [groupId]: username }) } });
  await expect(page.locator('app-juz-grid app-juz-toggle')).toHaveCount(30);
}

const juz = (page: Page, n: number) => page.locator('app-juz-grid .juz-button').nth(n - 1);

async function stored(groupId: string, ...numbers: number[]) {
  const ajza = (await getDoc(`groups/${groupId}`))!.ajza;
  return numbers.map((n) => [ajza[String(n - 1)].owner ?? '', ajza[String(n - 1)].status]);
}

test.describe('marking several ajza as read', () => {
  test('the admin chooses them on the grid and marks them at once, and can undo it', async ({ page }) => {
    const groupId = newGroupId('several');
    await createSequentialGroup(groupId, { author: ADMIN, cycle: 5, assigned: READING });
    await open(page, groupId);
    await page.getByRole('button', { name: 'تسجيل إتمام عدّة أجزاء' }).click();
    await expect(page.locator('.help-finish')).toHaveText('اختر الأجزاء التي تمّت قراءتها');

    const bar = page.locator('.bottom-bar');
    await expect(bar.locator('.action-btn')).toBeDisabled();
    // Only what is being read can be chosen.
    await expect(juz(page, 1)).toBeDisabled();
    await expect(juz(page, 2)).toBeDisabled();
    for (const n of [6, 8, 9]) await juz(page, n).click();
    await expect(juz(page, 8)).toHaveAttribute('aria-pressed', 'true');
    await expect(bar.getByRole('button', { name: 'تسجيل إتمام 3 أجزاء' })).toBeEnabled();
    // A second tap takes it back; no question for any of them.
    await juz(page, 8).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await bar.getByRole('button', { name: 'تسجيل إتمام جزأين' }).click();

    await expect.poll(() => stored(groupId, 6, 8, 9)).toEqual([['قارئة 6', DONE], ['قارئة 8', BOOKED], ['قارئة 9', DONE]]);
    await expect(bar).toHaveCount(0);
    // In one write, for the round on the screen.
    const group = (await getDoc(`groups/${groupId}`))!;
    expect(group.ajza['5'].updatedAt).toEqual(group.ajza['8'].updatedAt);
    expect(group.lastJuzUpdate.round).toBe(5);
    expect(await analyticsEvents(page)).toContainEqual(['juz_done_batch', expect.objectContaining({ count: 2 })]);

    const message = page.locator('mat-snack-bar-container');
    await expect(message).toContainText('سُجّل إتمام جزأين');
    await message.getByRole('button', { name: 'تراجع' }).click();
    await expect.poll(() => stored(groupId, 6, 8, 9)).toEqual([['قارئة 6', BOOKED], ['قارئة 8', BOOKED], ['قارئة 9', BOOKED]]);

    // Tapping a juz works as it always did.
    await juz(page, 6).click();
    await expect(page.getByRole('dialog')).toContainText('قارئة 6');
  });

  test('«إلغاء» changes nothing', async ({ page }) => {
    const groupId = newGroupId('several-cancel');
    await createSequentialGroup(groupId, { author: ADMIN, assigned: READING });
    await open(page, groupId);
    await page.getByRole('button', { name: 'تسجيل إتمام عدّة أجزاء' }).click();
    await juz(page, 6).click();
    await page.locator('.bottom-bar').getByRole('button', { name: 'إلغاء' }).click();
    await expect(page.locator('.bottom-bar')).toHaveCount(0);
    await expect(juz(page, 6)).not.toHaveAttribute('aria-pressed');
    await expect(juz(page, 1)).toBeEnabled();
    expect(await stored(groupId, 6)).toEqual([['قارئة 6', BOOKED]]);
  });

  test('is for the admin, when there are several to mark', async ({ browser }) => {
    const groupId = newGroupId('several-who');
    const one = newGroupId('several-one');
    await createSequentialGroup(groupId, { author: ADMIN, assigned: READING });
    await createSequentialGroup(one, { author: ADMIN, assigned: { 5: { owner: 'سارة', status: BOOKED } } });
    for (const [group, username] of [[groupId, 'قارئة 6'], [one, ADMIN]]) {
      const page = await browser.newPage();
      await open(page, group, username);
      await expect(page.locator('.help-finish')).toBeVisible();
      await expect(page.getByRole('button', { name: 'تسجيل إتمام عدّة أجزاء' })).toHaveCount(0);
      await page.context().close();
    }
  });

  test('a reader who finishes meanwhile leaves the choice, and a new round ends it', async ({ page }) => {
    const groupId = newGroupId('several-meanwhile');
    const group = { title: 'ختمة', description: '', author: ADMIN, type: 'SEQUENTIAL', authorId: '' };
    await createSequentialGroup(groupId, { author: ADMIN, cycle: 5, assigned: READING });
    await open(page, groupId);
    await page.getByRole('button', { name: 'تسجيل إتمام عدّة أجزاء' }).click();
    for (const n of [6, 8, 9]) await juz(page, n).click();

    await setDoc(`groups/${groupId}`, { ...group, cycle: 5, ajza: ajzaMap(buildAjza({ ...READING, 8: { owner: 'قارئة 8', status: DONE } })) });
    await expect(page.locator('.bottom-bar').getByRole('button', { name: 'تسجيل إتمام جزأين' })).toBeVisible();

    await setDoc(`groups/${groupId}`, { ...group, cycle: 6, ajza: ajzaMap(buildAjza(READING)) });
    await expect(page.locator('.bottom-bar')).toHaveCount(0);
    expect(await stored(groupId, 6, 9)).toEqual([['قارئة 6', BOOKED], ['قارئة 9', BOOKED]]);
  });

  test('marking all that is left completes the khitma', async ({ page }) => {
    const groupId = newGroupId('several-complete');
    const last = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [i + 1, { owner: `قارئة ${i + 1}`, status: i < 28 ? DONE : BOOKED }]));
    await createSequentialGroup(groupId, { author: ADMIN, assigned: last });
    await open(page, groupId);
    await page.getByRole('button', { name: 'تسجيل إتمام عدّة أجزاء' }).click();
    await juz(page, 29).click();
    await juz(page, 30).click();
    await page.locator('.bottom-bar .action-btn').click();
    await expect(page.locator('app-khitma-done-celebration')).toBeVisible();
    await expect.poll(async () => Object.keys((await getDoc(`groups/${groupId}`))!.completedRounds ?? {})).toEqual(['0']);
    expect(await analyticsEvents(page)).toContainEqual(['khitma_completed', expect.objectContaining({ completed_by: 'admin' })]);
  });
});
