import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// How Firebase Hosting caches the app's pages (firebase.json). The app has no service worker (README, "Updates"):
// every page is revalidated (no-cache), so that a release reaches everyone when they next open it. All but a group's
// own address, /group/{id}: the preview function answers it and says how long the CDN keeps the answer
// (functions/response.js): a day for someone opening the link, 5 minutes for link previews. Header rules apply before
// rewrites and override the function's, so the no-cache rule is a regular expression that leaves /group/{id} out.
// Hosting's expressions are RE2, which has no lookahead: hence the long form.

type Rule = { source?: string; regex?: string; headers: { key: string; value: string }[] };
const rules: Rule[] = JSON.parse(readFileSync(join(__dirname, '../../firebase.json'), 'utf8')).hosting.headers;
const setsCache = (rule: Rule) => rule.headers.some((header) => header.key === 'Cache-Control');
const pagesRule = rules.find((rule) => rule.regex && rule.headers.some((h) => h.key === 'Cache-Control' && h.value === 'no-cache'))!;

/** What the rule stands for: every address whose last part has no dot (a page, not a file), except a group's own. */
const revalidated = (path: string) => !/\.[^/]*$/.test(path) && !/^\/group\/[^/]+$/.test(path);

const PATHS = [
  // The app's pages, and pages for paths it doesn't know (the catch-all rewrite answers index.html)
  '/', '/new', '/new/invite', '/about', '/quran', '/quran/juz/3', '/me/groups', '/me/groups/archive', '/me/personal-khitma',
  '/ramadan', '/aqsa', '/get', '/dl/abc', '/x/group/abc', '/v1.2/page',
  // Groups: their own address goes to the preview function; their other pages are the app's
  '/group', '/group/', '/group/abc', '/group/NvGvC3g6XxGbInzU1IKA', '/group/a-b_c', '/group/abc/', '/group/abc/invite',
  '/group/abc/screen', '/group/abc/join', '/group/abc/dashboard', '/group//x', '/group/abc.json',
  // Near misses of "group"
  '/g', '/gr', '/gro', '/grou', '/groups', '/groupx/abc', '/grp/abc', '/grou/abc', '/gr/abc', '/gx',
  // Language pages and guides
  '/en', '/en/', '/tr/', '/guide', '/guide/', '/guide/faq/', '/guide/khitma-for-the-deceased/',
  // Files
  '/apple-app-site-association', '/.well-known/apple-app-site-association', '/.well-known/assetlinks.json', '/index.html',
  '/main-ABC123.js', '/chunk-XYZ.js', '/polyfills-Q.js', '/styles-ABC.css', '/media/font-ABC.woff2', '/assets/translate/ar.json',
  '/assets/icons/favicon-32x32.png', '/favicon.ico', '/manifest.webmanifest', '/ngsw-worker.js', '/sitemap.xml', '/robots.txt',
  '/llms.txt', '/1225c1545f69fa71487f15a8629dcabb.txt',
];

test.describe('how Hosting caches the app', () => {
  test('every page is revalidated, except a group’s own address, which the preview function decides', () => {
    const matches = new RegExp(pagesRule.regex!);
    for (const path of PATHS) {
      expect(matches.test(path), path).toBe(revalidated(path));
    }
  });

  test('the rule is RE2, and no other rule sets how /group/{id} is cached', () => {
    // RE2 has no lookaround and no back-references.
    expect(pagesRule.regex).not.toMatch(/\(\?[=!<]|\\[1-9]/);
    for (const rule of rules.filter((rule) => rule !== pagesRule && setsCache(rule))) {
      expect(rule.source ?? rule.regex, 'a rule that could match /group/{id}').not.toMatch(/group|\*\*\/!\(/);
    }
  });
});
