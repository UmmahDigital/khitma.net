import { expect, Page, test } from '@playwright/test';
import { analyticsEvents, joinedGroups, openApp } from '../support/app';
import { getDoc, setDoc } from '../support/firestore';
import { ajzaMap, buildAjza, createSequentialGroup, JUZ_STATUS, JuzSpec, newGroupId } from '../support/fixtures';

// What a member sees once her juz is read: a line that says so whenever she comes back, and, in a khitma that has gone
// round many times, in place of the questions that help a new one. Those members open it every day, press «أتممت» and
// leave, so the button stays where their thumb knows it.

const { IDLE, BOOKED, DONE } = JUZ_STATUS;
const ADMIN = 'أبو أحمد';
const LINE = 'أتممت قراءة الجزء 5، تقبّل الله منك';

/** Every juz is another reader's, except those given. */
function everyone(except: Record<number, JuzSpec>): Record<number, JuzSpec> {
  const others = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [i + 1, { owner: `قارئة ${i + 1}`, status: BOOKED }]));
  return { ...others, ...except };
}

async function open(page: Page, groupId: string, username = 'سارة') {
  await openApp(page, `/group/${groupId}`, { storage: { groups: joinedGroups({ [groupId]: username }) } });
  await expect(page.locator('app-juz-grid app-juz-toggle')).toHaveCount(30);
}

async function finish(page: Page, juzNumber: number) {
  await page.getByRole('button', { name: `أتممت قراءة جزء ${juzNumber}` }).click();
  await page.getByRole('button', { name: 'نعم، أتممته' }).click();
}

async function storedJuz(groupId: string, juzNumber: number) {
  const juz = (await getDoc(`groups/${groupId}`))!.ajza[String(juzNumber - 1)];
  return { owner: juz.owner ?? '', status: juz.status };
}

test.describe('after finishing a juz', () => {
  test('from a khitma’s 11th round, the thanks are one line, without questions; until then nothing changed', async ({ browser }) => {
    for (const [cycle, longRunning] of [[9, false], [10, true]] as const) {
      const page = await browser.newPage();
      const groupId = newGroupId(`finished-${cycle}`);
      await createSequentialGroup(groupId, { author: ADMIN, cycle, assigned: everyone({ 5: { owner: 'سارة', status: BOOKED } }) });
      await open(page, groupId);
      await expect(page.getByRole('button', { name: 'ذكّرني بقراءته' })).toHaveCount(longRunning ? 0 : 1);

      await finish(page, 5);
      await expect.poll(() => storedJuz(groupId, 5)).toEqual({ owner: 'سارة', status: DONE });
      await expect(page.locator('.next-juz-offer')).toHaveCount(longRunning ? 0 : 1);
      await expect(page.locator('.finished-line')).toHaveCount(longRunning ? 1 : 0);
      if (longRunning) {
        await expect(page.locator('.finished-line')).toHaveText(LINE);
      }
      await page.context().close();
    }
  });

  test('a free juz is still offered, however long the khitma has run', async ({ page }) => {
    const groupId = newGroupId('finished-offer');
    await createSequentialGroup(groupId, { author: ADMIN, cycle: 40, assigned: everyone({ 5: { owner: 'سارة', status: BOOKED }, 8: { owner: '', status: IDLE } }) });
    await open(page, groupId);
    await finish(page, 5);
    await expect(page.locator('.next-juz-offer')).toContainText('هل تقرأ الجزء 8 أيضًا؟');
    await expect(page.locator('.finished-line')).toHaveCount(0);
  });

  test('coming back later, the page says the juz was finished', async ({ browser }) => {
    const groupId = newGroupId('finished-back');
    await createSequentialGroup(groupId, {
      author: ADMIN,
      assigned: everyone({
        5: { owner: 'سارة', status: DONE },
        6: { owner: 'مريم', status: DONE }, 7: { owner: 'مريم', status: DONE },
        8: { owner: 'هدى', status: DONE }, 9: { owner: 'هدى', status: BOOKED },
      }),
    });
    const lines = { 'سارة': LINE, 'مريم': 'أتممت قراءة أجزائك، تقبّل الله منك', 'هدى': null, 'قارئة 10': null };
    for (const [name, line] of Object.entries(lines)) {
      const page = await browser.newPage();
      await open(page, groupId, name);
      if (line) {
        await expect(page.locator('.finished-line'), name).toHaveText(line);
      } else {
        // Still a juz to read: its button, and nothing pushed above it.
        await expect(page.getByRole('button', { name: /^أتممت قراءة جزء/ }), name).toBeVisible();
        await expect(page.locator('.finished-line'), name).toHaveCount(0);
      }
      await page.context().close();
    }
  });

  test('«أتممت» stays where it was, for the reader, the admin, and the next of two ajza', async ({ browser }) => {
    const groupId = newGroupId('finished-place');
    await createSequentialGroup(groupId, {
      author: ADMIN,
      cycle: 312,
      assigned: everyone({ 1: { owner: ADMIN, status: BOOKED }, 5: { owner: 'سارة', status: BOOKED }, 20: { owner: 'سارة', status: BOOKED } }),
    });
    const place = async (page: Page, juz: number) => {
      const box = (await page.getByRole('button', { name: `أتممت قراءة جزء ${juz}` }).boundingBox())!;
      return [box.x, box.y, box.width, box.height].map(Math.round);
    };
    const reader = await browser.newPage();
    await open(reader, groupId);
    await expect.poll(() => place(reader, 5)).toEqual([116, 299, 166, 56]);
    await finish(reader, 5);
    await expect(reader.locator('.finished-line')).toHaveText(LINE);
    await expect.poll(() => place(reader, 20)).toEqual([116, 299, 166, 56]);

    const admin = await browser.newPage();
    await open(admin, groupId, ADMIN);
    await expect.poll(() => place(admin, 1)).toEqual([116, 347, 166, 56]);
    await Promise.all([reader.context().close(), admin.context().close()]);
  });

  test('the thanks leave with the round they were for', async ({ page }) => {
    const groupId = newGroupId('finished-next-round');
    const group = { title: 'ختمة', description: '', author: ADMIN, type: 'SEQUENTIAL', authorId: '' };
    await createSequentialGroup(groupId, { author: ADMIN, cycle: 20, assigned: everyone({ 5: { owner: 'سارة', status: BOOKED } }) });
    await open(page, groupId);
    await finish(page, 5);
    await expect(page.locator('.finished-line')).toHaveText(LINE);

    const next = everyone({ 5: { owner: 'قارئة 4', status: BOOKED }, 6: { owner: 'سارة', status: BOOKED } });
    await setDoc(`groups/${groupId}`, { ...group, cycle: 21, ajza: ajzaMap(buildAjza(next)) });
    await expect(page.getByRole('button', { name: 'أتممت قراءة جزء 6' })).toBeVisible();
    await expect(page.locator('.finished-line')).toHaveCount(0);
  });
});

