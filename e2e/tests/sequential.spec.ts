import { expect, Page, test } from '@playwright/test';
import { analyticsEvents, chooseMenuItem, joinedGroups, openApp, readLocalStorage, sharedPayloads } from '../support/app';
import { getDoc } from '../support/firestore';
import { createSequentialGroup, JUZ_STATUS, newGroupId } from '../support/fixtures';

const { IDLE, BOOKED, DONE } = JUZ_STATUS;
const ADMIN = 'أبو أحمد';

async function openDashboard(page: Page, groupId: string, username: string, freezeTime = false) {
  await openApp(page, `/group/${groupId}`, { storage: { groups: joinedGroups({ [groupId]: username }) }, freezeTime });
  await expect(page).toHaveURL(new RegExp(`/group/${groupId}/dashboard$`));
  await expect(page.getByText(`السلام عليكم يا ${username}`)).toBeVisible();
}

function juzToggle(page: Page, juzNumber: number) {
  return page.locator('app-juz-grid app-juz-toggle').nth(juzNumber - 1);
}

/** Reads a juz from Firestore regardless of the group's storage format (map or legacy array). */
async function storedJuz(groupId: string, juzNumber: number) {
  const ajza = (await getDoc(`groups/${groupId}`))!.ajza;
  const juz = Array.isArray(ajza) ? ajza[juzNumber - 1] : ajza[String(juzNumber - 1)];
  return { owner: juz.owner ?? '', status: juz.status };
}

async function storedOwners(groupId: string) {
  const group = await getDoc(`groups/${groupId}`);
  const ajza = Array.isArray(group!.ajza) ? group!.ajza : Object.values<any>(group!.ajza);
  return {
    cycle: group!.cycle,
    ajza: [...ajza].sort((a, b) => a.index - b.index).map((juz) => [juz.owner ?? '', juz.status]),
  };
}

async function openAdminTools(page: Page) {
  await page.getByText('أدوات مسؤول المجموعة').click();
}

async function startNewKhitmah(page: Page, option?: string) {
  await openAdminTools(page);
  await page.getByRole('button', { name: 'بدء الختمة التالية' }).click();
  if (option) {
    // Material keeps the real radio input visually hidden; users tap the option itself.
    await page.locator('mat-radio-button', { hasText: option }).click();
    await expect(page.getByRole('radio', { name: option })).toBeChecked();
  }
  await page.getByRole('button', { name: 'بدء', exact: true }).click();
}

function expectedAjza(assigned: Record<number, [string, number]>) {
  return Array.from({ length: 30 }, (_, i) => assigned[i + 1] ?? ['', IDLE]);
}

