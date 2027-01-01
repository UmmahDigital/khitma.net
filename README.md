# Khitma

This project was generated with [Angular CLI](https://github.com/angular/angular-cli) version 11.0.6 and now runs on Angular 22.
It needs Node.js 24 LTS (24.15+, or 22.22.3+; Angular 22 rejects Node 25); the local demo and the end-to-end tests also need Java 21+ for the Firestore emulator.

## Running locally

On a Mac with Homebrew (both packages are keg-only, so add the `export` line to `~/.zshrc` to keep it):

```sh
brew install node@24 openjdk@21
export PATH="/opt/homebrew/opt/node@24/bin:/opt/homebrew/opt/openjdk@21/bin:$PATH"
npm ci
```

### With sample khitmas (nothing touches production)

`npm run demo` starts the Firestore emulator, fills it with sample khitmas, and serves the app against it at http://localhost:4201. It reloads as you edit. Stop it with Ctrl+C; every start begins again from the same samples.

Open a sample khitma and tap a name under «انضممت من قبل؟ اختر اسمك…» to be that person. Use a private window to be a second person at the same time.

| Open | As | To see |
|---|---|---|
| `/group/demo-family` | «أبو أحمد», the admin | booking ages in the names list; in the admin tools, «إتاحة المحجوز منذ أسبوع أو أكثر (2)» and «تكرار الختمة تلقائيًا»; tapping a booked juz; the countdown and the help-finish card |
| `/group/demo-family` | «سارة» | «أتممت قراءة جزء 5»: the next free juz is offered, with an image for WhatsApp Status |
| `/group/demo-memorial` | «مريم» | finishing juz 30 completes the khitma: the supplication for the deceased, a Status image, «ابدأ ختمة جديدة» |
| `/group/demo-friday` | anyone, e.g. «عمر» | its weekly round was due, so opening it starts the next one: everyone moves to their next juz |
| `/new?type=onetime` | | the purpose question, memorial titles, the deadline |
| `/guide/khitma-for-the-deceased/` | | the guides |

- **Invitations:** open `/group/demo-family/invite` and press «نسخ الرسالة». Open the link from the copied message (it ends in `?r=…`) in a private window, join with a new name and finish a juz; back in the first window, the home page shows «أثر دعواتك».
- **Another date:** while the demo runs, `npm run demo:browse -- 2027-02-20` opens it in a phone-sized browser whose clock reads that date, so the home page offers the Ramadan khitmas. `npm run demo:browse -- 2027-03-01 /group/demo-ramadan`, as «أبو أحمد», shows the "continue weekly after Eid?" question. The browser needs `npx playwright install chromium` once.
- **The bell** shows the Ramadan announcement from `tools/ramadan/README.md`, to review in place. It appears once you have joined a khitma.
- Stop the demo before `npm run e2e`: the tests reuse its emulator and clear it.

### Against the real database

`npm start` (`ng serve`) serves the app at https://localhost:4200 (a self-signed certificate) against the **production** Firestore: anything you create or change there is real. Analytics are off. The app reloads as you edit.

## Code scaffolding

Run `ng generate component component-name` to generate a new component. You can also use `ng generate directive|pipe|service|class|guard|interface|enum|module`.

## Build

Run `npm run build:prod` for a production build. The build artifacts will be stored in `dist/khitma`, which Firebase Hosting serves.

The Firebase SDK stays on version 11: version 12 and later add about 50 kB to every first visit (transferred), for Firestore features the app doesn't use. Check a new major against `.browserslistrc` the way the README describes for Angular (the old-browser project and a real Chromium 79).

## Updates

The app has no service worker. Until November 2026 it had Angular's, which served the app from the phone: the first opening after a release still ran the one before, and a page kept open stayed on its release until it was reloaded, for weeks on some phones (the update dialog had «لاحقًا»). One wrote a member's name over another's in a daily khitma (see "Offline"). Now every opening gets the current release: the page is revalidated (`no-cache` in `firebase.json`) and names the release's bundles, which browsers keep for a year (`immutable`: their names change with their content).

A page that stays open still keeps the release and the data it loaded, so (`src/app/stale-page.ts`):

- back on the screen after an hour or more in the background, it loads again; not while a dialog is open or something is being typed, and only if the server answers (offline, it stays as it is, with the phone's copy);
- going to a page of the app whose file a release has replaced (Hosting keeps only the current release's files), it loads again, at that page; `index.html` does the same when its own scripts are missing, for a page sent just before a release. At most once a minute, so that a file really missing doesn't make it reload in a loop.

Phones that installed the old worker get `src/ngsw-worker.js` from its address when the app is next opened: it deletes the old worker's caches, unregisters, and loads again the pages the old worker was serving. Keep it: a phone that hasn't opened the app since still has the old worker. `e2e/tests/updates.spec.ts` checks all three.

Speed, measured on a phone network (150 ms and 1.6 Mbit/s, the CPU four times slower than a laptop's): a first visit is faster without the worker, which downloaded the whole app a second time, and Angular preloads the first bundles again (`modulepreload`, left out when there is a worker): 0.15 s sooner for the home page, 0.5 s from a group link (now compressed, see "Link previews"), with a quarter less to download. A returning visit costs one round trip, the page's revalidation (0.06 s on 4G, 0.15 s on that network); `index.html` preloads the translations meanwhile.

## Offline

Groups are kept on the phone (Firestore's persistent cache in IndexedDB, `src/app/firestore.ts`): a group opened before shows at once from the phone's copy, even when Firestore can't be reached, and changes made offline (booking or finishing a juz) are sent when the connection returns, even after the page was closed. A phone keeps them from a minute after it joined its first khitma; before that, Firestore works in memory (`hasGroupsForAMinute`). On a first visit from a link, iPhones often delete what the site stored about ten seconds in (a quarter of first visits in late 2026), and Firestore can't write anything once its database is gone: creating a khitma failed without a word. The app's own files come from the server each time it's opened (it has no service worker, see "Updates"), so a phone with no connection at all can't open it. A bar at the bottom of the screen says so while the phone is offline. Starting the next round reads the group from the server, in a transaction, so a page opened from the cache can't overwrite newer changes; offline, the admin is told it needs a connection. It starts from the round the admin was looking at: if the khitma has left that round (the button pressed twice on a slow connection, another admin), nothing starts, and the page says which round is under way.

When the server can't be reached and the phone has no copy of a khitma, its page, the join page, the big screen and the home page's list say so (`app-cannot-load`) and fill in by themselves once it answers; Firestore's empty answer from its cache only means "not known yet" (`watchDoc`). The home page lists the khitmas it does have. The texts of the interface are asked for again until they load (`common.service.ts`); until then the templates show their own, in Arabic.

`@firebase/webchannel-wrapper`, the part of Firestore that keeps the connection, is set to 1.0.5 (`overrides` in `package.json`; Firebase 11.10 brings 1.0.3). Until then, when the request that waits for changes failed without an answer, the failure was lost in module scripts like ours: after a loss of connection of a second or two that the phone didn't notice, an open khitma stopped following what others did until it was loaded again. 1.0.5 also ignores messages the server sends twice, one cause of the fault below. The override can go with Firebase 12.3 or later.

Firestore can also stop for good: a fault of its own (`INTERNAL ASSERTION FAILED`), or the phone deleting the site's data while the page is open. Nothing is read or saved from then on, so the page loads itself again (`src/app/stopped-database.ts`): at once if something the person did couldn't be saved, otherwise only when they aren't typing, answering a question or reading the mushaf; every ten minutes at most, and in memory for the next day in that tab.

A juz change carries the round it was made for (`lastJuzUpdate.round`), and the rules (`firestore.rules`) refuse one for a round that has ended: from a page that still showed yesterday's round, or sent when the connection came back, it would land on another reader's juz in the new round, and her name would appear twice. The member is told («بدأت ختمة جديدة، فلم يُسجَّل التغيير على الجزء 24…») and the app reports `juz_change_refused`. The done confirmation also checks, after «نعم», that the round is still the one it was opened in. The page of the organiser who starts a round shows the new number only with the new names: it used to change at once, and where the connection had just been lost, marking the old round's names wrote them back into the new one.

A juz change also carries whose each juz was on the screen (`lastJuzUpdate.was`, by juz, empty for a free one), and the rules refuse it if one is another reader's by then: when two people took the same free juz at once, or one did on a page that hadn't heard, the second name silently replaced the first. The member is told («سبقك قارئ آخر إلى الجزء 5…», or «أصبح الجزء 5 لقارئ آخر…»), nothing is thanked for, and the app reports `juz_change_refused` with `other_reader`. A juz that an admin freed while its reader was offline is nobody's, so her «أتممت» still counts. If the juz is already as she wanted it (the change was sent twice, or came from her other phone), nothing is said. The reason is asked of the server itself, since the page may still show what it knew before its connection was lost, and Firestore is made to listen again at once (`listenAgain`, `firestore.ts`), so the page agrees with the message. Of several marked at once, those that are still their reader's are saved, and the organiser is told about the other.

Versions of the app from before 7 November 2026 don't send their round, and some phones kept one open for weeks (the update was offered, not forced; see "Updates"). From them, the rules refuse a change that puts a name on a juz that has another reader's name; booking a free juz, finishing or freeing one, and round starts go through. In November, about 4% of active groups still received changes from such versions, and one put a member's name over another reader's finished juz in a daily khitma.

## Firestore rules

They open only the collections the app uses, each for what it does there: groups, `global` (the worldwide khitmas' counters), `refs` (what came of shared links) and `notifications`, which is read-only: announcements are written in the Firebase console.

CI deploys Hosting only. After changing `firestore.rules`, deploy them by hand: `npx firebase deploy --only firestore:rules --project quran-khitma`. The end-to-end tests run the app against them in the emulator (`e2e/tests/round-guard.spec.ts` checks them directly too). Rules have no loops (the check of an older app's change finds its juz by its key, one of 30), and a request may evaluate at most 1,000 expressions: one that goes over is refused. Before deploying a change to them, evaluate it in Google's own engine with `projects:test` of the Firebase Rules API, which runs a ruleset on sample documents without deploying it.

## The group page

Two thirds of the visits to khitmas that have run for months are a reader pressing «أتممت» and leaving, in nine seconds. What those readers' hands know stays put: that button's place (`e2e/tests/after-finishing.spec.ts` checks it to the pixel), the grid, the organiser's tools and the status message. New things go beside them.

- **From a khitma's 11th round** (`LONG_RUNNING_FROM_CYCLE` in `sequential.component.ts`), what helps people in a new khitma steps aside: «ذكّرني», and the invitation to start a khitma of their own and the status image after every juz. One line thanks them instead. The next free juz is still offered.
- **After finishing**, whoever comes back sees that line («أتممت قراءة الجزء 9، تقبّل الله منك») when nothing is left for them to read.
- **«تنازل عن الجزء»** acts at once; «تراجع» takes the juz back for eight seconds, unless someone else has taken it or a new round began.
- **The Quran page**, opened from a member's juz (`/quran/juz/9?group=…`), keeps «أتممت» and the way back below the mushaf. The khitma's page does the finishing (`finishFromQuranPage`), with the same question, round check, thanks and events; the Quran page only asks and leads there. While a page has its own bar at the bottom it puts `has-bottom-bar` on the body, and the "no connection" bar sits above it.
- **A memorial khitma** completes with a quiet heading above the supplication; the others keep their gift to open.
- **«ذكّر القرّاء»**, once every juz is taken, sends only the names still reading, with a link (`/group/{id}?check=1`): on a phone that hasn't joined, the join page lists those names, and each reader taps hers and confirms, with nothing to type. The juz is on the server before the khitma opens, because people close the page as soon as it says it's done. A phone that has joined goes to its own juz. In a khitma's first round every member can send it; later, only the admin. The full table stays in «مشاركة وضع الختمة».
- **«تسجيل إتمام عدّة أجزاء»**: admins choose ajza on the grid and mark them as read in one write (`updateAjza`), with «تراجع» for eight seconds. Tapping one juz works as it always did.

## Starting a khitma

The page after creating a juz khitma offers its organiser a juz of their own («ابدأ بنفسك») before the invitation: khitmas whose organiser takes one in the first ten minutes were completed four times as often. The form for a recurring khitma asks when each new one starts, daily, on Fridays, monthly, or by hand, which stays chosen until they choose. A one-time khitma's deadline is among «خيارات أخرى»: khitmas with one finished no more often.

## Repeating khitmas

A juz khitma can repeat by itself (`src/app/schedule.ts`): every day, every week on a chosen day, on the 1st of each month, or after each completion. No server is involved: the first member to open the group once its next round is due starts it, in a transaction, so it starts once.

- Admins turn it on in «تكرار الختمة تلقائيًا» (nothing is chosen until they choose), or with «هل تكرّرون الختمة؟» when a one-time khitma completes. Before saving, the dialog says what will happen and when the first automatic start is; after saving, that there's no need to start rounds by hand.
- A round an admin starts by hand («بدء الختمة التالية») stands in for the next automatic one, so the khitma never moves on twice: an admin's own routine comes first, and the repeat steps in on a day they don't start it. The dialog says when the one after will start, and when the round under way started if that was less than 12 hours ago.
- Each day of a daily khitma begins at 5 in the morning (`DAY_STARTS_AT`): at midnight, those who read at night came to say they had finished and found the next juz under «أتممت». Weekly and monthly khitmas start at midnight, and so do daily ones set to repeat before January 2027 (no `schedule.hour`), until their admin saves the repeat again.
- A khitma keeps the clock of the phone its repeat was set on (`schedule.zone`). More than half of khitmas have members in several time zones, and the next start used to follow the clock of whoever opened it first, so one relative abroad could move everyone on twice in a day. Khitmas set to repeat before then have no zone: they still follow whoever opens them, but never start two rounds within half a round.
- The first automatic start leaves the round under way at least half a round (12 hours for a daily khitma): a khitma created, or set to repeat, in the evening doesn't move on that night.
- A daily Ramadan khitma (`template=ramadan-daily`) made in Rajab or Sha'ban waits for Ramadan (`startsOn`, the calendar's first day): its page says when it begins, people choose their ajza, and its first round lasts through that day. Before, one made when the announcement goes out was at its 15th round when Ramadan began. Until it begins nobody is reminded and no booking counts as late, and rounds its admin starts meanwhile don't put it off.
- Every round start records who started it (`roundStartedBy`: `admin` or `schedule`). A round that started by itself keeps the one it replaced (`previousRound`): for 12 hours the page says when it started, and admins can undo it, «تراجع», which puts the previous round back exactly, names and ✓ marks, in a transaction. Rounds an admin starts look as they always did.

## Names

A member's juz is the one under her exact name, as always. Members type their name when they join and admins type names in the names list, so one person's name is sometimes written two ways (ة or ه, أ or ا, a mark copied from WhatsApp; `src/app/names.ts`): when a member has no juz and a booked juz has her name written that way, she is asked «هل اسمك مكتوب في الختمة هكذا؟» and takes it in one tap. Nobody else sees anything. When every juz is taken and none is under her name at all, not even a finished one, the page says so and lets her pick her name as the khitma writes it: it showed nothing before, and members wrote that their juz had gone. Not to the admin, who may not be reading, nor in a one-time khitma, which offers latecomers a juz instead (`src/app/all-booked.ts`). In same-task and pages groups the name is the member's key in the document, so it is always addressed with a `FieldPath`: in a dotted path, «د. سارة» split in two. A member who types her name again on another phone keeps her task and her pages. The extra organisers («مسؤولون إضافيّون») are one line of text, separated in every way people write: a member has the organiser's tools when her name is there in whole words (`src/app/organisers.ts`), not as part of someone else's («نور» in «نورة», «سارة» in «أم سارة»). In the names list, rows keep what the admin is typing while others change their ajza; «حفظ» or the keyboard's own button saves a name, and a booking's age shows from its third day.

## Text size and dark mode

Text sizes are relative to the page's root size: write `font-size: text(20px)` (`src/_variables.scss`), which is 20px at the default size. «حجم النص» in the menu sets the root to 100%, 112.5% (default), 125% or 140% of the browser's own size (`src/app/text-size.ts`); the choice is kept on the phone and applied before the first paint by a script in `src/index.html`.

The app is dark when the phone is (`prefers-color-scheme`). Colours that change are custom properties in `src/_color-scheme.scss`, whose light values are the app's colours as they always were: use `var(--surface)`, `var(--text)`, `var(--primary)` and the others there, and the `dark` mixin from `src/_variables.scss` for a colour used in one place. Material's components get its dark theme, for the components the app uses: add a component's `*-color` mixin there when starting to use a new one. The loading screen in `index.html` and the guides (`src/guide/guide.css`) follow too. Screenshot baselines starting with `dark-` show the dark screens.

The moon (or sun) in the toolbar picks the other look (`src/app/theme.ts`); the choice is kept on the phone, and picking the phone's own look again forgets it, so the app follows the phone again. The dark colours stay in their `@media (prefers-color-scheme: dark)` blocks: a choice rewrites those blocks' condition to always or never (stylesheets already on the page, components' styles as they are added, and the full stylesheet when it loads), so a picked look is exactly the phone's and nothing changes for people who don't pick. Keep dark colours in such blocks, on their own rather than combined with another condition (the `dark` mixin does that). Moving Material's dark theme under a selector instead would outrank the app's own colours in `_material-compat.scss`, `_theme.scss` and the components, which win today by coming later. A script in `index.html` applies the choice to the loading screen before the first paint; the guides follow the phone only.

## Reading together in one place

The invite page shows a QR code of the invitation link, and juz khitmas can be shown on a big screen at `/group/:id/screen` (from the invite page and the admin tools): every juz with its reader, live, the code to scan, and an option to hide names, kept on that device. The codes are drawn as SVG by `src/app/shared/qr-code` with `qrcode-generator` (MIT), loaded only when a code is shown; `e2e/tests/big-screen.spec.ts` scans them back with `jsqr` (a dev dependency) to check they open the right link.

## Languages

Arabic is the source of every text; Arabic, English, French, Spanish, German, Urdu, Indonesian, Malay, Turkish and Bengali are in `src/assets/translate`, and `src/app/languages.ts` lists them (direction, the word for juz after a count, the menu's names). After changing texts, check a translation against English with `node tools/i18n/check.mjs ur`: keys, placeholders and line breaks must match. Urdu, Indonesian, Malay, Turkish and Bengali were translated by an AI and should be read by native speakers.

Someone's first visit decides their language, and it is kept: Arabic if the phone had opened the app before (it spoke Arabic to everyone until 2026) or lists Arabic among its languages; otherwise that of the link they opened, if it was shared from the app in Urdu, Indonesian, Malay, Turkish or Bengali (`?hl=ur`: many of those readers keep their phone in English), or their phone's, for those five; otherwise Arabic. iPhones tell a page only their main language. The language menu, or a `?lang=` link (the language pages use it), changes it. `index.html` applies these rules before the app starts; keep it in step with `firstLanguage` in `languages.ts`. Link previews (`functions/preview.js`) follow `?hl=` too: after changing the texts they use, run `node tools/i18n/preview-texts.mjs` and deploy the function (`npx firebase deploy --only functions:groupPreview --project quran-khitma`; CI deploys hosting only).

## Search engines and AI assistants

Public pages are plain HTML that crawlers read without JavaScript: the home page's text inside `<app-root>` and its JSON-LD (`src/index.html`), the guides in `src/guide/`, a page per language at `/en/`, `/ur/` and so on, and `src/llms.txt`. The language pages are written by `node tools/landing/render.mjs` from `tools/landing/content/<lang>.json` (check one with `node tools/i18n/check.mjs ur --landing`), and the same command writes `src/sitemap.xml`, which also gives the home page its alternates in each language (as the app's shell, `index.html` can't carry them). Group pages stay out of search results.

Once, by hand: add khitma.net to Google Search Console and Bing Webmaster Tools and submit the sitemap; after a deploy that adds or changes public pages, run `node tools/seo/indexnow.mjs` (Bing, Yandex and others use IndexNow; its key is `src/<key>.txt`).

## Running unit tests

Run `ng test` to execute the unit tests via [Karma](https://karma-runner.github.io), or `npm run test:ci` for a single headless run.

## Running end-to-end tests

The end-to-end tests use [Playwright](https://playwright.dev) against a local Firestore emulator (no real data is touched):

1. `npm run e2e:build` builds the app for the emulator into `dist/khitma-e2e`.
2. `npm run e2e` starts the emulator and a static server, then runs two projects:
   - `mobile-chromium`: every behavior test plus screenshot comparisons of the current design;
   - `oldest-supported-browser`: the behavior tests again, with Chromium made to act like the oldest phones in `.browserslistrc` (iOS 14.5, and Chromium 79 for Samsung Internet 12 and old Android WebViews).

The tests use a roomy phone (390×844). `e2e/tests/small-screens.spec.ts` also opens the pages and dialogs on phones with fewer CSS pixels: set to large text (360×595, and again with the app's largest text size), to the largest display size (320×560), and held sideways (740×340). Pages may not scroll sideways there, and every dialog button must be on the screen.

Screenshot baselines exist for macOS only (`e2e/tests/__screenshots__/darwin`), so CI skips them. After an intended design change, review the diffs and run `npm run e2e:update-screenshots`.

### Checking a real old browser

The simulated old browser cannot catch JavaScript syntax that old engines fail to parse (the Chromium in Playwright understands everything). Before changing `.browserslistrc` or upgrading Angular, also run the main flows in a real Chromium 79, the engine of Samsung Internet 12:

1. Download and unzip `https://storage.googleapis.com/chromium-browser-snapshots/Mac/706915/chrome-mac.zip` (Linux: `Linux_x64/706915/chrome-linux.zip`).
2. Run `OLD_CHROMIUM=/path/to/chrome-mac/Chromium.app/Contents/MacOS/Chromium OLD_CHROMIUM_X64=1 npm run e2e -- --project=mobile-chromium real-old-browser`. `OLD_CHROMIUM_X64=1` runs this Intel-only build through Rosetta on Apple Silicon; leave it out elsewhere. Screenshots of each screen are saved under `e2e/.results`.

## Tools

- `node tools/metrics/weekly-report.mjs`: the weekly numbers, read-only from Firestore: groups created, first-khitma completion, groups with no juz booked, repeat rate, active recurring groups; where new juz groups stop on the way to their first khitma (a juz booked, a second name, half read, 27 of 30, completed, stalled near the end); and one-time against recurring khitmas, by how they were created. The same khitma created again by the same person within ten minutes is an accidental copy and counts once. It needs a `gcloud` login that can read the project, and prints counts only, never names or titles.
- `node tools/icons/update-icon-font.mjs`: rebuilds the small icon font after an icon is added to a template (`e2e/tests/icons.spec.ts` checks it).
- `node tools/og-images/render.mjs`: renders the link-preview images in `src/assets/og/` from the HTML templates in `tools/og-images/`.
- `tools/ramadan/README.md`: the Ramadan announcement (an in-app notification to add in Firestore, and a WhatsApp message), to publish by hand in mid-Sha'ban.
- `tools/demo/`: the local demo's sample khitmas (`seed.mjs`) and the date-changing browser (`browse.mjs`); see "Running locally".

## Reports from people's phones

Problems on people's phones reach Google Analytics as events (`src/app/field-reports.ts`), without names or titles:

- `app_error`: an error the app didn't handle, with `error_message` (anything not in English, such as a name in it, becomes `…`), `error_where` (file and position) and `error_source` (`angular`, `window` or `promise`). Each error is sent once, and at most five per page.
- `dialog_offscreen`: a dialog whose buttons reach outside the screen (on a page that isn't zoomed in), with `dialog` (its component, e.g. `app-start-new-khitma`), `overflow_px`, `viewport` and `root_font_px`.

To see the parameters in GA4's reports, register them once as event-scoped custom dimensions (Admin → Custom definitions). The same goes for the parameters of the features' own events: `text_size_changed` (`text_size`), `theme_changed` (`theme`), `reminder_added` (`calendar`), `all_booked_suggestion` (`action`, `step`), `member_reclaimed` (`source`: `dashboard`, `no_juz`, or none from the join page), `juz_done_batch` (`count`), `repeat_prompt` (`action`), `big_screen_names` (`hidden`), and `schedule` on `group_created`.

## Backups

Firestore keeps, for project `quran-khitma`:

- point-in-time recovery: the database as it was at any minute of the last 7 days;
- a backup every day, kept 7 days, and every Sunday, kept 14 weeks (`gcloud firestore backups list --location=nam5 --project=quran-khitma`);
- delete protection on the database.

To put groups back as they were before a bad write (vandalism, a broken release), within 7 days: export them as they were at a minute before it, then import that export. Documents with the same IDs are overwritten; groups created since are kept. The bucket must be in the database's location (nam5, in the US).

```sh
gcloud firestore export gs://BUCKET/restore-1 --collection-ids=groups --snapshot-time=2026-11-01T06:00:00Z --project=quran-khitma
gcloud firestore import gs://BUCKET/restore-1 --collection-ids=groups --project=quran-khitma
```

Further back, restore a backup into a new database, then export from it and import into `(default)` the same way:
`gcloud firestore databases restore --source-backup=projects/quran-khitma/locations/nam5/backups/BACKUP_ID --destination-database=restored --project=quran-khitma`.

## Link previews

Shared group links (`/group/{id}`) are answered by a small Cloud Function (`functions/`): it returns the app's
`index.html` with the khitma's title and progress in its preview tags, marked `noindex` (see `functions/preview.js`).
Firebase Hosting sends those links to it (`firebase.json` rewrites). It answers compressed (Hosting compresses only
static files: 16 kB instead of 114) and says how long Hosting's CDN keeps the answer (`functions/response.js`): a day
for someone opening the link (browsers send `Sec-Fetch-Dest: document`), 5 minutes for link previews, whose progress
should be current; `Vary: Sec-Fetch-Dest` keeps the two apart, and every deploy empties the CDN. The app has no service
worker (see "Updates"), so every opening of a group link reaches the CDN or this function, which takes about half a
second more: the copy for people lasts as long as a release.

- Hosting's header rules are matched before rewrites and override the function's own headers, so no rule in
  `firebase.json` may set `Cache-Control` for `/group/{id}`: the `no-cache` rule for pages is a regular expression that
  leaves it out (RE2, which has no lookahead: hence its long form). `e2e/tests/hosting.spec.ts` checks it.
- The function revalidates `index.html` on every request (an ETag check), because a copy from before a deploy would name
  bundles that no longer exist. It reads it from the site the visitor used, so preview channels work too
  (`functions/shell.js`).
- If Firestore can't be read, the page goes out without the khitma's tags; if `index.html` can't be fetched, the last
  copy is used, or the page reloads itself after two seconds.
- One instance is kept warm (`minInstances: 1` in `functions/index.js`, about $8 a month), so people opening a shared
  link don't wait for a cold start. Set it to 0 to drop the cost.
- Deploy the function before Hosting starts pointing at it:
  `cd functions && npm ci && cd .. && firebase deploy --only functions:groupPreview --project quran-khitma`.
  CI deploys Hosting only, so a change in `functions/` is deployed by hand the same way.
- After deploying both, check a group's link: `curl -sI -H 'Accept-Encoding: br' -H 'Sec-Fetch-Dest: document'
  https://khitma.net/group/{id}` answers `s-maxage=86400` and `content-encoding: br` (and `x-cache: HIT` the second
  time); without `Sec-Fetch-Dest`, as a link preview asks, `s-maxage=300`.
- Tests: `cd functions && npm test`.
- Locally: `echo SITE_ORIGIN=http://127.0.0.1:5000 > functions/.env.local`, then
  `firebase emulators:start --only hosting,functions,firestore --project demo-khitma` and open `/group/{id}`.

## Further help

To get more help on the Angular CLI use `ng help` or go check out the [Angular CLI Overview and Command Reference](https://angular.io/cli) page.
