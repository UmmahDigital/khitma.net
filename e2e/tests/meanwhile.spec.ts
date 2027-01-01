import { expect, Page, test } from '@playwright/test';
import { joinedGroups, openApp } from '../support/app';
import { getDoc, setDoc } from '../support/firestore';
import { ajzaMap, buildAjza, createSequentialGroup, JUZ_STATUS, JuzSpec, newGroupId } from '../support/fixtures';

// An admin's question stays open for a while. What readers do meanwhile must not be undone by the answer: a juz freed
// just after its reader finished it lost her name and her mark.

const { IDLE, BOOKED, DONE } = JUZ_STATUS;
const ADMIN = 'أبو أحمد';
const nineDaysAgo = () => new Date(Date.now() - 9 * 86_400_000);

async function openAsAdmin(page: Page, groupId: string) {
  await openApp(page, `/group/${groupId}`, { storage: { groups: joinedGroups({ [groupId]: ADMIN }) } });
  await expect(page.locator('app-juz-grid .juz-button')).toHaveCount(30);
}

/** The khitma as others leave it, and the page once it has heard. */
async function meanwhile(page: Page, groupId: string, assigned: Record<number, JuzSpec>, heard: { juz: number; state: string }) {
  const { id, ...group } = (await getDoc(`groups/${groupId}`))!;
  await setDoc(`groups/${groupId}`, { ...group, ajza: ajzaMap(buildAjza(assigned)) });
  await expect(page.locator('app-juz-grid .juz-toggle').nth(heard.juz - 1)).toHaveClass(new RegExp(heard.state));
}

async function storedJuz(groupId: string, juzNumber: number) {
  const juz = (await getDoc(`groups/${groupId}`))!.ajza[String(juzNumber - 1)];
  return [juz.owner ?? '', juz.status];
}

test.describe('while an admin is being asked', () => {
  test('a juz its reader finishes meanwhile stays hers, whatever the admin answers', async ({ page }) => {
    const groupId = newGroupId('meanwhile-free');
    await createSequentialGroup(groupId, { author: ADMIN, assigned: { 3: { owner: 'هدى', status: BOOKED } } });
    await openAsAdmin(page, groupId);
    await page.locator('app-juz-grid .juz-button').nth(2).click();
    await expect(page.getByRole('dialog')).toContainText('هدى');
    await meanwhile(page, groupId, { 3: { owner: 'هدى', status: DONE } }, { juz: 3, state: 'done' });

    await page.getByRole('button', { name: 'إتاحته لقارئ آخر' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.waitForTimeout(500);
    expect(await storedJuz(groupId, 3)).toEqual(['هدى', DONE]);
  });

  test('a juz that another reader takes meanwhile stays the other reader’s', async ({ page }) => {
    const groupId = newGroupId('meanwhile-taken');
    await createSequentialGroup(groupId, { author: ADMIN, assigned: { 3: { owner: 'هدى', status: DONE } } });
    await openAsAdmin(page, groupId);
    await page.locator('app-juz-grid .juz-button').nth(2).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await meanwhile(page, groupId, { 3: { owner: 'سارة', status: BOOKED } }, { juz: 3, state: 'booked' });

    await page.getByRole('button', { name: 'إتاحة الجزء' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.waitForTimeout(500);
    expect(await storedJuz(groupId, 3)).toEqual(['سارة', BOOKED]);
  });

  test('freeing late ajza leaves out the one finished meanwhile', async ({ page }) => {
    const groupId = newGroupId('meanwhile-stale');
    const late = { 5: { owner: 'سارة', status: BOOKED, updatedAt: nineDaysAgo() }, 7: { owner: 'ليلى', status: BOOKED, updatedAt: nineDaysAgo() } };
    await createSequentialGroup(groupId, { author: ADMIN, assigned: late });
    await openAsAdmin(page, groupId);
    await page.getByText('أدوات مسؤول المجموعة').click();
    await page.getByRole('button', { name: 'إتاحة الأجزاء المتأخّرة (2)' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await meanwhile(page, groupId, { ...late, 7: { owner: 'ليلى', status: DONE } }, { juz: 7, state: 'done' });

    await page.getByRole('button', { name: 'إتاحتها' }).click();
    await expect(page.getByText('أُتيح جزء واحد من جديد')).toBeVisible();
    await expect.poll(() => storedJuz(groupId, 5)).toEqual(['', IDLE]);
    expect(await storedJuz(groupId, 7)).toEqual(['ليلى', DONE]);
  });
});