test.describe('sequential group: members', () => {
  test('a member books an available juz', async ({ page }) => {
    const groupId = newGroupId('seq-book');
    await createSequentialGroup(groupId, { author: ADMIN, assigned: { 1: { owner: ADMIN, status: DONE } } });

    await openDashboard(page, groupId, 'سارة');
    await expect(page.getByText('اختر أيّ جزء متاح (باللون الأحمر).')).toBeVisible();
    await juzToggle(page, 5).click();

    await expect.poll(() => storedJuz(groupId, 5)).toEqual({ owner: 'سارة', status: BOOKED });
    await expect(page.getByRole('button', { name: 'أتممت قراءة جزء 5' })).toBeVisible();
    await expect(page.locator('a.quran-explorer-btn')).toHaveAttribute('href', `/quran/juz/5?group=${groupId}`);
  });

  test("a member cannot take someone else's juz", async ({ page }) => {
    const groupId = newGroupId('seq-taken');
    await createSequentialGroup(groupId, { author: ADMIN, assigned: { 3: { owner: 'خالد', status: BOOKED } } });

    await openDashboard(page, groupId, 'سارة');
    await juzToggle(page, 3).click();
    await juzToggle(page, 4).click();

    await expect.poll(() => storedJuz(groupId, 4)).toEqual({ owner: 'سارة', status: BOOKED });
    expect(await storedJuz(groupId, 3)).toEqual({ owner: 'خالد', status: BOOKED });
  });

  test('a member marks their juz as finished after confirming', async ({ page }) => {
    const groupId = newGroupId('seq-done');
    await createSequentialGroup(groupId, { author: ADMIN, assigned: { 5: { owner: 'سارة', status: BOOKED } } });

    await openDashboard(page, groupId, 'سارة');
    await page.getByRole('button', { name: 'أتممت قراءة جزء 5' }).click();
    await expect(page.getByText('هل أتممت قراءة الجزء 5؟')).toBeVisible();
    await page.getByRole('button', { name: 'ليس بعد' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(await storedJuz(groupId, 5)).toEqual({ owner: 'سارة', status: BOOKED });

    await page.getByRole('button', { name: 'أتممت قراءة جزء 5' }).click();
    await page.getByRole('button', { name: 'نعم، أتممته' }).click();

    await expect.poll(() => storedJuz(groupId, 5)).toEqual({ owner: 'سارة', status: DONE });
    await expect(page.getByRole('button', { name: 'أتممت قراءة جزء 5' })).toHaveCount(0);
  });

  test('a member gives up their juz', async ({ page }) => {
    const groupId = newGroupId('seq-giveup');
    await createSequentialGroup(groupId, { author: ADMIN, assigned: { 5: { owner: 'سارة', status: BOOKED } } });

    await openDashboard(page, groupId, 'سارة');
    await page.getByRole('button', { name: 'تنازل عن الجزء' }).click();

    await expect.poll(() => storedJuz(groupId, 5)).toEqual({ owner: '', status: IDLE });
  });

  test('the names list shows who has each juz', async ({ page }) => {
    const groupId = newGroupId('seq-names');
    await createSequentialGroup(groupId, { author: ADMIN, assigned: { 2: { owner: 'خالد', status: BOOKED } } });

    await openDashboard(page, groupId, 'سارة');
    await expect(page.locator('app-juz-list')).toHaveCount(0);
    await page.getByText('إظهار قائمة الأسماء').click();
    await expect(page.locator('app-juz-list app-juz').nth(1)).toContainText('خالد');
    // The names start below their switch.
    const list = (await page.locator('app-juz-list').boundingBox())!;
    const names = (await page.locator('mat-slide-toggle').boundingBox())!;
    expect(list.y).toBeGreaterThanOrEqual(names.y + names.height);
  });

  test('when every juz is taken, a member is offered one still being read, for the reward', async ({ page }) => {
    const groupId = newGroupId('seq-all-booked');
    const assigned = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [i + 1, { owner: 'خالد', status: i < 27 ? DONE : BOOKED }]));
    await createSequentialGroup(groupId, { author: ADMIN, assigned });

    await openDashboard(page, groupId, 'سارة');
    const card = page.locator('.all-booked');
    await expect(card).toContainText('جميع الأجزاء محجوزة');
    const offered = async () => Number((await card.locator('p').nth(1).textContent())!.match(/الجزء (\d+)/)![1]);
    const first = await offered();
    expect([28, 29, 30]).toContain(first);
    await expect(card.getByRole('link', { name: `اقرأ الجزء ${first}` })).toHaveAttribute('href', `/quran/juz/${first}`);

    await card.getByRole('button', { name: 'جزء آخر' }).click();
    const second = await offered();
    expect([28, 29, 30]).toContain(second);
    expect(second).not.toBe(first);
    expect(await analyticsEvents(page)).toContainEqual(['all_booked_suggestion', expect.objectContaining({ action: 'another' })]);

    // The same suggestion all day, so it doesn't change on every visit.
    await page.reload();
    await expect(card).toContainText(`بقراءة الجزء ${first}.`);
  });

  test('in a khitma that repeats, a reader without a juz is offered none to read: hers is most likely under her name written differently', async ({ browser }) => {
    const assigned = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [i + 1, { owner: `عضو ${i + 1}`, status: BOOKED }]));
    const repeating = {
      'it has moved on before': { cycle: 1891 },
      'it repeats every day': { schedule: { every: 'day', cycleType: 1 }, nextRoundAt: new Date(Date.now() + 6 * 3_600_000) },
      'it was created as one that repeats': { purpose: 'regular' },
    };
    for (const [why, kind] of Object.entries(repeating)) {
      const groupId = newGroupId('seq-all-booked-repeats');
      await createSequentialGroup(groupId, { author: ADMIN, assigned, ...kind });
      // A member whose juz the khitma has under another name, and the admin, who reads none (as in the report).
      for (const username of ['سارة', ADMIN]) {
        const page = await browser.newPage();
        await openDashboard(page, groupId, username);
        await expect(page.locator('app-juz-grid app-juz-toggle')).toHaveCount(30);
        await expect(page.locator('.all-booked'), `${why}, as ${username}`).toHaveCount(0);
        await expect(page.getByRole('link', { name: /^اقرأ الجزء/ })).toHaveCount(0);
        await page.context().close();
      }
    }
  });

  test('leaving archives the group on this phone and returns home', async ({ page }) => {
    const groupId = newGroupId('seq-leave');
    await createSequentialGroup(groupId, { title: 'ختمة للمغادرة', author: ADMIN });

    await openDashboard(page, groupId, 'سارة');
    await chooseMenuItem(page, page.locator('.group-options-menu-button'), 'ترك المجموعة');
    // Nothing booked, so the question stands alone.
    await expect(page.getByRole('dialog').getByRole('heading', { name: 'ترك المجموعة؟' })).toBeVisible();
    await expect(page.getByRole('dialog').getByText('سيُتاح ما حجزته لقارئ آخر.')).toHaveCount(0);
    await page.getByRole('dialog').getByRole('button', { name: 'ترك المجموعة' }).click();

    await expect(page).toHaveURL(/localhost:4300\/$/);
    await expect.poll(() => readLocalStorage(page, 'groups')).toEqual({});
    expect(await readLocalStorage(page, 'archivedGroups')).toMatchObject({ [groupId]: { title: 'ختمة للمغادرة' } });
  });

  test('leaving releases the juz you had booked; finished juz keep your name', async ({ page }) => {
    const groupId = newGroupId('seq-leave-release');
    await createSequentialGroup(groupId, {
      author: ADMIN,
      assigned: { 6: { owner: 'سارة', status: BOOKED }, 7: { owner: 'سارة', status: DONE } },
    });

    await openDashboard(page, groupId, 'سارة');
    await chooseMenuItem(page, page.locator('.group-options-menu-button'), 'ترك المجموعة');
    await expect(page.getByRole('dialog')).toContainText('سيُتاح ما حجزته لقارئ آخر.');
    await page.getByRole('dialog').getByRole('button', { name: 'ترك المجموعة' }).click();
    await expect(page).toHaveURL(/localhost:4300\/$/);

    await expect.poll(() => storedJuz(groupId, 6)).toEqual({ owner: '', status: IDLE });
    expect(await storedJuz(groupId, 7)).toEqual({ owner: 'سارة', status: DONE });
  });
});

