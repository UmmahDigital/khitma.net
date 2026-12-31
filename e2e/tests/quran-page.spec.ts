import { expect, Page, test } from '@playwright/test';
import { analyticsEvents, joinedGroups, openApp } from '../support/app';
import { getDoc, setDoc } from '../support/firestore';
import { ajzaMap, buildAjza, createSequentialGroup, JUZ_STATUS, newGroupId } from '../support/fixtures';

// The mushaf, opened from a khitma: a juz takes half an hour to read, and most readers didn't return to say they had
// finished. «أتممت» and the way back stay below the page.

const { BOOKED, DONE } = JUZ_STATUS;
const ADMIN = 'أبو أحمد';

async function openFromKhitma(page: Page, groupId: string) {
  await openApp(page, `/group/${groupId}`, { storage: { groups: joinedGroups({ [groupId]: 'سارة' }) } });
  await page.locator('a.quran-explorer-btn').click();
  await expect(page).toHaveURL(new RegExp(`/quran/juz/5\\?group=${groupId}$`));
}

async function storedJuz(groupId: string, juzNumber: number) {
  const juz = (await getDoc(`groups/${groupId}`))!.ajza[String(juzNumber - 1)];
  return { owner: juz.owner ?? '', status: juz.status };
}

test.describe('the Quran page, opened from a khitma', () => {
  test('finishes the juz with the khitma’s own question, and leads back to its thanks', async ({ page }) => {
    const groupId = newGroupId('quran-bar');
    await createSequentialGroup(groupId, { author: ADMIN, assigned: { 5: { owner: 'سارة', status: BOOKED } } });
    await openFromKhitma(page, groupId);
    const bar = page.locator('.quran-bar');

    await bar.getByRole('button', { name: 'أتممت قراءة جزء 5' }).click();
    await expect(page.getByRole('dialog')).toContainText('هل أتممت قراءة الجزء 5؟');
    await page.getByRole('button', { name: 'ليس بعد' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(await storedJuz(groupId, 5)).toEqual({ owner: 'سارة', status: BOOKED });

    await bar.getByRole('button', { name: 'أتممت قراءة جزء 5' }).click();
    await page.getByRole('button', { name: 'نعم، أتممته' }).click();
    await expect(page).toHaveURL(new RegExp(`/group/${groupId}/dashboard$`));
    await expect.poll(() => storedJuz(groupId, 5)).toEqual({ owner: 'سارة', status: DONE });
    // As when it's finished there: the next free juz is offered, and it counts the same.
    await expect(page.locator('.next-juz-offer')).toContainText('هل تقرأ الجزء 6 أيضًا؟');
    const events = await analyticsEvents(page);
    expect(events.filter(([name]) => name === 'juz_done')).toHaveLength(1);
    expect(events).toContainEqual(['quran_bar_done', expect.objectContaining({ group_id: groupId })]);

    // Finished once: neither a reload nor «back» does it again, or returns to the juz.
    await page.reload();
    await expect(page.locator('.finished-line')).toHaveText('أتممت قراءة الجزء 5، تقبّل الله منك');
    await page.goBack();
    await expect(page).not.toHaveURL(/\/quran\//);
  });

  test('keeps its bar when the phone put the page away while she read, and loads it again', async ({ page }) => {
    const groupId = newGroupId('quran-reload');
    await createSequentialGroup(groupId, { author: ADMIN, assigned: { 5: { owner: 'سارة', status: BOOKED } } });
    await openFromKhitma(page, groupId);
    const finish = page.getByRole('button', { name: 'أتممت قراءة جزء 5' });
    await expect(finish).toBeVisible();
    await page.reload();
    await expect(finish).toBeVisible();
    await finish.click();
    await page.getByRole('button', { name: 'نعم، أتممته' }).click();
    await expect.poll(() => storedJuz(groupId, 5)).toEqual({ owner: 'سارة', status: DONE });
  });

  test('works without a connection too: the bar stays in reach, and the juz is sent when it returns', async ({ page, context }) => {
    const groupId = newGroupId('quran-offline');
    await createSequentialGroup(groupId, { author: ADMIN, assigned: { 5: { owner: 'سارة', status: BOOKED } } });
    await openFromKhitma(page, groupId);
    const finish = page.getByRole('button', { name: 'أتممت قراءة جزء 5' });
    await expect(finish).toBeVisible();
    await context.setOffline(true);
    const offline = page.locator('.offline-bar');
    await expect(offline).toBeVisible();
    const [notice, button] = [(await offline.boundingBox())!, (await finish.boundingBox())!];
    expect(notice.y + notice.height).toBeLessThanOrEqual(button.y);

    await finish.click();
    await page.getByRole('button', { name: 'نعم، أتممته' }).click();
    await expect(page.locator('.next-juz-offer')).toBeVisible();
    await context.setOffline(false);
    await expect.poll(() => storedJuz(groupId, 5), { timeout: 30_000 }).toEqual({ owner: 'سارة', status: DONE });
  });

  test('leads back without finishing', async ({ page }) => {
    const groupId = newGroupId('quran-back');
    await createSequentialGroup(groupId, { author: ADMIN, assigned: { 5: { owner: 'سارة', status: BOOKED } } });
    await openFromKhitma(page, groupId);
    await page.locator('.quran-bar').getByRole('link', { name: 'العودة للختمة' }).click();
    await expect(page.getByRole('button', { name: 'أتممت قراءة جزء 5' })).toBeVisible();
    expect(await storedJuz(groupId, 5)).toEqual({ owner: 'سارة', status: BOOKED });
  });

  test('a round that starts while she reads keeps the new reader’s juz', async ({ page }) => {
    const groupId = newGroupId('quran-round');
    await createSequentialGroup(groupId, { author: ADMIN, cycle: 3, assigned: { 5: { owner: 'سارة', status: BOOKED } } });
    await openFromKhitma(page, groupId);
    await page.getByRole('button', { name: 'أتممت قراءة جزء 5' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();

    const next = buildAjza({ 5: { owner: 'هدى', status: BOOKED }, 6: { owner: 'سارة', status: BOOKED } });
    await setDoc(`groups/${groupId}`, { title: 'ختمة', description: '', author: ADMIN, type: 'SEQUENTIAL', cycle: 4, authorId: '', ajza: ajzaMap(next) });
    // The bar has heard: juz 5 is no longer hers.
    await expect(page.locator('.quran-bar .quran-done')).toHaveCount(0);
    await page.getByRole('button', { name: 'نعم، أتممته' }).click();

    await expect(page.getByText('بدأت ختمة جديدة، فلم يُسجَّل التغيير على الجزء 5. جزؤك فيها 6.')).toBeVisible();
    expect(await storedJuz(groupId, 5)).toEqual({ owner: 'هدى', status: BOOKED });
  });

  test('a sign shows while the mushaf loads, and there is no bar for anyone who didn’t come from their khitma', async ({ page }) => {
    const groupId = newGroupId('quran-alone');
    await createSequentialGroup(groupId, { author: ADMIN, assigned: { 5: { owner: 'سارة', status: BOOKED } } });
    await openApp(page, '/about');
    let load = () => {};
    const waiting = new Promise<void>((resolve) => (load = resolve));
    await page.route(/quranflash\.com/, async (route) => {
      await waiting;
      await route.fulfill({ contentType: 'text/html', body: '<p>juz</p>' });
    });
    // Opened from a link someone copied: this phone never joined the khitma.
    await page.goto(`/quran/juz/5?group=${groupId}`, { waitUntil: 'domcontentloaded' });
    await expect(page.locator('app-loading')).toBeVisible();
    await expect(page.locator('iframe')).toHaveAttribute('title', 'المصحف الشريف');
    load();
    await expect(page.locator('app-loading')).toHaveCount(0);
    await expect(page.locator('.quran-bar')).toHaveCount(0);
  });
});
