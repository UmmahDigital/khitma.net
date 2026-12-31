import { expect, Page, test } from '@playwright/test';
import { analyticsEvents, joinedGroups, openApp } from '../support/app';
import { getDoc } from '../support/firestore';
import { createSameTaskGroup, createSequentialGroup, JUZ_STATUS, newGroupId } from '../support/fixtures';

// Khitmas whose organiser takes a juz in the first ten minutes are completed four times as often as those whose
// organiser never does: the page after creating one offers it, before the invitation.

const { BOOKED } = JUZ_STATUS;
const row = (page: Page) => page.locator('.start-yourself');

async function createKhitma(page: Page): Promise<string> {
  await openApp(page, '/new?type=onetime');
  await page.getByLabel('عنوان الختمة').fill('ختمة عن روح الحاج محمود رحمه الله');
  await page.getByLabel('اسمك (مسؤول المجموعة)').fill('أم محمود');
  await page.getByRole('button', { name: 'إنشاء الختمة الجماعيّة' }).click();
  await expect(page).toHaveURL(/\/group\/[^/]+\/invite$/);
  return new URL(page.url()).pathname.split('/')[2];
}

test.describe('a new khitma’s organiser starts with their own juz', () => {
  test('in one tap, and the invitation stays on the first screen', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 700 });
    const groupId = await createKhitma(page);
    await expect(row(page)).toContainText('ابدأ بنفسك');
    const whatsapp = page.getByRole('button', { name: 'إرسال عبر واتساب' });
    // A long name on two lines, on a phone whose browser leaves 700px.
    const bottom = async () => (await whatsapp.boundingBox())!.y + (await whatsapp.boundingBox())!.height;
    expect(await bottom()).toBeLessThanOrEqual(640);

    await row(page).getByRole('button', { name: 'أقرأ الجزء 1' }).click();
    await expect.poll(async () => (await getDoc(`groups/${groupId}`))!.ajza['0']).toMatchObject({ owner: 'أم محمود', status: BOOKED });
    await expect(row(page)).toHaveText('الجزء 1، محجوز لك');
    expect(await bottom()).toBeLessThanOrEqual(640);
    expect(await analyticsEvents(page)).toContainEqual(['juz_selected', expect.objectContaining({ source: 'invite', group_id: groupId })]);
  });

  test('or any other juz, from the grid', async ({ page }) => {
    const groupId = await createKhitma(page);
    await expect(page.locator('app-juz-grid')).toHaveCount(0);
    await row(page).getByRole('button', { name: 'جزء آخر' }).click();
    await page.locator('app-juz-grid .juz-button').nth(29).click();
    await expect(row(page)).toHaveText('الجزء 30، محجوز لك');
    await expect.poll(async () => (await getDoc(`groups/${groupId}`))!.ajza['29']).toMatchObject({ owner: 'أم محمود', status: BOOKED });
  });

  test('is offered only to someone in a juz khitma who has none yet', async ({ browser }) => {
    const taken = newGroupId('start-taken');
    const task = newGroupId('start-task');
    await createSequentialGroup(taken, { author: 'أبو أحمد', assigned: { 4: { owner: 'أبو أحمد', status: BOOKED } } });
    await createSameTaskGroup(task, { author: 'أبو أحمد' });
    const joined = { groups: joinedGroups({ [taken]: 'أبو أحمد', [task]: 'أبو أحمد' }) };
    for (const [why, groupId, storage] of [['has one', taken, joined], ['no ajza', task, joined], ['not joined', taken, {}]] as const) {
      const page = await browser.newPage();
      await openApp(page, `/group/${groupId}/invite`, { storage });
      await expect(page.getByRole('button', { name: 'إرسال عبر واتساب' })).toBeVisible();
      await page.waitForTimeout(500);
      await expect(row(page), why).toHaveCount(0);
      await page.context().close();
    }
  });
});
