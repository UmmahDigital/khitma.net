import { expect, Page, test } from '@playwright/test';
import { joinedGroups, openApp, readLocalStorage, recordedEvents, recordEventsAcrossReloads } from '../support/app';
import { getDoc, setDoc } from '../support/firestore';
import { ajzaMap, buildAjza, createSequentialGroup, JUZ_STATUS, JuzSpec, newGroupId } from '../support/fixtures';

// The reminder in the group's chat carries a link where each reader taps her name to say her juz is done: many readers
// never open the app again after an organiser put their name in it, and khitmas stop at 26 to 29 of 30 waiting for them.

const { BOOKED, DONE } = JUZ_STATUS;
const ADMIN = 'أبو أحمد';

/** 27 ajza read; سمية, نور and عبير are still reading. */
const NEARLY: Record<number, JuzSpec> = {
  ...Object.fromEntries(Array.from({ length: 30 }, (_, i) => [i + 1, { owner: `قارئة ${i + 1}`, status: DONE }])),
  6: { owner: 'نور', status: BOOKED },
  8: { owner: 'عبير', status: BOOKED },
  9: { owner: 'سمية', status: BOOKED },
};

const link = (groupId: string) => `/group/${groupId}?r=e2eshare&check=1`;

async function storedJuz(groupId: string, juzNumber: number) {
  const juz = (await getDoc(`groups/${groupId}`))!.ajza[String(juzNumber - 1)];
  return { owner: juz.owner ?? '', status: juz.status };
}

async function checkOff(page: Page, name: string) {
  await page.locator('.check-off').getByRole('button', { name }).click();
  await page.getByRole('button', { name: 'نعم، أتممته' }).click();
}

test.describe('the reminder’s link', () => {
  test('lists who is still reading: she taps her name, confirms, and it’s done', async ({ page }) => {
    const groupId = newGroupId('check');
    await createSequentialGroup(groupId, { title: 'ختمة قرآن يومية', author: ADMIN, cycle: 20, assigned: NEARLY });
    await recordEventsAcrossReloads(page);
    await openApp(page, link(groupId));

    const card = page.locator('.check-off');
    await expect(card.getByRole('heading', { name: 'أتممت جزءك؟' })).toBeVisible();
    await expect(card.locator('.check-name')).toHaveText(['6 نور', '8 عبير', '9 سمية']);
    // Nothing to type.
    await expect(page.getByLabel('اسمك')).toHaveCount(0);

    await card.getByRole('button', { name: 'سمية' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('heading', { name: 'سمية' })).toBeVisible();
    await expect(dialog).toContainText('هل أتممت قراءة الجزء 9؟');
    await dialog.getByRole('button', { name: 'ليس بعد' }).click();
    await expect(dialog).toHaveCount(0);
    expect(await storedJuz(groupId, 9)).toEqual({ owner: 'سمية', status: BOOKED });

    await checkOff(page, 'سمية');
    await expect(page.locator('.finished-line')).toHaveText('أتممت قراءة الجزء 9، تقبّل الله منك');
    // Saved before the page says so: people close it at once.
    expect(await storedJuz(groupId, 9)).toEqual({ owner: 'سمية', status: DONE });
    // This phone knows her from now on.
    expect(await readLocalStorage(page, 'groups')).toMatchObject({ [groupId]: { isJoined: true, username: 'سمية' } });
    const names = (await recordedEvents(page)).map(([name]) => name);
    expect(names.filter((name) => name === 'juz_done' || name === 'check_link_done')).toEqual(['juz_done', 'check_link_done']);

    // The others are still to come, on their own phones.
    expect(await storedJuz(groupId, 6)).toEqual({ owner: 'نور', status: BOOKED });
  });

  test('on a phone that has joined, it opens her own juz', async ({ page }) => {
    const groupId = newGroupId('check-joined');
    await createSequentialGroup(groupId, { author: ADMIN, assigned: NEARLY });
    await openApp(page, link(groupId), { storage: { groups: joinedGroups({ [groupId]: 'نور' }) } });
    await expect(page).toHaveURL(new RegExp(`/group/${groupId}/dashboard$`));
    await expect(page.getByRole('button', { name: 'أتممت قراءة جزء 6' })).toBeVisible();
  });

  test('«اسمي ليس هنا» leads to joining as usual, and so do the invitation’s link and a khitma nobody is reading', async ({ browser }) => {
    const groupId = newGroupId('check-other');
    const complete = newGroupId('check-complete');
    await createSequentialGroup(groupId, { author: ADMIN, assigned: NEARLY });
    await createSequentialGroup(complete, { author: ADMIN, assigned: { ...NEARLY, 6: NEARLY[1], 8: NEARLY[1], 9: NEARLY[1] } });
    for (const [why, path] of [['not listed', link(groupId)], ['an invitation', `/group/${groupId}?r=e2eshare`], ['nobody reading', link(complete)]]) {
      const page = await browser.newPage();
      await openApp(page, path);
      if (why === 'not listed') {
        await page.getByRole('button', { name: 'اسمي ليس هنا' }).click();
      }
      await expect(page.getByLabel('اسمك'), why).toBeVisible();
      await expect(page.locator('.check-off'), why).toHaveCount(0);
      await page.context().close();
    }
  });

  test('a round that starts while she confirms keeps the new reader’s juz, and shows hers', async ({ page }) => {
    const groupId = newGroupId('check-round');
    await createSequentialGroup(groupId, { author: ADMIN, cycle: 20, assigned: NEARLY });
    await recordEventsAcrossReloads(page);
    await openApp(page, link(groupId));
    await page.locator('.check-off').getByRole('button', { name: 'سمية' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();

    const next = { ...NEARLY, 9: { owner: 'عبير', status: BOOKED }, 10: { owner: 'سمية', status: BOOKED } };
    await setDoc(`groups/${groupId}`, { title: 'ختمة', description: '', author: ADMIN, type: 'SEQUENTIAL', cycle: 21, authorId: '', ajza: ajzaMap(buildAjza(next)) });
    await page.getByRole('button', { name: 'نعم، أتممته' }).click();

    await expect(page.getByText('بدأت ختمة جديدة، فلم يُسجَّل التغيير على الجزء 9. جزؤك فيها 10.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'أتممت قراءة جزء 10' })).toBeVisible();
    expect(await storedJuz(groupId, 9)).toEqual({ owner: 'عبير', status: BOOKED });
    // Nothing was finished, so nothing counts as finished.
    expect((await recordedEvents(page)).filter(([name]) => name === 'juz_done' || name === 'check_link_done')).toEqual([]);
  });

  test('the last juz completes the khitma', async ({ page }) => {
    const groupId = newGroupId('check-last');
    await createSequentialGroup(groupId, { author: ADMIN, assigned: { ...NEARLY, 6: NEARLY[1], 8: NEARLY[1] } });
    await recordEventsAcrossReloads(page);
    await openApp(page, link(groupId));
    await checkOff(page, 'سمية');
    await expect(page.locator('app-khitma-done-celebration')).toBeVisible();
    expect(Object.keys((await getDoc(`groups/${groupId}`))!.completedRounds)).toEqual(['0']);
    expect((await recordedEvents(page)).filter(([name]) => name === 'khitma_completed')).toHaveLength(1);
  });
});
