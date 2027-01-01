import { expect, test } from '@playwright/test';
import { joinedGroups, openApp } from '../support/app';
import { getDoc, setDoc } from '../support/firestore';
import { ajzaMap, buildAjza, createSequentialGroup, JUZ_STATUS, newGroupId } from '../support/fixtures';

// Many readers are in several khitmas, and move between them from the home page.

const { BOOKED, DONE } = JUZ_STATUS;
const ADMIN = 'أبو أحمد';

test('a change in the khitma left behind doesn’t take over the page of the one open now', async ({ page }) => {
  const first = newGroupId('two-first');
  const second = newGroupId('two-second');
  const juz = { 5: { owner: 'سارة', status: BOOKED } };
  await createSequentialGroup(first, { title: 'ختمة العائلة', author: ADMIN, assigned: juz });
  await createSequentialGroup(second, { title: 'ختمة الجيران', author: ADMIN, assigned: juz });

  await openApp(page, `/group/${first}`, { storage: { groups: joinedGroups({ [first]: 'سارة', [second]: 'سارة' }) } });
  await expect(page.locator('.khitma-info .title')).toContainText('ختمة العائلة');
  await page.getByRole('link', { name: 'ختمة.نت' }).click();
  await page.getByRole('link', { name: 'ختمة الجيران' }).click();
  await expect(page.locator('.khitma-info .title')).toContainText('ختمة الجيران');

  // Someone else changes the first khitma.
  const changed = buildAjza({ ...juz, 9: { owner: 'هدى', status: DONE } });
  await setDoc(`groups/${first}`, { title: 'ختمة العائلة', description: '', author: ADMIN, type: 'SEQUENTIAL', cycle: 0, authorId: '', ajza: ajzaMap(changed) });
  await page.waitForTimeout(1500);
  await expect(page.locator('.khitma-info .title')).toContainText('ختمة الجيران');

  await page.getByRole('button', { name: 'أتممت قراءة جزء 5' }).click();
  await page.getByRole('button', { name: 'نعم، أتممته' }).click();
  await expect.poll(async () => (await getDoc(`groups/${second}`))!.ajza['4'].status).toBe(DONE);
  expect((await getDoc(`groups/${first}`))!.ajza['4'].status).toBe(BOOKED);
});
