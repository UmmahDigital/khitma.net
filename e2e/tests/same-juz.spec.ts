import { BrowserContext, expect, Page, test } from '@playwright/test';
import { analyticsEvents, joinedGroups, openApp } from '../support/app';
import { forwardFirestore } from '../support/forwarder';
import { getDoc, setDoc } from '../support/firestore';
import { ajzaMap, buildAjza, createSequentialGroup, JUZ_STATUS, JuzSpec, newGroupId } from '../support/fixtures';

// Two people take the same free juz at once, or one does on a page that hasn't heard yet: the second name silently
// replaced the first, whose juz was gone. Each change to a juz now says whose it was on the screen, and the rules
// (firestore.rules) refuse it when it is another reader's by then.

const { IDLE, BOOKED, DONE } = JUZ_STATUS;
const ADMIN = 'أبو أحمد';
const DOCUMENTS = 'http://127.0.0.1:8080/v1/projects/demo-khitma/databases/(default)/documents';

/** A phone with the khitma open, which then loses its connection: what others change next, it hasn't heard. */
async function openThenLoseConnection(context: BrowserContext, groupId: string, username: string): Promise<Page> {
  const page = await context.newPage();
  await openApp(page, `/group/${groupId}`, { storage: { groups: joinedGroups({ [groupId]: username }) } });
  await expect(page.locator('app-juz-grid .juz-button')).toHaveCount(30);
  await context.setOffline(true);
  return page;
}

async function meanwhile(groupId: string, assigned: Record<number, JuzSpec>) {
  const { id, ...group } = (await getDoc(`groups/${groupId}`))!;
  await setDoc(`groups/${groupId}`, { ...group, ajza: ajzaMap(buildAjza(assigned)) });
}

async function storedJuz(groupId: string, juzNumber: number) {
  const juz = (await getDoc(`groups/${groupId}`))!.ajza[String(juzNumber - 1)];
  return [juz.owner ?? '', juz.status];
}