test.describe('sequential group: admin', () => {
  test('tapping a booked juz asks whether to mark it read or free it; tapping a done juz clears it after confirming', async ({ page }) => {
    const groupId = newGroupId('seq-admin-tap');
    await createSequentialGroup(groupId, {
      author: ADMIN,
      assigned: { 3: { owner: 'خالد', status: BOOKED }, 4: { owner: 'سارة', status: DONE }, 6: { owner: 'ليلى', status: BOOKED } },
    });

    await openDashboard(page, groupId, ADMIN);
    // A mis-tap changes nothing: the admin is asked first.
    await juzToggle(page, 3).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('الجزء 3');
    await expect(dialog).toContainText('خالد');
    await dialog.getByRole('button', { name: 'إلغاء' }).click();
    await expect(dialog).toHaveCount(0);
    expect(await storedJuz(groupId, 3)).toEqual({ owner: 'خالد', status: BOOKED });

    await juzToggle(page, 3).click();
    await page.getByRole('dialog').getByRole('button', { name: 'تمّت قراءته' }).click();
    await expect.poll(() => storedJuz(groupId, 3)).toEqual({ owner: 'خالد', status: DONE });

    await juzToggle(page, 6).click();
    await page.getByRole('button', { name: 'إتاحته لقارئ آخر' }).click();
    await expect.poll(() => storedJuz(groupId, 6)).toEqual({ owner: '', status: IDLE });
    expect(await analyticsEvents(page)).toEqual(
      expect.arrayContaining([
        ['admin_juz_update', expect.objectContaining({ action: 'done' })],
        ['admin_juz_update', expect.objectContaining({ action: 'release' })],
      ])
    );

    await juzToggle(page, 4).click();
    await page.getByRole('button', { name: 'إتاحة الجزء' }).click();
    await expect.poll(() => storedJuz(groupId, 4)).toEqual({ owner: '', status: IDLE });
  });

  test('new khitmah: everyone automatically gets their next juz', async ({ page }) => {
    const groupId = newGroupId('seq-next');
    await createSequentialGroup(groupId, {
      author: ADMIN,
      cycle: 1,
      assigned: {
        1: { owner: 'سارة', status: DONE },
        2: { owner: 'خالد', status: BOOKED },
        30: { owner: ADMIN, status: DONE },
      },
    });

    await openDashboard(page, groupId, ADMIN);
    await startNewKhitmah(page);

    await expect.poll(() => storedOwners(groupId)).toEqual({
      cycle: 2,
      ajza: expectedAjza({ 1: [ADMIN, BOOKED], 2: ['سارة', BOOKED], 3: ['خالد', BOOKED] }),
    });
  });

  // Nothing moved until the server answered, so admins pressed again, and everyone skipped a juz.
  test('new khitmah: pressed again while it’s starting, it starts one round, and says so', async ({ page }) => {
    const groupId = newGroupId('seq-next-once');
    await createSequentialGroup(groupId, { author: ADMIN, cycle: 4, assigned: { 1: { owner: 'سارة', status: DONE } } });
    await openDashboard(page, groupId, ADMIN);
    await page.route(/localhost:8080.*(batchGet|commit)/, async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      await route.continue();
    });

    await startNewKhitmah(page);
    await expect(page.getByText('جارٍ بدء الختمة…')).toBeVisible();
    await openAdminTools(page);
    await page.getByRole('button', { name: 'بدء الختمة التالية' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);

    await expect(page.getByText('بدأت الختمة 6')).toBeVisible({ timeout: 15_000 });
    expect(await storedOwners(groupId)).toEqual({ cycle: 5, ajza: expectedAjza({ 2: ['سارة', BOOKED] }) });
  });

  test('new khitmah: a dialog left open while another admin starts the round doesn’t start one more', async ({ page, browser }) => {
    const groupId = newGroupId('seq-next-two-admins');
    await createSequentialGroup(groupId, { author: ADMIN, admins: 'ليندا', cycle: 4, assigned: { 1: { owner: 'سارة', status: DONE } } });
    await openDashboard(page, groupId, ADMIN);
    await openAdminTools(page);
    await page.getByRole('button', { name: 'بدء الختمة التالية' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();

    const other = await (await browser.newContext()).newPage();
    await openDashboard(other, groupId, 'ليندا');
    await startNewKhitmah(other);
    await expect(other.getByText('بدأت الختمة 6')).toBeVisible();
    await other.context().close();

    await page.getByRole('button', { name: 'بدء', exact: true }).click();
    await expect(page.getByText('بدأت الختمة 6')).toBeVisible();
    expect(await storedOwners(groupId)).toEqual({ cycle: 5, ajza: expectedAjza({ 2: ['سارة', BOOKED] }) });
  });

  test('new khitmah: a date picked as the last khitma’s deadline is not carried over; a typed one is', async ({ page }) => {
    const picked = newGroupId('seq-next-picked');
    const typed = newGroupId('seq-next-typed');
    await createSequentialGroup(picked, { author: ADMIN, targetAt: '2026-02-27', targetDate: 'الجمعة 27/2/2026' });
    await createSequentialGroup(typed, { author: ADMIN, cycle: 1, targetDate: 'يوم الجمعة' });

    await openApp(page, `/group/${picked}`, { storage: { groups: joinedGroups({ [picked]: ADMIN, [typed]: ADMIN }) } });
    await expect(page.locator('.deadline-line')).toContainText('انتهى الموعد');
    await startNewKhitmah(page);
    await expect.poll(async () => (await getDoc(`groups/${picked}`))!.cycle).toBe(1);
    expect((await getDoc(`groups/${picked}`))!.targetAt).toBeUndefined();
    expect((await getDoc(`groups/${picked}`))!.targetDate).toBeUndefined();
    await expect(page.locator('.deadline-line')).toHaveCount(0);

    await page.goto(`/group/${typed}`);
    await startNewKhitmah(page);
    await expect.poll(async () => (await getDoc(`groups/${typed}`))!.cycle).toBe(2);
    expect((await getDoc(`groups/${typed}`))!.targetDate).toBe('يوم الجمعة');
    await expect(page.locator('.deadline-line')).toHaveText('⏳ موعد إتمام الختمة: يوم الجمعة');
  });

  test('new khitmah: only members who finished get their next juz', async ({ page }) => {
    const groupId = newGroupId('seq-next-done');
    await createSequentialGroup(groupId, {
      author: ADMIN,
      cycle: 1,
      assigned: {
        1: { owner: 'سارة', status: DONE },
        2: { owner: 'خالد', status: BOOKED },
        30: { owner: ADMIN, status: DONE },
      },
    });

    await openDashboard(page, groupId, ADMIN);
    await startNewKhitmah(page, 'حجز الجزء التالي لمن أتمّ جزءه فقط');

    await expect.poll(() => storedOwners(groupId)).toEqual({
      cycle: 2,
      ajza: expectedAjza({ 1: [ADMIN, BOOKED], 2: ['سارة', BOOKED] }),
    });
  });

  test('new khitmah: all ajza become available', async ({ page }) => {
    const groupId = newGroupId('seq-all-idle');
    await createSequentialGroup(groupId, {
      author: ADMIN,
      cycle: 3,
      assigned: { 1: { owner: 'سارة', status: DONE }, 2: { owner: 'خالد', status: BOOKED } },
    });

    await openDashboard(page, groupId, ADMIN);
    await startNewKhitmah(page, 'إتاحة جميع الأجزاء للاختيار');

    await expect.poll(() => storedOwners(groupId)).toEqual({ cycle: 4, ajza: expectedAjza({}) });
  });

  test('rewind: everyone goes back one juz, and juz 1 wraps to juz 30', async ({ page }) => {
    const groupId = newGroupId('seq-rewind');
    await createSequentialGroup(groupId, {
      author: ADMIN,
      cycle: 2,
      assigned: {
        1: { owner: 'سارة', status: BOOKED },
        2: { owner: 'خالد', status: BOOKED },
        3: { owner: ADMIN, status: DONE },
      },
    });

    await openDashboard(page, groupId, ADMIN);
    await startNewKhitmah(page, 'حجز الجزء السابق لكل عضو');

    await expect.poll(() => storedOwners(groupId)).toEqual({
      cycle: 1,
      ajza: expectedAjza({ 30: ['سارة', BOOKED], 1: ['خالد', BOOKED], 2: [ADMIN, BOOKED] }),
    });
  });

  test('rewind is unavailable during the first khitmah', async ({ page }) => {
    const groupId = newGroupId('seq-rewind-first');
    await createSequentialGroup(groupId, { author: ADMIN, cycle: 0 });

    await openDashboard(page, groupId, ADMIN);
    await openAdminTools(page);
    await page.getByRole('button', { name: 'بدء الختمة التالية' }).click();

    await expect(
      page.getByRole('radio', { name: 'حجز الجزء السابق لكل عضو' })
    ).toBeDisabled();
    await page.getByRole('button', { name: 'إلغاء' }).click();
    expect((await getDoc(`groups/${groupId}`))!.cycle).toBe(0);
  });

  test('shares the khitmah status as a WhatsApp-ready message', async ({ page }) => {
    const groupId = newGroupId('seq-status');
    await createSequentialGroup(groupId, {
      title: 'ختمة العائلة',
      author: ADMIN,
      targetDate: 'يوم الخميس',
      assigned: { 1: { owner: 'سارة', status: DONE }, 2: { owner: 'خالد', status: BOOKED } },
    });

    await openDashboard(page, groupId, ADMIN, true);
    await openAdminTools(page);
    await page.getByRole('button', { name: 'مشاركة وضع الختمة' }).click();

    const [shared] = await sharedPayloads(page);
    expect(shared.title).toBe('وضع الختمة: ختمة العائلة');
    const lines = shared.text!.split('\n');
    expect(lines[0]).toBe('ختمة العائلة');
    expect(lines[1]).toMatch(/ 1\/3\/2026$/);
    expect(lines).toContain('01 🟢 سارة');
    expect(lines).toContain('02 🟡 خالد');
    expect(lines).toContain('03 🔴 ');
    expect(shared.text).toContain('موعد إتمام الختمة: يوم الخميس.');
    expect(shared.text).toContain(`http://localhost:4300/group/${groupId}`);
  });

  test('edits the group details and adds another admin', async ({ page }) => {
    const groupId = newGroupId('seq-edit');
    await createSequentialGroup(groupId, { title: 'عنوان قديم', author: ADMIN });

    await openDashboard(page, groupId, ADMIN);
    await openAdminTools(page);
    await page.getByRole('button', { name: 'تعديل تفاصيل الختمة' }).click();
    await page.getByLabel('عنوان الختمة').fill('عنوان جديد');
    await page.getByLabel('مسؤولون إضافيّون').fill('سارة');
    await page.getByRole('button', { name: 'حفظ التغييرات' }).click();

    await expect
      .poll(async () => {
        const group = await getDoc(`groups/${groupId}`);
        return { title: group!.title, admins: group!.admins };
      })
      .toEqual({ title: 'عنوان جديد', admins: 'سارة' });
  });

  test('Cancel leaves the group details as they were', async ({ page }) => {
    const groupId = newGroupId('seq-edit-cancel');
    await createSequentialGroup(groupId, { title: 'عنوان قديم', author: ADMIN });

    await openDashboard(page, groupId, ADMIN);
    await openAdminTools(page);
    await page.getByRole('button', { name: 'تعديل تفاصيل الختمة' }).click();
    await page.getByLabel('عنوان الختمة').fill('عنوان جديد');
    await page.getByRole('button', { name: 'إلغاء' }).click();

    await expect(page.getByRole('dialog')).toBeHidden();
    await page.waitForTimeout(500);
    expect((await getDoc(`groups/${groupId}`))!.title).toBe('عنوان قديم');
  });

  test('an additional admin sees the admin tools', async ({ page }) => {
    const groupId = newGroupId('seq-coadmin');
    await createSequentialGroup(groupId, { author: ADMIN, admins: 'سارة' });

    await openDashboard(page, groupId, 'سارة');
    await expect(page.getByText('أدوات مسؤول المجموعة')).toBeVisible();
  });

  // Any part of an extra organiser's name was enough.
  test('but not a member whose name is only part of hers', async ({ page }) => {
    const groupId = newGroupId('seq-coadmin-part');
    await createSequentialGroup(groupId, { author: ADMIN, admins: 'نورة وأم سارة', assigned: { 1: { owner: 'نور', status: BOOKED }, 2: { owner: 'سارة', status: BOOKED } } });
    for (const [name, tools] of [['نورة', 1], ['أم سارة', 1], ['نور', 0], ['سارة', 0]] as const) {
      await page.goto('/about');
      await page.evaluate(([id, username]) => localStorage.setItem('groups', JSON.stringify({ [id]: { isJoined: true, username, joinTimestamp: 1 } })), [groupId, name]);
      await page.goto(`/group/${groupId}`);
      await expect(page.getByText(`السلام عليكم يا ${name}،`)).toBeVisible();
      await expect(page.getByText('أدوات مسؤول المجموعة'), name).toHaveCount(tools);
    }
  });

  test('the admin tools close off the header, and the names list keeps one compact row per juz', async ({ page }) => {
    const groupId = newGroupId('seq-admin-layout');
    await createSequentialGroup(groupId, { author: ADMIN, assigned: { 1: { owner: 'خالد', status: BOOKED }, 2: { owner: 'سارة', status: DONE } } });

    await openDashboard(page, groupId, ADMIN);
    // The rounded corners belong to the bottom of the purple admin tools, not to the header above them.
    await expect(page.locator('.dashboard-header')).toHaveCSS('border-bottom-left-radius', '0px');
    await expect(page.locator('.admin-tools .mat-expansion-panel')).toHaveCSS('border-bottom-left-radius', '24px');

    const rows = page.locator('app-juz-list app-juz');
    await expect(rows).toHaveCount(30);
    const tops = await rows.evaluateAll((els) => els.slice(0, 3).map((el) => el.getBoundingClientRect().top));
    expect(tops[1] - tops[0]).toBeLessThanOrEqual(56);
    expect(tops[2] - tops[1]).toBeLessThanOrEqual(56);
  });

  test('renames who has a juz from the names list', async ({ page }) => {
    const groupId = newGroupId('seq-rename');
    await createSequentialGroup(groupId, { author: ADMIN });

    await openDashboard(page, groupId, ADMIN);
    const juz7 = page.locator('app-juz-list app-juz').nth(6);
    await juz7.locator('input').fill('ليلى');
    await juz7.getByRole('button', { name: 'حفظ' }).click();

    await expect.poll(() => storedJuz(groupId, 7)).toEqual({ owner: 'ليلى', status: BOOKED });
  });

  test('a completed khitmah celebrates and offers a new khitmah and the dua', async ({ page }) => {
    const groupId = newGroupId('seq-complete');
    const everyoneDone = Object.fromEntries(
      Array.from({ length: 30 }, (_, i) => [i + 1, { owner: `عضو ${i + 1}`, status: DONE }])
    );
    await createSequentialGroup(groupId, { author: ADMIN, assigned: everyoneDone });

    await openDashboard(page, groupId, ADMIN);
    await expect(page.getByRole('button', { name: 'بدء الختمة التالية' })).toBeVisible();
    // Finished, not "every juz is taken".
    await expect(page.locator('.all-booked')).toHaveCount(0);
    await page.getByRole('button', { name: 'مشاركة دعاء الختمة' }).click();

    const [shared] = await sharedPayloads(page);
    expect(shared.text).toContain('اللهم ارحمني بالقرآن');
  });
});

test.describe('sequential group: older documents still in production', () => {
  test('a legacy group stored as an array still loads and stays an array after updates', async ({ page }) => {
    const groupId = newGroupId('seq-legacy-array');
    await createSequentialGroup(groupId, { format: 'array', author: ADMIN, assigned: { 2: { owner: 'سارة', status: BOOKED } } });

    await openDashboard(page, groupId, 'سارة');
    await expect(page.getByRole('button', { name: 'أتممت قراءة جزء 2' })).toBeVisible();
    await juzToggle(page, 9).click();

    await expect.poll(() => storedJuz(groupId, 9)).toEqual({ owner: 'سارة', status: BOOKED });
    const group = await getDoc(`groups/${groupId}`);
    expect(Array.isArray(group!.ajza)).toBe(true);
    expect(await storedJuz(groupId, 2)).toEqual({ owner: 'سارة', status: BOOKED });
  });

  test('a group created before group types existed opens as a sequential group', async ({ page }) => {
    const groupId = newGroupId('seq-untyped');
    await createSequentialGroup(groupId, { format: 'untyped', author: ADMIN });

    await openDashboard(page, groupId, 'سارة');
    await juzToggle(page, 12).click();

    await expect.poll(() => storedJuz(groupId, 12)).toEqual({ owner: 'سارة', status: BOOKED });
    expect(Array.isArray((await getDoc(`groups/${groupId}`))!.ajza)).toBe(false);
  });
});
