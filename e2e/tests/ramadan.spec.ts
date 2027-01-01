import { Browser, expect, Page, test } from '@playwright/test';
import { analyticsEvents, joinedGroups, openApp, recordedEvents, recordEventsAcrossReloads } from '../support/app';
import { getDoc } from '../support/firestore';
import { createSequentialGroup, JUZ_STATUS, JuzSpec, newGroupId } from '../support/fixtures';

// Ramadan is when most khitmas are made. The test clock (1 March 2026) is the 12th of Ramadan 1447, which ends on
// 19 March (Umm al-Qura); Eid is Friday 20 March.

const ADMIN = 'أبو أحمد';
const AUTO_BOOK = 1;
const { BOOKED, DONE } = JUZ_STATUS;
const DAILY = { every: 'day', hour: 5, cycleType: AUTO_BOOK, zone: 'Asia/Jerusalem' };

async function createdGroupId(page: Page): Promise<string> {
  await expect(page).toHaveURL(/\/group\/[^/]+\/invite$/);
  return new URL(page.url()).pathname.split('/')[2];
}

test.describe('Ramadan', () => {
  test('during the season, the home page offers the two Ramadan khitmas; not otherwise', async ({ page, browser }) => {
    await openApp(page, '/', { freezeTime: true });
    const card = page.locator('.ramadan-card');
    await expect(card).toContainText('ختمات رمضان');
    await expect(card.getByRole('link', { name: 'ختمة واحدة خلال رمضان' })).toHaveAttribute('href', '/new?type=onetime&purpose=ramadan&from=home_ramadan');
    await expect(card.getByRole('link', { name: 'ختمة كاملة كل يوم' })).toHaveAttribute('href', '/new?type=recurring&template=ramadan-daily&from=home_ramadan');

    const later = await browser.newPage();
    await later.clock.setFixedTime(new Date('2026-05-01T09:00:00Z'));
    await openApp(later, '/');
    await expect(later.getByRole('link', { name: 'إنشاء مجموعة ختمة دوريّة' })).toBeVisible();
    await expect(later.locator('.ramadan-card')).toHaveCount(0);
    await later.context().close();
  });

  test('one khitma during Ramadan is due by the last day of Ramadan', async ({ page }) => {
    await recordEventsAcrossReloads(page);
    await openApp(page, '/', { freezeTime: true });
    await page.getByRole('link', { name: 'ختمة واحدة خلال رمضان' }).click();

    await expect(page.getByRole('button', { name: 'في رمضان' })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByLabel('عنوان الختمة')).toHaveValue('ختمة رمضان');
    // Its date was suggested, so the question shows by itself (elsewhere it's among «خيارات أخرى»), and stays there
    // when the answer changes.
    const question = page.getByRole('heading', { name: 'متى تريدون إتمام الختمة؟' });
    await expect(question).toBeVisible();
    await page.getByRole('button', { name: 'بدون موعد' }).click();
    await expect(question).toBeVisible();
    await page.getByRole('button', { name: 'أو اختر تاريخًا آخر' }).click();
    await expect(page.getByLabel('تاريخ إتمام الختمة')).toHaveValue('2026-03-19');
    await page.getByLabel('اسمك (مسؤول المجموعة)').fill(ADMIN);
    await page.getByRole('button', { name: 'إنشاء الختمة الجماعيّة' }).click();

    const group = await getDoc(`groups/${await createdGroupId(page)}`);
    expect(group).toMatchObject({ title: 'ختمة رمضان', purpose: 'ramadan', targetAt: '2026-03-19' });
    expect(await recordedEvents(page)).toContainEqual(['group_created', expect.objectContaining({ purpose: 'ramadan', source: 'home_ramadan' })]);
  });

  test('a complete khitma every day: the group repeats daily from the start', async ({ page }) => {
    await recordEventsAcrossReloads(page);
    await openApp(page, '/', { freezeTime: true });
    await page.getByRole('link', { name: 'ختمة كاملة كل يوم' }).click();

    await expect(page.getByText('تبدأ ختمة جديدة كل يوم تلقائيًا')).toBeVisible();
    await expect(page.getByLabel('عنوان الختمة')).toHaveValue('ختمة رمضان اليومية');
    await page.getByLabel('اسمك (مسؤول المجموعة)').fill(ADMIN);
    await page.getByRole('button', { name: 'إنشاء مجموعة الختمة' }).click();

    const group = await getDoc(`groups/${await createdGroupId(page)}`);
    expect(group).toMatchObject({ type: 'SEQUENTIAL', purpose: 'ramadan', schedule: DAILY });
    // The next round: at 5 in the morning in Jerusalem. It's Ramadan already, so there is nothing to wait for.
    expect(group!.nextRoundAt).toEqual(new Date('2026-03-02T03:00:00Z'));
    expect(group!.startsOn).toBeUndefined();
    expect(await recordedEvents(page)).toContainEqual(['group_created', expect.objectContaining({ template: 'ramadan_daily' })]);
  });

  test('a daily khitma created late at night doesn’t move on a few hours later', async ({ page }) => {
    // 23:00 in Jerusalem: members book their ajza tonight and read them tomorrow.
    await openApp(page, '/', { now: new Date('2026-03-01T21:00:00Z') });
    await page.getByRole('link', { name: 'ختمة كاملة كل يوم' }).click();
    await page.getByLabel('اسمك (مسؤول المجموعة)').fill(ADMIN);
    await page.getByRole('button', { name: 'إنشاء مجموعة الختمة' }).click();

    const group = await getDoc(`groups/${await createdGroupId(page)}`);
    // Not at 5 tonight, six hours away: a day later.
    expect(group!.nextRoundAt).toEqual(new Date('2026-03-03T03:00:00Z'));
    await expect(page.getByLabel('رسالة الدعوة للانضمام (يمكنك تعديلها)')).toBeVisible();
  });

  // Ramadan 1448 begins on Monday 8 February 2027. The announcement goes out two weeks before, and a daily khitma made
  // then moved on every day: it was at its 15th when Ramadan began.
  test.describe('a daily khitma made before Ramadan', () => {
    async function openOn(browser: Browser, moment: string, groupId: string, name = 'سارة') {
      const page = await browser.newPage();
      await openApp(page, `/group/${groupId}`, { storage: { groups: joinedGroups({ [groupId]: name }) }, now: new Date(moment) });
      await expect(page.getByText(`السلام عليكم يا ${name}`)).toBeVisible();
      return page;
    }

    async function createWaiting(groupId: string, assigned: Record<number, JuzSpec>) {
      await createSequentialGroup(groupId, {
        title: 'ختمة رمضان اليومية', author: ADMIN, purpose: 'ramadan', schedule: DAILY, nextRoundAt: new Date('2027-02-09T03:00:00Z'), startsOn: '2027-02-08', assigned,
      });
    }

    test('collects names, and begins with it', async ({ page, browser }) => {
      await openApp(page, '/', { now: new Date('2027-01-24T13:00:00Z') });
      await page.getByRole('link', { name: 'ختمة كاملة كل يوم' }).click();
      const waiting = 'تبدأ الختمة الأولى مع رمضان (المتوقّع يوم الاثنين 8/2)، ويمكن اختيار الأجزاء من الآن.';
      await expect(page.locator('.starts-on')).toHaveText('🌙 ' + waiting);
      await page.getByLabel('اسمك (مسؤول المجموعة)').fill(ADMIN);
      await page.getByRole('button', { name: 'إنشاء مجموعة الختمة' }).click();
      const groupId = await createdGroupId(page);
      // Its first round lasts through the first day of Ramadan.
      expect(await getDoc(`groups/${groupId}`)).toMatchObject({ startsOn: '2027-02-08', nextRoundAt: new Date('2027-02-09T03:00:00Z'), cycle: 0, schedule: DAILY });

      const early = await openOn(browser, '2027-01-26T10:00:00Z', groupId);
      await expect(early.locator('.awaiting-line')).toHaveText('🌙 ' + waiting);
      await expect(early.locator('.repeat-line')).toHaveCount(0);
      await early.locator('app-juz-grid .juz-button').nth(4).click();
      await expect.poll(async () => (await getDoc(`groups/${groupId}`))!.ajza['4'].owner).toBe('سارة');

      // Every day until then, it stays as it is, and on the first day too.
      const first = await openOn(browser, '2027-02-08T17:00:00Z', groupId);
      await expect(first.getByRole('button', { name: 'أتممت قراءة جزء 5' })).toBeVisible();
      await expect(first.locator('.awaiting-line')).toHaveCount(0);
      await expect(first.locator('.repeat-line')).toHaveText('🔁 تبدأ الختمة التالية تلقائيًا غدًا الساعة 05:00');
      expect((await getDoc(`groups/${groupId}`))!.cycle).toBe(0);

      const second = await openOn(browser, '2027-02-09T04:00:00Z', groupId);
      await expect(second.getByRole('button', { name: 'أتممت قراءة جزء 6' })).toBeVisible();
      expect(await getDoc(`groups/${groupId}`)).toMatchObject({ cycle: 1, nextRoundAt: new Date('2027-02-10T03:00:00Z') });
      for (const opened of [early, first, second]) await opened.context().close();
    });

    test('nobody is late before it begins: no reminder to those who chose, and nothing to release', async ({ browser }) => {
      const groupId = newGroupId('ramadan-wait');
      const chosen = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [i + 1, { owner: i ? `قارئة ${i + 1}` : 'سارة', status: BOOKED, updatedAt: new Date('2027-01-24T14:00:00Z') }]));
      await createWaiting(groupId, chosen);
      for (const [moment, reminder] of [['2027-02-05T10:00:00Z', 0], ['2027-02-08T10:00:00Z', 1]] as const) {
        const admin = await openOn(browser, moment, groupId, ADMIN);
        await expect(admin.getByRole('button', { name: 'ذكّر القرّاء عبر واتساب' }), moment).toHaveCount(reminder);
        await admin.getByText('أدوات مسؤول المجموعة').click();
        await expect(admin.getByRole('button', { name: 'بدء الختمة التالية' })).toBeVisible();
        await expect(admin.getByRole('button', { name: /إتاحة الأجزاء المتأخّرة/ }), moment).toHaveCount(0);
        await admin.context().close();
      }
      // «ذكّرني بقراءته» is for the evening of the first day, 20:00 in Jerusalem.
      const reader = await openOn(browser, '2027-01-26T10:00:00Z', groupId);
      await reader.getByRole('button', { name: 'ذكّرني بقراءته' }).click();
      await expect(reader.getByRole('menuitem', { name: /Google|جوجل/ })).toHaveAttribute('href', /dates=20270208T180000Z/);
      await reader.context().close();
    });

    test('what its admin does meanwhile doesn’t put Ramadan off', async ({ browser }) => {
      const groupId = newGroupId('ramadan-early');
      await createWaiting(groupId, { 1: { owner: 'سارة', status: BOOKED } });
      const admin = await openOn(browser, '2027-01-25T16:00:00Z', groupId, ADMIN);
      const tool = async (name: string) => {
        if (!(await admin.getByRole('button', { name }).isVisible())) await admin.getByText('أدوات مسؤول المجموعة').click();
        await admin.getByRole('button', { name }).click();
      };
      await tool('بدء الختمة التالية');
      await expect(admin.locator('.repeat-note')).toHaveText('إن بدأتها الآن، تبدأ الختمة التي بعدها تلقائيًا يوم الثلاثاء 9/2 الساعة 05:00.');
      await admin.getByRole('button', { name: 'بدء', exact: true }).click();
      await expect.poll(async () => (await getDoc(`groups/${groupId}`))!.cycle).toBe(1);
      expect((await getDoc(`groups/${groupId}`))!.nextRoundAt).toEqual(new Date('2027-02-09T03:00:00Z'));

      await tool('تكرار الختمة تلقائيًا');
      await expect(admin.locator('.schedule-first')).toHaveText('تبدأ أوّل ختمة تلقائية يوم الثلاثاء 9/2 الساعة 05:00.');
      await admin.getByRole('dialog').getByRole('button', { name: 'حفظ' }).click();
      await expect(admin.getByText('تمّ الحفظ.')).toBeVisible();
      expect((await getDoc(`groups/${groupId}`))!.nextRoundAt).toEqual(new Date('2027-02-09T03:00:00Z'));
      await admin.context().close();
    });
  });

  test('a juz finished after midnight counts for its own day', async ({ page, browser }) => {
    // Made on the 8th of Ramadan, at 10:00 in Jerusalem.
    await openApp(page, '/', { now: new Date('2027-02-15T08:00:00Z') });
    await page.getByRole('link', { name: 'ختمة كاملة كل يوم' }).click();
    await expect(page.locator('.starts-on')).toHaveCount(0);
    await page.getByLabel('اسمك (مسؤول المجموعة)').fill(ADMIN);
    await page.getByRole('button', { name: 'إنشاء مجموعة الختمة' }).click();
    const groupId = await createdGroupId(page);
    const openAt = async (name: string, moment: string) => {
      const member = await browser.newPage();
      await openApp(member, `/group/${groupId}`, { storage: { groups: joinedGroups({ [groupId]: name }) }, now: new Date(moment) });
      await expect(member.getByText(`السلام عليكم يا ${name}`)).toBeVisible();
      return member;
    };

    // She takes juz 5 at 23:40. At 00:05 هدى opens the khitma too, and at 00:30 سارة is done.
    const sara = await openAt('سارة', '2027-02-15T21:40:00Z');
    await expect(sara.locator('.repeat-line')).toHaveText('🔁 تبدأ الختمة التالية تلقائيًا غدًا الساعة 05:00');
    await sara.locator('app-juz-grid .juz-button').nth(4).click();
    await expect.poll(async () => (await getDoc(`groups/${groupId}`))!.ajza['4'].owner).toBe('سارة');
    const huda = await openAt('هدى', '2027-02-15T22:05:00Z');
    await expect(huda.locator('.repeat-line')).toHaveText('🔁 تبدأ الختمة التالية تلقائيًا اليوم الساعة 05:00');
    await sara.clock.setFixedTime(new Date('2027-02-15T22:30:00Z'));
    await sara.getByRole('button', { name: 'أتممت قراءة جزء 5' }).click();
    await sara.getByRole('button', { name: 'نعم، أتممته' }).click();
    await expect.poll(async () => (await getDoc(`groups/${groupId}`))!.ajza['4']).toMatchObject({ owner: 'سارة', status: DONE });
    expect((await getDoc(`groups/${groupId}`))!.cycle).toBe(0);

    // After Fajr, a new day: her next juz.
    const morning = await openAt('سارة', '2027-02-16T03:40:00Z');
    await expect(morning.getByRole('button', { name: 'أتممت قراءة جزء 6' })).toBeVisible();
    expect((await getDoc(`groups/${groupId}`))!.cycle).toBe(1);
    for (const opened of [sara, huda, morning]) await opened.context().close();
  });

  test('from the 20th of Ramadan, the admin is asked whether the group continues weekly after Eid', async ({ page }) => {
    const groupId = newGroupId('after-ramadan');
    await createSequentialGroup(groupId, {
      title: 'ختمة رمضان', author: ADMIN, purpose: 'ramadan', targetAt: '2026-03-19', targetDate: 'الخميس 19/3/2026',
    });

    // Monday 9 March 2026: the 20th of Ramadan.
    await page.clock.setFixedTime(new Date('2026-03-09T09:00:00Z'));
    await openApp(page, `/group/${groupId}`, { storage: { groups: joinedGroups({ [groupId]: ADMIN }) } });
    const prompt = page.locator('.after-ramadan');
    await expect(prompt).toContainText('بعد رمضان: هل تستمرّ المجموعة بختمة أسبوعية؟');
    await prompt.getByRole('button', { name: 'نعم، كل جمعة' }).click();

    await expect.poll(async () => (await getDoc(`groups/${groupId}`))?.schedule).toEqual({ every: 'week', weekday: 5, cycleType: AUTO_BOOK, zone: 'Asia/Jerusalem' });
    // The first weekly round: Friday 20 March (Eid), at midnight in Jerusalem; Ramadan's khitma carries on until then.
    expect((await getDoc(`groups/${groupId}`))!.nextRoundAt).toEqual(new Date('2026-03-19T22:00:00Z'));
    // Until then, the khitma keeps its deadline, the last day of Ramadan; the first weekly round starts without it.
    expect((await getDoc(`groups/${groupId}`))!.targetAt).toBe('2026-03-19');
    await expect(page.locator('.deadline-line:not(.repeat-line)')).toContainText('الخميس 19/3/2026');
    await expect(prompt).toHaveCount(0);
    expect(await analyticsEvents(page)).toContainEqual(['after_ramadan_weekly', expect.objectContaining({ action: 'yes' })]);
  });

  test('daily Ramadan khitmas are asked only from Eid, members never, and "later" is remembered', async ({ page, browser }) => {
    const daily = newGroupId('after-ramadan-daily');
    await createSequentialGroup(daily, {
      author: ADMIN, purpose: 'ramadan', schedule: { every: 'day', cycleType: AUTO_BOOK }, nextRoundAt: new Date('2026-03-09T22:00:00Z'),
    });
    const once = newGroupId('after-ramadan-once');
    await createSequentialGroup(once, { author: ADMIN, purpose: 'ramadan' });
    const groups = joinedGroups({ [daily]: ADMIN, [once]: ADMIN });

    await page.clock.setFixedTime(new Date('2026-03-09T09:00:00Z'));
    await openApp(page, `/group/${daily}`, { storage: { groups } });
    await expect(page.getByText(`السلام عليكم يا ${ADMIN}`)).toBeVisible();
    await expect(page.locator('.after-ramadan')).toHaveCount(0);

    await page.goto(`/group/${once}`);
    await page.locator('.after-ramadan').getByRole('button', { name: 'لاحقًا' }).click();
    await expect(page.locator('.after-ramadan')).toHaveCount(0);
    await page.reload();
    await expect(page.getByText(`السلام عليكم يا ${ADMIN}`)).toBeVisible();
    await expect(page.locator('.after-ramadan')).toHaveCount(0);

    const member = await browser.newPage();
    await member.clock.setFixedTime(new Date('2026-03-20T09:00:00Z'));
    await openApp(member, `/group/${daily}`, { storage: { groups: joinedGroups({ [daily]: 'سارة' }) } });
    await expect(member.getByText('السلام عليكم يا سارة')).toBeVisible();
    await expect(member.locator('.after-ramadan')).toHaveCount(0);
    await member.context().close();

    // On Eid, the daily khitma's admin is asked.
    const admin = await browser.newPage();
    await admin.clock.setFixedTime(new Date('2026-03-20T09:00:00Z'));
    await openApp(admin, `/group/${daily}`, { storage: { groups: joinedGroups({ [daily]: ADMIN }) } });
    await expect(admin.locator('.after-ramadan')).toBeVisible();
    await admin.context().close();
  });
});