test.describe('a juz that has changed hands', () => {
  test('taken by someone else first: it stays theirs, and she is told to choose another', async ({ browser }) => {
    const groupId = newGroupId('same-juz');
    await createSequentialGroup(groupId, { author: ADMIN });
    const context = await browser.newContext();
    const page = await openThenLoseConnection(context, groupId, 'سارة');
    await meanwhile(groupId, { 5: { owner: 'هدى', status: BOOKED } });
    await page.locator('app-juz-grid .juz-button').nth(4).click();
    await expect(page.getByRole('button', { name: 'أتممت قراءة جزء 5' })).toBeVisible();

    await context.setOffline(false);
    await expect(page.getByText('سبقك قارئ آخر إلى الجزء 5. اختر جزءًا آخر.')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole('button', { name: 'أتممت قراءة جزء 5' })).toHaveCount(0);
    expect(await storedJuz(groupId, 5)).toEqual(['هدى', BOOKED]);
    expect(await analyticsEvents(page)).toContainEqual(['juz_change_refused', expect.objectContaining({ reason: 'other_reader' })]);

    await page.locator('app-juz-grid .juz-button').nth(5).click();
    await expect.poll(() => storedJuz(groupId, 6)).toEqual(['سارة', BOOKED]);
    await context.close();
  });

  // A loss of connection the phone doesn't notice: saving works again before Firestore listens again, so the page still
  // shows what it knew before. It contradicted the message, and the reason was taken from it.
  for (const [what, cycle, message] of [
    ['taken', 3, 'سبقك قارئ آخر إلى الجزء 5. اختر جزءًا آخر.'],
    ['in a new round', 4, 'بدأت ختمة جديدة، فلم يُسجَّل التغيير على الجزء 5.'],
  ] as const) {
    test(`${what}, when the phone didn’t notice that it was offline: she is told why, and sees whose it is`, async ({ page }) => {
      const groupId = newGroupId('same-juz-unnoticed');
      await createSequentialGroup(groupId, { author: ADMIN, cycle: 3 });
      const connection = await forwardFirestore(page);
      await openApp(page, `/group/${groupId}`, { storage: { groups: joinedGroups({ [groupId]: 'سارة' }) } });
      await expect(page.locator('app-juz-grid .juz-button')).toHaveCount(30);
      connection.cut();
      const { id, ...group } = (await getDoc(`groups/${groupId}`))!;
      await setDoc(`groups/${groupId}`, { ...group, cycle, ajza: ajzaMap(buildAjza({ 5: { owner: 'هدى', status: BOOKED } })) });
      await page.locator('app-juz-grid .juz-button').nth(4).click();
      await expect(page.getByRole('button', { name: 'أتممت قراءة جزء 5' })).toBeVisible();
      await page.waitForTimeout(1000);

      connection.restore();
      await expect(page.getByText(message)).toBeVisible({ timeout: 20_000 });
      await expect(page.locator('app-juz-grid .juz-toggle').nth(4)).toHaveClass(/booked/, { timeout: 3000 });
      await expect(page.getByRole('button', { name: 'أتممت قراءة جزء 5' })).toHaveCount(0);
      expect(await storedJuz(groupId, 5)).toEqual(['هدى', BOOKED]);
      connection.close();
    });
  }

  test('given to someone else while she read: her «أتممت» doesn’t take it back, and isn’t thanked for', async ({ browser }) => {
    const groupId = newGroupId('same-juz-given');
    const others = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [i + 1, { owner: `قارئة ${i + 1}`, status: BOOKED }]));
    await createSequentialGroup(groupId, { author: ADMIN, cycle: 20, assigned: { ...others, 5: { owner: 'سارة', status: BOOKED } } });
    const context = await browser.newContext();
    const page = await openThenLoseConnection(context, groupId, 'سارة');
    await meanwhile(groupId, { ...others, 5: { owner: 'هدى', status: BOOKED } });
    await page.getByRole('button', { name: 'أتممت قراءة جزء 5' }).click();
    await page.getByRole('button', { name: 'نعم، أتممته' }).click();
    await expect(page.locator('.finished-line')).toBeVisible();

    await context.setOffline(false);
    await expect(page.getByText('أصبح الجزء 5 لقارئ آخر، فلم يُسجَّل التغيير.')).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('.finished-line')).toHaveCount(0);
    expect(await storedJuz(groupId, 5)).toEqual(['هدى', BOOKED]);
    await context.close();
  });

  test('freed by an organiser while she read: her «أتممت» still counts, from the Quran page too', async ({ browser }) => {
    const groupId = newGroupId('same-juz-freed');
    await createSequentialGroup(groupId, { author: ADMIN, assigned: { 5: { owner: 'سارة', status: BOOKED }, 7: { owner: 'سارة', status: BOOKED } } });
    const context = await browser.newContext();
    const page = await openThenLoseConnection(context, groupId, 'سارة');
    await meanwhile(groupId, { 7: { owner: 'سارة', status: BOOKED } });
    await page.getByRole('button', { name: 'أتممت قراءة جزء 5' }).click();
    await page.getByRole('button', { name: 'نعم، أتممته' }).click();
    await context.setOffline(false);
    await expect.poll(() => storedJuz(groupId, 5), { timeout: 20_000 }).toEqual(['سارة', DONE]);

    await page.locator('.quran-explorer-btn').click();
    await page.getByRole('button', { name: 'أتممت قراءة جزء 7' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await meanwhile(groupId, { 5: { owner: 'سارة', status: DONE } });
    // The bar has heard: juz 7 is nobody's.
    await expect(page.locator('.quran-bar .quran-done')).toHaveCount(0);
    await page.getByRole('button', { name: 'نعم، أتممته' }).click();
    await expect.poll(() => storedJuz(groupId, 7)).toEqual(['سارة', DONE]);
    await expect(page.getByText('لقارئ آخر')).toHaveCount(0);
    await context.close();
  });

  test('hers already, from her other phone or sent twice: she is told nothing', async ({ browser }) => {
    const groupId = newGroupId('same-juz-hers');
    await createSequentialGroup(groupId, { author: ADMIN });
    const context = await browser.newContext();
    const page = await openThenLoseConnection(context, groupId, 'سارة');
    await page.locator('app-juz-grid .juz-button').nth(4).click();
    // Refused by the server, as the second of two copies would be: the juz isn't free any more, it is hers.
    await meanwhile(groupId, { 5: { owner: 'سارة', status: BOOKED } });
    await context.setOffline(false);
    // Its answer is known once the next change is saved: changes are sent in order.
    await page.locator('app-juz-grid .juz-button').nth(6).click();
    await expect.poll(() => storedJuz(groupId, 7), { timeout: 20_000 }).toEqual(['سارة', BOOKED]);
    await expect(page.getByRole('button', { name: 'أتممت قراءة جزء 5' })).toBeVisible();
    await expect(page.locator('mat-snack-bar-container')).toHaveCount(0);
    expect((await analyticsEvents(page)).filter(([name]) => name === 'juz_change_refused')).toEqual([]);

    await page.getByRole('button', { name: 'أتممت قراءة جزء 5' }).click();
    await page.getByRole('button', { name: 'نعم، أتممته' }).click();
    await expect.poll(() => storedJuz(groupId, 5)).toEqual(['سارة', DONE]);
    await context.close();
  });

  test('given back, then taken: «تراجع» doesn’t take it from its new reader', async ({ browser }) => {
    const groupId = newGroupId('same-juz-undo');
    await createSequentialGroup(groupId, { author: ADMIN, assigned: { 5: { owner: 'سارة', status: BOOKED } } });
    const context = await browser.newContext();
    const page = await context.newPage();
    await openApp(page, `/group/${groupId}`, { storage: { groups: joinedGroups({ [groupId]: 'سارة' }) } });
    await page.getByRole('button', { name: 'تنازل عن الجزء' }).click();
    await expect.poll(() => storedJuz(groupId, 5)).toEqual(['', IDLE]);
    await context.setOffline(true);
    await meanwhile(groupId, { 5: { owner: 'هدى', status: BOOKED } });
    await page.locator('mat-snack-bar-container').getByRole('button', { name: 'تراجع' }).click();
    await context.setOffline(false);
    await expect(page.getByText('سبقك قارئ آخر إلى الجزء 5')).toBeVisible({ timeout: 20_000 });
    expect(await storedJuz(groupId, 5)).toEqual(['هدى', BOOKED]);
    await context.close();
  });

  test('a name typed for a free juz doesn’t replace the reader who took it meanwhile; typed again, it does', async ({ page }) => {
    const groupId = newGroupId('same-juz-rename');
    await createSequentialGroup(groupId, { author: ADMIN });
    await openApp(page, `/group/${groupId}`, { storage: { groups: joinedGroups({ [groupId]: ADMIN }) } });
    const row = page.locator('app-juz-list app-juz').nth(4);
    await row.locator('input').fill('نور');
    await meanwhile(groupId, { 5: { owner: 'هدى', status: BOOKED } });
    await expect(page.locator('app-juz-grid .juz-toggle').nth(4)).toHaveClass(/booked/);
    await row.getByRole('button', { name: 'حفظ' }).click();

    await expect(page.getByText('أصبح الجزء 5 لقارئ آخر، فلم يُسجَّل التغيير.')).toBeVisible();
    await expect(row.locator('input')).toHaveValue('هدى');
    expect(await storedJuz(groupId, 5)).toEqual(['هدى', BOOKED]);

    // She sees whose it is now, and means it. A second change after that one works too.
    for (const name of ['نور', 'عبير']) {
      await row.locator('input').fill(name);
      await row.getByRole('button', { name: 'حفظ' }).click();
      await expect.poll(() => storedJuz(groupId, 5)).toEqual([name, BOOKED]);
    }
  });

  test('a name saved with the space a keyboard adds: it is saved without it, and the row says so', async ({ page }) => {
    const groupId = newGroupId('same-juz-space');
    await createSequentialGroup(groupId, { author: ADMIN });
    await openApp(page, `/group/${groupId}`, { storage: { groups: joinedGroups({ [groupId]: ADMIN }) } });
    const row = page.locator('app-juz-list app-juz').nth(4);
    for (const name of ['نور ', 'عبير ']) {
      await row.locator('input').fill(name);
      await row.getByRole('button', { name: 'حفظ' }).click();
      await expect.poll(() => storedJuz(groupId, 5)).toEqual([name.trim(), BOOKED]);
      await expect(row.getByRole('button', { name: 'حفظ' })).toHaveCount(0);
      await expect(row.locator('input')).toHaveValue(name.trim());
    }
  });

  test('several marked at once: the one that changed hands stays its reader’s, and the others are marked', async ({ browser }) => {
    const groupId = newGroupId('same-juz-several');
    const readers = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [i + 1, { owner: `قارئة ${i + 1}`, status: BOOKED }]));
    await createSequentialGroup(groupId, { author: ADMIN, assigned: readers });
    const context = await browser.newContext();
    const page = await openThenLoseConnection(context, groupId, ADMIN);
    await meanwhile(groupId, { ...readers, 5: { owner: 'هدى', status: BOOKED } });
    await page.getByRole('button', { name: 'تسجيل إتمام عدّة أجزاء' }).click();
    for (const juz of [4, 5, 6]) {
      await page.locator('app-juz-grid .juz-button').nth(juz - 1).click();
    }
    await page.getByRole('button', { name: 'تسجيل إتمام 3 أجزاء' }).click();
    await context.setOffline(false);
    await expect(page.getByText('أصبح الجزء 5 لقارئ آخر، فلم يُسجَّل التغيير.')).toBeVisible({ timeout: 20_000 });
    expect(await storedJuz(groupId, 4)).toEqual(['قارئة 4', DONE]);
    expect(await storedJuz(groupId, 5)).toEqual(['هدى', BOOKED]);
    expect(await storedJuz(groupId, 6)).toEqual(['قارئة 6', DONE]);
    await context.close();
  });

  test('…also when the organiser has gone to another khitma by then, which stays as it is', async ({ browser }) => {
    const [groupId, other] = [newGroupId('same-juz-left'), newGroupId('same-juz-other')];
    const readers = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [i + 1, { owner: `قارئة ${i + 1}`, status: BOOKED }]));
    await createSequentialGroup(groupId, { title: 'ختمة أولى', author: ADMIN, assigned: readers });
    await createSequentialGroup(other, { title: 'ختمة ثانية', author: ADMIN, assigned: { 4: { owner: 'نور', status: BOOKED } } });
    const before = await getDoc(`groups/${other}`);
    const context = await browser.newContext();
    const page = await context.newPage();
    // Both are on the phone.
    await openApp(page, `/group/${other}`, { storage: { groups: joinedGroups({ [other]: ADMIN, [groupId]: ADMIN }) } });
    await expect(page.locator('app-juz-grid .juz-button')).toHaveCount(30);
    await page.goto(`/group/${groupId}`);
    await expect(page.locator('.khitma-info .title')).toContainText('ختمة أولى');
    await context.setOffline(true);
    await meanwhile(groupId, { ...readers, 5: { owner: 'هدى', status: BOOKED } });
    await page.getByRole('button', { name: 'تسجيل إتمام عدّة أجزاء' }).click();
    for (const juz of [4, 5, 6]) {
      await page.locator('app-juz-grid .juz-button').nth(juz - 1).click();
    }
    await page.getByRole('button', { name: 'تسجيل إتمام 3 أجزاء' }).click();
    await page.getByRole('link', { name: 'ختمة.نت' }).click();
    await page.getByRole('link', { name: /ختمة ثانية/ }).click();
    await expect(page.locator('.khitma-info .title')).toContainText('ختمة ثانية');

    await context.setOffline(false);
    await expect.poll(() => storedJuz(groupId, 4), { timeout: 20_000 }).toEqual(['قارئة 4', DONE]);
    expect(await storedJuz(groupId, 5)).toEqual(['هدى', BOOKED]);
    expect(await storedJuz(groupId, 6)).toEqual(['قارئة 6', DONE]);
    await expect(page.locator('app-juz-grid .juz-toggle.done')).toHaveCount(0);
    expect(await getDoc(`groups/${other}`)).toEqual(before);
    await context.close();
  });

  // The number of a round just started stood over the last one's names until the page heard of the new ones.
  test('a round started on a page that isn’t hearing: the last round’s names aren’t written into it', async ({ page }) => {
    const groupId = newGroupId('same-juz-next-round');
    const readers = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [i + 1, { owner: `قارئة ${i + 1}`, status: BOOKED }]));
    await createSequentialGroup(groupId, { author: ADMIN, cycle: 3, assigned: readers });
    const connection = await forwardFirestore(page);
    await openApp(page, `/group/${groupId}`, { storage: { groups: joinedGroups({ [groupId]: ADMIN }) } });
    await expect(page.locator('app-juz-grid .juz-button')).toHaveCount(30);
    connection.cut();
    await page.waitForTimeout(500);
    connection.restore();
    await page.getByText('أدوات مسؤول المجموعة').click();
    await page.locator('.admin-tools').getByRole('button', { name: 'بدء الختمة التالية' }).click();
    await page.getByRole('button', { name: 'بدء', exact: true }).click();
    await expect.poll(async () => (await getDoc(`groups/${groupId}`))!.cycle).toBe(4);

    await page.getByRole('button', { name: 'تسجيل إتمام عدّة أجزاء' }).click();
    for (const juz of [3, 4]) {
      await page.locator('app-juz-grid .juz-button').nth(juz - 1).click();
    }
    // At once, under the message that the round has started.
    await expect(page.locator('.bottom-bar .action-btn')).toHaveText('تسجيل إتمام جزأين');
    await page.evaluate(() => document.querySelector<HTMLElement>('.bottom-bar .action-btn')?.click());
    // It hears of the new round on its own soon after.
    await expect(page.locator('app-juz-list app-juz').nth(2).locator('input')).toHaveValue('قارئة 2', { timeout: 10_000 });
    await expect(page.locator('.khitma-info .title')).toContainText('(ختمة 5)');
    expect((await storedJuz(groupId, 3))[0]).toBe('قارئة 2');
    expect((await storedJuz(groupId, 4))[0]).toBe('قارئة 3');
    connection.close();
  });

  test('the rules: the juz must still be whose it was on the screen; pages that don’t say it work as before', async () => {
    const groupId = newGroupId('same-juz-rules');
    const send = async (id: string, juz: number, owner: string, status: number, last: object) => {
      const map = (o: object): object => ({ mapValue: { fields: Object.fromEntries(Object.entries(o).map(([k, v]) => [k, value(v)])) } });
      const value = (v: unknown): object => (typeof v === 'number' ? { integerValue: String(v) } : typeof v === 'string' ? { stringValue: v } : map(v as object));
      const key = String(juz - 1);
      const response = await fetch(`${DOCUMENTS}/groups/${id}?updateMask.fieldPaths=${encodeURIComponent(`ajza.\`${key}\``)}&updateMask.fieldPaths=lastJuzUpdate`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fields: { ajza: { mapValue: { fields: { [key]: map({ index: juz - 1, owner, status }) } } }, lastJuzUpdate: map(last) } }),
      });
      return response.status;
    };
    await createSequentialGroup(groupId, { author: ADMIN, cycle: 3, assigned: { 5: { owner: 'هدى', status: BOOKED }, 6: { owner: 'سارة', status: BOOKED } } });

    expect(await send(groupId, 5, 'سارة', BOOKED, { round: 3, was: { 4: '' } })).toBe(403);
    expect(await send(groupId, 7, 'سارة', BOOKED, { round: 3, was: { 6: '' } })).toBe(200);
    expect(await send(groupId, 6, 'سارة', DONE, { round: 3, was: { 5: 'سارة' } })).toBe(200);
    expect(await send(groupId, 6, 'سارة', DONE, { round: 2, was: { 5: 'سارة' } })).toBe(403);
    expect(await send(groupId, 5, 'نور', BOOKED, { round: 3, was: { 4: 'هدى' } })).toBe(200);
    // Freed meanwhile, it is nobody else's.
    expect(await send(groupId, 8, 'سارة', DONE, { round: 3, was: { 7: 'سارة' } })).toBe(200);
    // Pages opened before this release send only their round.
    expect(await send(groupId, 5, 'نور', DONE, { round: 3 })).toBe(200);

    // A free juz may hold no name at all.
    const old = newGroupId('same-juz-nameless');
    await createSequentialGroup(old, { author: ADMIN });
    const { id, ...group } = (await getDoc(`groups/${old}`))! as any;
    group.ajza['0'] = { index: 0, status: IDLE };
    await setDoc(`groups/${old}`, group);
    expect(await send(old, 1, 'سارة', BOOKED, { round: 0, was: { 0: '' } })).toBe(200);
  });

  test('a free juz that still holds a name from years ago can be taken', async ({ page }) => {
    const groupId = newGroupId('same-juz-old');
    await createSequentialGroup(groupId, { author: ADMIN });
    const { id, ...group } = (await getDoc(`groups/${groupId}`))! as any;
    group.ajza['2'] = { index: 2, status: IDLE, owner: 'هدى' };
    await setDoc(`groups/${groupId}`, group);
    await openApp(page, `/group/${groupId}`, { storage: { groups: joinedGroups({ [groupId]: 'سارة' }) } });
    await page.locator('app-juz-grid .juz-button').nth(2).click();
    await expect.poll(() => storedJuz(groupId, 3)).toEqual(['سارة', BOOKED]);
    await expect(page.getByRole('button', { name: 'أتممت قراءة جزء 3' })).toBeVisible();
    await expect(page.locator('mat-snack-bar-container')).toHaveCount(0);
  });

  test('a khitma in the oldest format, a list, is protected too', async ({ browser }) => {
    const groupId = newGroupId('same-juz-list');
    await createSequentialGroup(groupId, { author: ADMIN, format: 'array' });
    const context = await browser.newContext();
    const page = await openThenLoseConnection(context, groupId, 'سارة');
    const { id, ...group } = (await getDoc(`groups/${groupId}`))! as any;
    group.ajza[4] = { ...group.ajza[4], owner: 'هدى', status: BOOKED };
    await setDoc(`groups/${groupId}`, group);
    await page.locator('app-juz-grid .juz-button').nth(4).click();
    await context.setOffline(false);
    await expect(page.getByText('سبقك قارئ آخر إلى الجزء 5')).toBeVisible({ timeout: 20_000 });
    expect((await getDoc(`groups/${groupId}`))!.ajza[4].owner).toBe('هدى');
    await page.locator('app-juz-grid .juz-button').nth(5).click();
    await expect.poll(async () => (await getDoc(`groups/${groupId}`))!.ajza[5].owner).toBe('سارة');
    await context.close();
  });
});