test.describe('giving a juz back', () => {
  test('can be undone for a few seconds, without a question first', async ({ page }) => {
    const groupId = newGroupId('undo-giveup');
    await createSequentialGroup(groupId, { author: ADMIN, assigned: { 5: { owner: 'سارة', status: BOOKED } } });
    await open(page, groupId);
    await page.getByRole('button', { name: 'تنازل عن الجزء' }).click();
    await expect.poll(() => storedJuz(groupId, 5)).toEqual({ owner: '', status: IDLE });

    const message = page.locator('mat-snack-bar-container');
    await expect(message).toContainText('أصبح الجزء 5 متاحًا لغيرك');
    await message.getByRole('button', { name: 'تراجع' }).click();
    await expect.poll(() => storedJuz(groupId, 5)).toEqual({ owner: 'سارة', status: BOOKED });
    await expect(page.getByRole('button', { name: 'أتممت قراءة جزء 5' })).toBeVisible();
    expect(await analyticsEvents(page)).toContainEqual(['giveup_undone', expect.anything()]);
  });

  test('can’t be undone once someone else has taken it', async ({ browser }) => {
    const groupId = newGroupId('undo-taken');
    await createSequentialGroup(groupId, { author: ADMIN, assigned: { 5: { owner: 'سارة', status: BOOKED } } });
    const page = await browser.newPage();
    const other = await browser.newPage();
    await Promise.all([open(page, groupId), open(other, groupId, 'هدى')]);

    await page.getByRole('button', { name: 'تنازل عن الجزء' }).click();
    await expect(page.locator('mat-snack-bar-container')).toBeVisible();
    await expect(other.locator('app-juz-grid .juz-toggle').nth(4)).toHaveClass(/idle/);
    await other.locator('app-juz-grid app-juz-toggle').nth(4).click();

    await expect(page.locator('mat-snack-bar-container')).toHaveCount(0);
    expect(await storedJuz(groupId, 5)).toEqual({ owner: 'هدى', status: BOOKED });
    await Promise.all([page.context().close(), other.context().close()]);
  });
});
