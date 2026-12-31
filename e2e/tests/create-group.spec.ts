import { expect, Page, test } from '@playwright/test';
import { openApp, readLocalStorage, sharedPayloads } from '../support/app';
import { getDoc, listDocs } from '../support/firestore';

async function fillGroupDetails(page: Page, title: string, author: string) {
  await page.getByLabel('عنوان الختمة').fill(title);
  await page.getByLabel('اسمك (مسؤول المجموعة)').fill(author);
}

function groupIdFromInviteUrl(page: Page): string {
  const match = new URL(page.url()).pathname.match(/^\/group\/([^/]+)\/invite$/);
  if (!match) throw new Error(`Not on an invite page: ${page.url()}`);
  return match[1];
}

test.describe('creating a group', () => {
  test('recurring sequential group: invite, share, then dashboard as admin', async ({ page }) => {
    await openApp(page, '/');
    await page.getByRole('link', { name: 'إنشاء مجموعة ختمة دوريّة' }).click();
    await expect(page).toHaveURL(/\/new\?type=recurring$/);

    await fillGroupDetails(page, 'ختمة الجمعة', 'أبو محمد');
    await page.getByRole('button', { name: 'إنشاء مجموعة الختمة' }).click();

    await expect(page).toHaveURL(/\/group\/[^/]+\/invite$/);
    const groupId = groupIdFromInviteUrl(page);
    const group = await getDoc(`groups/${groupId}`);
    expect(group).toMatchObject({ title: 'ختمة الجمعة', author: 'أبو محمد', type: 'SEQUENTIAL', cycle: 0, purpose: 'regular' });
    expect(Object.keys(group!.ajza)).toHaveLength(30);
    expect(Object.values<any>(group!.ajza).every((juz) => juz.status === 0 && juz.owner === undefined)).toBe(true);
    expect(await readLocalStorage(page, 'groups')).toMatchObject({ [groupId]: { isJoined: true, username: 'أبو محمد' } });

    const invite = page.getByLabel('رسالة الدعوة للانضمام (يمكنك تعديلها)');
    await expect(invite).toHaveValue(new RegExp(`/group/${groupId}`));
    await page.getByRole('button', { name: 'مشاركة' }).click();
    const [shared] = await sharedPayloads(page);
    expect(shared.text).toContain(`/group/${groupId}`);

    await page.getByRole('link', { name: 'الانتقال لصفحة مجموعة الختمة' }).click();
    await expect(page).toHaveURL(new RegExp(`/group/${groupId}/dashboard$`));
    await expect(page.getByText('أدوات مسؤول المجموعة')).toBeVisible();
  });

  test('recurring same-task group stores the first task and the admin as a member', async ({ page }) => {
    await openApp(page, '/new?type=recurring');
    await fillGroupDetails(page, 'ورد الكهف', 'أم علي');
    // Same-task khitmas are less common: their choice waits under "more options".
    await expect(page.getByRole('radio', { name: 'نفس المهمّة' })).toHaveCount(0);
    await page.getByRole('button', { name: 'خيارات أخرى' }).click();
    await page.getByRole('radio', { name: 'نفس المهمّة' }).click();
    await page.getByLabel('المهمّة الأولى').fill('سورة الكهف');
    await page.getByRole('button', { name: 'إنشاء مجموعة الختمة' }).click();

    await expect(page).toHaveURL(/\/group\/[^/]+\/invite$/);
    const group = await getDoc(`groups/${groupIdFromInviteUrl(page)}`);
    expect(group).toMatchObject({
      title: 'ورد الكهف',
      type: 'SAME_TASK',
      task: 'سورة الكهف',
      members: { 'أم علي': { isTaskDone: false } },
    });
  });

  test('one-time page distribution group', async ({ page }) => {
    await openApp(page, '/');
    await page.getByRole('link', { name: 'بدء ختمة جماعيّة لمرّة واحدة' }).click();
    await expect(page).toHaveURL(/\/new\?type=onetime$/);

    await fillGroupDetails(page, 'ختمة عن روح جدّي', 'خالد');
    await page.getByRole('button', { name: 'خيارات أخرى' }).click();
    await page.getByRole('radio', { name: 'توزيع صفحات' }).click();
    await page.getByRole('button', { name: 'إنشاء الختمة الجماعيّة' }).click();

    await expect(page).toHaveURL(/\/group\/[^/]+\/invite$/);
    const group = await getDoc(`groups/${groupIdFromInviteUrl(page)}`);
    expect(group).toMatchObject({ type: 'PAGES_DISTRIBUTION', members: { 'خالد': { isTaskDone: false } } });
  });

  test('cannot submit without a title and a name', async ({ page }) => {
    await openApp(page, '/new?type=onetime');
    const submit = page.getByRole('button', { name: 'إنشاء الختمة الجماعيّة' });
    await expect(submit).toBeDisabled();
    await page.getByLabel('عنوان الختمة').fill('ختمة');
    await expect(submit).toBeDisabled();
    await page.getByLabel('اسمك (مسؤول المجموعة)').fill('خالد');
    await expect(submit).toBeEnabled();
  });

  // On a bad connection the button seemed to do nothing, so people pressed it again, and each press made a khitma.
  test('pressed again while the connection hangs, it still makes one khitma', async ({ page, context }) => {
    const title = `ختمة ${Date.now()}`;
    await openApp(page, '/new?type=onetime');
    await fillGroupDetails(page, title, 'خالد');
    const submit = page.locator('button[type=submit]');

    await context.setOffline(true);
    await submit.click();
    await expect(submit).toHaveText('جارٍ إنشاء الختمة…');
    for (let i = 0; i < 5; i++) {
      await submit.dispatchEvent('click');
    }
    await page.getByLabel('عنوان الختمة').press('Enter');

    await context.setOffline(false);
    await expect(page).toHaveURL(/\/group\/[^/]+\/invite$/, { timeout: 20_000 });
    expect((await listDocs('groups')).filter((group) => group.title === title)).toHaveLength(1);
  });

  // iPhones often delete what a site stored about ten seconds into a first visit from a link.
  test('works when the browser deletes the site’s data during a first visit', async ({ page, context }) => {
    await openApp(page, '/new?type=onetime');
    await expect(page.getByLabel('عنوان الختمة')).toBeVisible();
    const devtools = await context.newCDPSession(page);
    await devtools.send('Storage.clearDataForOrigin', { origin: new URL(page.url()).origin, storageTypes: 'all' });

    await fillGroupDetails(page, 'ختمة عن روح جدّي', 'خالد');
    await page.getByRole('button', { name: 'إنشاء الختمة الجماعيّة' }).click();

    await expect(page).toHaveURL(/\/group\/[^/]+\/invite$/);
    expect(await getDoc(`groups/${groupIdFromInviteUrl(page)}`)).toMatchObject({ title: 'ختمة عن روح جدّي' });
  });
});
