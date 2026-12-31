import { expect, test } from '@playwright/test';
import { joinedGroups, openApp } from '../support/app';
import { createSameTaskGroup, createSequentialGroup, JUZ_STATUS, newGroupId } from '../support/fixtures';

const ADMIN = 'أبو أحمد';

test('an open dialog sits above the page and dims it', async ({ page }) => {
  const groupId = newGroupId('dialog-overlay');
  await createSameTaskGroup(groupId, { author: ADMIN });

  await openApp(page, `/group/${groupId}`, { storage: { groups: joinedGroups({ [groupId]: ADMIN }) } });
  await page.getByText('أدوات مسؤول المجموعة').click();
  await page.getByRole('button', { name: 'مهمّة جديدة' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();

  // Above the page's own z-indexed elements, such as the progress circle (2 and 3).
  await expect(page.locator('.cdk-overlay-container')).toHaveCSS('z-index', '1000');
  await expect(page.locator('.cdk-overlay-backdrop')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0.32)');
});

test('a question’s first answer looks pressed only for someone using a keyboard', async ({ page }) => {
  test.skip(!!test.info().project.metadata?.oldestSupportedBrowser, 'Browsers without :focus-visible keep the look they had.');
  const groupId = newGroupId('dialog-focus');
  await createSequentialGroup(groupId, { author: ADMIN, assigned: { 5: { owner: 'سارة', status: JUZ_STATUS.BOOKED } } });
  await openApp(page, `/group/${groupId}`, { storage: { groups: joinedGroups({ [groupId]: 'سارة' }) } });
  const done = page.getByRole('button', { name: 'أتممت قراءة جزء 5' });
  const notYet = page.getByRole('button', { name: 'ليس بعد' });
  const shade = () => notYet.evaluate((button) => getComputedStyle(button.querySelector('.mat-mdc-button-persistent-ripple')!, '::before').opacity);

  await done.tap();
  // The dialog gives it the focus either way, so a keyboard starts there.
  await expect(notYet).toBeFocused();
  await expect.poll(shade).toBe('0');
  // As much room below the answers as beside them.
  const surface = (await page.locator('.mat-mdc-dialog-surface').boundingBox())!;
  const answer = (await notYet.boundingBox())!;
  expect(Math.round(surface.y + surface.height - answer.y - answer.height)).toBe(22);
  await notYet.tap();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await page.keyboard.press('Tab');
  await done.focus();
  await page.keyboard.press('Enter');
  await expect(notYet).toBeFocused();
  await expect.poll(async () => Number(await shade())).toBeGreaterThan(0);
});

test('on a phone on its side, a juz’s choices can all be reached', async ({ page }) => {
  // As reported from a phone: 784x247 under the browser's bars.
  await page.setViewportSize({ width: 784, height: 247 });
  const groupId = newGroupId('dialog-landscape');
  await createSequentialGroup(groupId, { author: ADMIN, assigned: { 5: { owner: 'سارة', status: JUZ_STATUS.BOOKED } } });
  await openApp(page, `/group/${groupId}`, { storage: { groups: joinedGroups({ [groupId]: ADMIN }) } });
  await page.locator('app-juz-grid .juz-button').nth(4).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  for (const name of ['تمّت قراءته', 'إتاحته لقارئ آخر', 'إلغاء']) {
    const box = (await dialog.getByRole('button', { name }).boundingBox())!;
    expect(box.y, name).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height, name).toBeLessThanOrEqual(247);
  }
});
