import { Breakpoints } from '@angular/cdk/layout';
import { Component, ElementRef, EventEmitter, Input, OnChanges, OnDestroy, OnInit, Output, SimpleChanges, ViewChild, ChangeDetectionStrategy } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { MatSnackBarRef } from '@angular/material/snack-bar';
import { Title } from '@angular/platform-browser';
import { Router } from '@angular/router';
import { GoogleAnalyticsService } from '../../../../../analytics';
import { Subject } from 'rxjs';
import { AlertService } from '../../../../../alert.service';
import { StartNewKhitmaComponent, StartNewKhitmaData } from '../../../../../dialog/start-new-khitma/start-new-khitma.component';
import { GET_JUZ_READ_EXTERNAL_URL, Juz, JUZ_STATUS, KhitmaGroup, KhitmaGroup_Sequential, KHITMA_CYCLE_TYPE, NUM_OF_AJZA, readerOf } from '../../../../../entities/entities';
import { ChangeRefused, JuzChange, KhitmaGroupService } from '../../../../../khitma-group.service';
import { listenAgain } from '../../../../../firestore';
import { LocalDatabaseService } from '../../../../../local-database.service';
import { NativeShareService } from '../../../../../native-share.service';
import { SharingService } from '../../../../../sharing.service';
import { ReferralService } from '../../../../../referral.service';
import { impactLines } from '../../../../../referral';
import { khitmaName, memorialDua, ONE_TIME_PURPOSES, Purpose } from '../../../../../purpose';
import { renderShareCard } from '../../../../../share-card';
import { awaitedDay, awaitingText, newSchedule, nextRoundAt, repeatText, RoundSchedule, savedScheduleText, whenText } from '../../../../../schedule';
import { firstFridayAfterRamadan, hijri, isAfterRamadanPromptTime } from '../../../../../ramadan';
import { ajzaCount, checkMessage, fill, freeAjza, helpFinishMessage, readingAjza } from '../../../../../share-messages';
import { offersReadingWhenAllBooked, suggestedJuz } from '../../../../../all-booked';
import { googleCalendarUrl, icsFile, Reminder, reminderStart } from '../../../../../reminder';
import { startLikeParams } from '../../../../../start-like';
import { isRtl } from '../../../../../languages';
import { nameKey, namesIn } from '../../../../../names';
import { JuzRename } from '../../../../../shared/juz/juz.component';
import { countdownText, daysUntil, localDeadlineText } from '../../../../../deadline';
import { bookedForDays, bookingAgeText, staleBookings } from '../../../../../booking-age';
import { JuzAction, JuzActionsComponent, JuzActionsData } from '../../../../../dialog/juz-actions/juz-actions.component';
import { ConfirmDialogComponent, ConfirmDialogModel } from '../../../../../shared/confirm-dialog/confirm-dialog.component';
import { CommonService } from '../../../../../service/common.service';

/** How long after a round starts the page says when, and admins can undo it. */
const RECENT_START_MS = 12 * 3_600_000;
/** «جارٍ بدء الختمة…» stays until the server answers; on a bad connection Firestore gives up after about 75 seconds. */
const STARTING_SHOWN_MS = 90_000;
/** By then, the page has normally heard of a round it has just started. */
const HEARD_BY_MS = 1_500;
/** From this round on, everyone knows the way: the page no longer offers what helps people in a new khitma. */
const LONG_RUNNING_FROM_CYCLE = 10;
/** How long «تراجع» stays after a juz was given back, or several were marked as read. */
const UNDO_MS = 8_000;

@Component({
    selector: 'app-group-sequential',
    templateUrl: './sequential.component.html',
    styleUrls: ['./sequential.component.scss'],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class Group_Sequential_Component implements OnInit, OnChanges, OnDestroy {



  @Input()
  // @GroupTypeConverter()
  group: KhitmaGroup_Sequential;


  @Input() groupWatch$: Subject<KhitmaGroup_Sequential>;
  @Input() userWatch$?: Subject<string>;
  @Input() isAdmin: boolean;
  @Input() username: string;

  @Output() onAchievement?= new EventEmitter();


  myAjzaIndexes: number[];
  showNames = false;
  /** Set when this member finishes a juz: the next free juz after it is offered, until taken or dismissed. */
  offerAfter: number = null;
  private offerRound: number = null;
  /** The juz the member just finished, so its circle can mark the moment. */
  celebrateJuzIndex: number = null;
  /** «جزء آخر» moves the suggestion on, when every juz is taken (see suggestion). */
  suggestionStep = 0;
  /** The juz whose «ذكّرني» menu is open. */
  reminderJuz: number = null;
  /** Whether the names are open for a member who has no juz under theirs (see hasNoJuzHere). */
  choosingName = false;
  /** The juz this member just gave back, while «تراجع» can still undo it. */
  private givenBack: { juzIndex: number; round: number; message: MatSnackBarRef<unknown> } | null = null;


  constructor(private groupsApi: KhitmaGroupService,
    private localDB: LocalDatabaseService,
    private dialog: MatDialog,
    private $gaService: GoogleAnalyticsService,
    private titleService: Title,
    private alert: AlertService,
    private sharing: SharingService,
    private referral: ReferralService,
    private nativeShare: NativeShareService,
    private router: Router, public common: CommonService) {
  }


  ngOnInit(): void {

    this.showNames = this.isAdmin;

    // Next to the invite button: what this member's earlier invitations brought about.
    this.referral.myImpact().then((stats) => {
      this.impactLine = impactLines(stats, this.common.translation, this.common.currentLanguage)[0] ?? null;
    });

    this.userWatch$.subscribe(action => {

      switch (action) {
        case 'leave-group': {

          const round = this.round;
          this.myAjzaIndexes.forEach(juzIndex => {
            this.saveJuz(juzIndex, "", JUZ_STATUS.IDLE, round, this.username);
          });
          break;
        }
      }
    })

    // After this first look: the thanks change what the page around it shows.
    setTimeout(() => this.finishFromElsewhere());
  }

  ngOnChanges(changes: SimpleChanges): void {
    this.myAjzaIndexes = this.group.getMyAjzaIndexes(this.username); // [todo]: validate need

    if (this.offerRound !== this.round) {
      // The thanks and the offer were for a juz of the round that ended, and so was the choice of several to mark.
      this.offerAfter = null;
      this.offerRound = this.round;
      this.stopMarking();
    }
    if (this.marking) {
      // Whoever finished hers meanwhile has marked it.
      this.marking = new Set([...this.marking].filter((index) => this.group.ajza[index].status === JUZ_STATUS.BOOKED));
    }
    // Someone took the juz, or a new round began: there is nothing left to undo.
    const { juzIndex, round } = this.givenBack ?? {};
    if (this.givenBack && (round !== this.round || this.group.ajza[juzIndex].status !== JUZ_STATUS.IDLE)) {
      this.givenBack.message.dismiss();
    }
  }

  ngOnDestroy(): void {
    this.givenBack?.message.dismiss();
    this.stopMarking();
  }

  /** The round on the screen: what a juz change is made for (see saveJuz). */
  private get round(): number {
    return this.group?.cycle || 0;
  }

  /** Whether this khitma has gone round so many times that its members come every day and know what to do. */
  get isLongRunning(): boolean {
    return this.round >= LONG_RUNNING_FROM_CYCLE;
  }

  /** Saves a change to one juz; `was` is whose it was on the screen, '' for a free one. */
  private saveJuz(juzIndex: number, owner: string, status: number, round: number, was: string) {
    this.saveAjza([{ index: juzIndex, owner, status, was }], round);
  }

  /**
   * Saves changes made while round `round` was on the screen. If a new round has started since, they aren't saved (the
   * rules refuse them if this page hasn't heard yet): they were meant for ajza that are now other readers'. Nor is a
   * change to a juz that has become another reader's in this round. The member is told.
   */
  private saveAjza(changes: JuzChange[], round: number) {
    if (this.round !== round) {
      this.roundMovedOn(changes[0].index, round);
      return;
    }
    this.groupsApi.updateAjza(this.group.id, changes, round).catch((error) => {
      if (!(error instanceof ChangeRefused)) {
        // Reported as before, as an unhandled error (field-reports.ts).
        throw error;
      }
      if (error.ajza.includes(this.offerAfter)) {
        // Nothing was saved, so there is nothing to thank for.
        this.offerAfter = null;
        this.celebrateJuzIndex = null;
      }
      const refused = changes.find(({ index }) => index === error.ajza[0]);
      if (error.because === 'round') {
        this.roundMovedOn(refused.index, round);
      } else {
        this.changedHands(refused.index, !refused.was && refused.owner === this.username);
      }
    });
  }

  /** The juz is someone else's by now, so the change wasn't saved. `taken`: the member wanted it for herself. */
  private changedHands(juzIndex: number, taken: boolean) {
    const t = this.common.translation.sequential ?? {};
    const text = taken
      ? t.juzTaken || 'سبقك قارئ آخر إلى الجزء {juz}. اختر جزءًا آخر.'
      : t.readerChanged || 'أصبح الجزء {juz} لقارئ آخر، فلم يُسجَّل التغيير.';
    this.alert.show(fill(text, { juz: juzIndex + 1 }), 8000);
    this.$gaService.send('juz_change_refused', { reason: 'other_reader' });
  }

  private roundMovedOn(juzIndex: number, round: number) {
    const t = this.common.translation.sequential ?? {};
    // Once this page shows the new round, it can say which juz is the member's now.
    const mine = this.round !== round ? this.group.getMyAjzaIndexes(this.username) : [];
    const text = mine.length === 1
      ? fill(t.roundMovedMine || 'بدأت ختمة جديدة، فلم يُسجَّل التغيير على الجزء {juz}. جزؤك فيها {mine}.', { juz: juzIndex + 1, mine: mine[0] + 1 })
      : fill(t.roundMoved || 'بدأت ختمة جديدة، فلم يُسجَّل التغيير على الجزء {juz}.', { juz: juzIndex + 1 });
    this.alert.show(text, 8000);
    this.$gaService.send('juz_change_refused', { reason: 'round_ended' });
  }



  getMyLastReadJuz(ajza: Juz[]) {

    for (let i = (NUM_OF_AJZA - 1); i >= 0; i--) {
      if (ajza[i].owner === this.username) {
        return ajza[i];
      }
    }

    return null;
  }

  /**
   * Whether a juz changed while the admin was being asked about it: its reader finished it, or it is another reader's
   * now. The answer was about what it was, so nothing is saved, and the grid shows what it is. (A round that ended
   * meanwhile is told by saveJuz.)
   */
  private changedSince(juz: Juz, round: number): boolean {
    const now = this.group.ajza[juz.index];
    return this.round === round && (now.status !== juz.status || (now.owner || '') !== (juz.owner || ''));
  }

  adminJuzUpdate(juz: Juz) {

    // The round on the screen when the admin tapped: a dialog stays open while a new round may start.
    const round = this.round;

    if (juz.status == JUZ_STATUS.BOOKED) {
      // A tap used to mark the juz read right away, so one mis-tap marked someone else's juz as read. Now the admin
      // says what they meant, seeing whose booking it is and how old it is.
      const days = bookedForDays(juz);
      const data: JuzActionsData = {
        juzNumber: juz.index + 1,
        owner: juz.owner,
        ageText: days === null ? null : bookingAgeText(days, this.common.translation, this.common.currentLanguage),
      };
      this.dialog
        .open<JuzActionsComponent, JuzActionsData, JuzAction>(JuzActionsComponent, { data, maxWidth: '80vw', width: window.innerHeight > 420 ? '320px' : '560px' })
        .afterClosed()
        .subscribe((action) => {
          if (!action || this.changedSince(juz, round)) {
            return;
          }
          if (action === 'done') {
            const completesKhitma = this.round === round && this.isLastJuz(juz.index);
            this.saveJuz(juz.index, juz.owner, JUZ_STATUS.DONE, round, readerOf(juz));
            if (completesKhitma) {
              this.$gaService.send('khitma_completed', { completed_by: 'admin' });
            }
          } else {
            this.saveJuz(juz.index, '', JUZ_STATUS.IDLE, round, readerOf(juz));
          }
          this.$gaService.send('admin_juz_update', { action });
        });
    }

    if (juz.status == JUZ_STATUS.DONE) {

      const t = this.common.translation.sequential;
      const dialogData = new ConfirmDialogModel(fill(t?.dialog || 'إتاحة الجزء {juz}؟', { juz: juz.index + 1 }),
        t?.releaseText || 'سيُحذف اسم قارئه، ويُتاح للاختيار من جديد.', t?.releaseYes, this.common.translation.dialog?.cancel);

      const dialogRef = this.dialog.open(ConfirmDialogComponent, {
        data: dialogData,
        maxWidth: "80vw"
      });

      dialogRef.afterClosed().subscribe(dialogResult => {

        if (dialogResult && !this.changedSince(juz, round)) {
          this.saveJuz(juz.index, "", JUZ_STATUS.IDLE, round, readerOf(juz));
          this.$gaService.send('admin_juz_update', { action: 'clear' });
        }

      });

    }

  }

  // "Help finish": while ajza have no reader, everyone can invite people for exactly those; once every juz is
  // taken, the admin can remind whoever is still reading. Most khitmas that stall have free ajza left.

  get freeAjza(): number[] {
    return freeAjza(this.group.ajza);
  }

  get readingAjza(): number[] {
    return readingAjza(this.group.ajza);
  }

  get freeAjzaText(): string {
    // Close to the end, say so: the last few ajza are the ones that most often never get read.
    const few = this.freeAjza.length <= 5 && this.group.ajza.filter((juz) => juz.status !== JUZ_STATUS.DONE).length <= 5;
    const template = few
      ? this.common.translation.sharing?.freeLeftFew || 'اقتربت الختمة: بقي {count} بلا قارئ'
      : this.common.translation.sharing?.freeLeft || 'بقي {count} بلا قارئ';
    return fill(template, { count: ajzaCount(this.freeAjza.length, this.common.currentLanguage) });
  }

  get allBookedText(): string {
    const template = this.common.translation.sharing?.allBooked || 'كلّ الأجزاء محجوزة، و{count} قيد القراءة';
    return fill(template, { count: ajzaCount(this.readingAjza.length, this.common.currentLanguage) });
  }

  /**
   * Every juz of a one-time khitma is taken and none is this member's: a juz to read anyway, for the reward
   * (all-booked.ts). Not where the member's juz is most likely under her name written differently: in a khitma that
   * repeats, or when a booked juz has her name written another way.
   */
  get suggestion(): number | null {
    // Not while the member is being thanked for the juz they just finished.
    if (this.group.isDone() || this.group.hasIdleAjza() || this.myAjzaIndexes?.length || this.offerAfter !== null) {
      return null;
    }
    if (!offersReadingWhenAllBooked(this.group) || this.myNameWrittenDifferently.length) {
      return null;
    }
    return suggestedJuz(this.group.ajza, this.group.id, new Date(), this.suggestionStep);
  }

  suggestionText(key: string, fallback: string): string {
    return fill(this.common.translation.sequential?.[key] || fallback, { juz: this.suggestion });
  }

  readSuggestion() {
    this.$gaService.send('all_booked_suggestion', { action: 'read', step: this.suggestionStep });
  }

  anotherSuggestion() {
    this.suggestionStep++;
    this.$gaService.send('all_booked_suggestion', { action: 'another', step: this.suggestionStep });
  }

  // «ذكّرني»: an event in the member's own calendar to read the juz they booked (reminder.ts).

  private reminderFor(juzIndex: number): Reminder {
    const t = this.common.translation.reminder ?? {};
    return {
      title: fill(t.title || '📖 قراءة الجزء {juz} – {khitma}', { juz: juzIndex + 1, khitma: this.group.title }),
      details: fill(t.details || 'بعد قراءته، سجّل إتمامه في صفحة الختمة:\n{url}', { url: this.referral.groupUrl(this.group.id) }),
      start: reminderStart(awaitedDay(this.group.startsOn) ?? new Date()),
    };
  }

  get googleReminderUrl(): string {
    return this.reminderJuz === null ? '' : googleCalendarUrl(this.reminderFor(this.reminderJuz));
  }

  reminderAdded(calendar: 'google' | 'phone') {
    this.$gaService.send('reminder_added', { calendar });
  }

  /** The phone's calendar: an .ics file, which iPhones and Android phones open with their calendar app. */
  downloadReminder() {
    const juz = this.reminderJuz + 1;
    const ics = icsFile(this.reminderFor(this.reminderJuz), new Date(), `${this.group.id}-${juz}-${Date.now()}@khitma.net`);
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([ics], { type: 'text/calendar;charset=utf-8' }));
    link.download = `khitma-juz-${juz}.ics`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
    this.reminderAdded('phone');
  }

  /** "موعد إتمام الختمة: الجمعة 6/3/2026 — بعد 5 أيام", or the date the admin typed (groups before picking existed). */
  get deadlineLine(): string | null {
    if (this.group.isDone()) {
      return null;
    }
    const label = this.common.translation.deadline?.label || 'موعد إتمام الختمة';
    const lang = this.common.currentLanguage;
    if (this.group.targetAt) {
      const days = countdownText(daysUntil(this.group.targetAt), this.common.translation, lang);
      return `${label}: ${localDeadlineText(this.group.targetAt, lang)} — ${days}`;
    }
    return this.group.targetDate ? `${label}: ${this.group.targetDate}` : null;
  }

  shareFreeAjza() {
    const message = helpFinishMessage(this.common.translation, this.common.currentLanguage, this.group.title, this.referral.groupUrl(this.group.id), this.freeAjza, this.deadlineLine);
    this.sharing.whatsapp(message, 'free_juz', this.group.id);
  }

  /**
   * Once every juz is taken, the admin reminds whoever is still reading. In a khitma's first round every member can: new
   * khitmas stop there most often, and their admin is often the one who doesn't come back.
   */
  get canRemind(): boolean {
    return this.isAdmin || !this.round;
  }

  remindReaders() {
    const reading = this.group.ajza.filter((juz) => juz.status === JUZ_STATUS.BOOKED);
    const message = checkMessage(this.common.translation, this.common.currentLanguage, this.group.title, this.referral.checkUrl(this.group.id), reading);
    this.sharing.whatsapp(message, 'check_link', this.group.id);
  }

  // «تسجيل إتمام عدّة أجزاء»: admins copy the group's WhatsApp replies into the app, five juz or more at a time, and each
  // took two taps. They choose them on the grid, and mark them with one. Tapping a juz otherwise works as it always did.

  /** The ajza chosen so far; null when not choosing. */
  marking: Set<number> | null = null;

  @ViewChild('markingCard') private markingCard?: ElementRef<HTMLElement>;

  startMarking() {
    this.marking = new Set();
    document.body.classList.add('has-bottom-bar');
    // The whole grid in view, below what to do.
    setTimeout(() => this.markingCard?.nativeElement.scrollIntoView({ block: 'start', behavior: 'smooth' }));
  }

  stopMarking() {
    if (this.marking) {
      this.marking = null;
      document.body.classList.remove('has-bottom-bar');
    }
  }

  /** «تسجيل إتمام 5 أجزاء». */
  get markText(): string {
    const t = this.common.translation.sequential ?? {};
    return this.marking?.size
      ? fill(t.markDone || 'تسجيل إتمام {count}', { count: ajzaCount(this.marking.size, this.common.currentLanguage, 'object') })
      : t.markSeveral || 'تسجيل إتمام عدّة أجزاء';
  }

  private toggleChosen(juz: Juz) {
    if (juz.status !== JUZ_STATUS.BOOKED) {
      return;
    }
    const chosen = new Set(this.marking);
    if (!chosen.delete(juz.index)) {
      chosen.add(juz.index);
    }
    this.marking = chosen;
  }

  markChosen() {
    const round = this.round;
    const chosen = [...this.marking].sort((a, b) => a - b).map((index) => ({ index, owner: this.group.ajza[index].owner }));
    this.stopMarking();
    if (!chosen.length) {
      return;
    }
    const completesKhitma = this.group.ajza.every((juz) => juz.status === JUZ_STATUS.DONE || chosen.some(({ index }) => index === juz.index));
    this.saveSeveral(chosen, JUZ_STATUS.DONE, round);
    this.$gaService.send('juz_done_batch', { count: chosen.length });
    if (completesKhitma) {
      this.$gaService.send('khitma_completed', { completed_by: 'admin' });
    }

    const t = this.common.translation.sequential ?? {};
    const text = fill(t.marked || 'سُجّل إتمام {count}', { count: ajzaCount(chosen.length, this.common.currentLanguage, 'object') });
    this.alert.offer(text, t.undo || 'تراجع', UNDO_MS).onAction().subscribe(() => {
      // Back to being read, except what changed hands meanwhile.
      const back = chosen.filter(({ index, owner }) => this.group.ajza[index].status === JUZ_STATUS.DONE && this.group.ajza[index].owner === owner);
      if (this.round === round && back.length) {
        this.saveSeveral(back, JUZ_STATUS.BOOKED, round);
        this.$gaService.send('juz_done_batch_undone', { count: back.length });
      }
    });
  }

  private saveSeveral(ajza: { index: number; owner: string }[], status: number, round: number) {
    this.saveAjza(ajza.map(({ index, owner }) => ({ index, owner, status, was: owner })), round);
  }

  /** The first free juz after the one just finished (wrapping from 30 to 1), while the offer is open. */
  get offeredJuz(): number | null {
    if (this.offerAfter === null || this.group.isDone()) {
      return null;
    }
    for (let step = 1; step < NUM_OF_AJZA; step++) {
      const index = (this.offerAfter + step) % NUM_OF_AJZA;
      if (this.group.ajza[index]?.status === JUZ_STATUS.IDLE) {
        return index;
      }
    }
    return null;
  }

  /**
   * «أتممت قراءة الجزء 9، تقبّل الله منك», when nothing is left for the member to do: whenever they come back after
   * finishing (the page didn't say, and people wondered whether it was saved), and in a khitma that has gone round
   * many times, right after they finish. Newer khitmas, and the offer of another juz, have their own thanks then.
   */
  get finishedText(): string | null {
    const t = this.common.translation.sequential ?? {};
    const one = (juzIndex: number) => fill(t.finishedJuz || 'أتممت قراءة الجزء {juz}، تقبّل الله منك', { juz: juzIndex + 1 });
    if (this.group.isDone()) {
      return null;
    }
    if (this.offerAfter !== null) {
      return this.isLongRunning && this.offeredJuz === null ? one(this.offerAfter) : null;
    }
    const finished = this.myAjzaIndexes.length ? [] : this.myFinishedAjza;
    return finished.length > 1 ? t.finishedAll || 'أتممت قراءة أجزائك، تقبّل الله منك' : finished.length ? one(finished[0].index) : null;
  }

  private get myFinishedAjza(): Juz[] {
    return this.group.ajza.filter((juz) => juz.owner === this.username && juz.status === JUZ_STATUS.DONE);
  }

  get offerTitle(): string {
    const template = this.common.translation.sequential?.nextTitle || 'جزاكم الله خيرًا 🤍 بقي {count} بلا قارئ';
    return fill(template, { count: ajzaCount(this.freeAjza.length, this.common.currentLanguage) });
  }

  offerText(key: string, fallback: string): string {
    return fill(this.common.translation.sequential?.[key] || fallback, { juz: this.offeredJuz + 1 });
  }

  acceptNextJuz() {
    const juz = this.group.ajza[this.offeredJuz];
    this.offerAfter = null;
    if (juz?.status === JUZ_STATUS.IDLE) {
      this.$gaService.send('next_juz_offer', { action: 'accepted' });
      this.juzSelected(juz);
    }
  }

  /**
   * Frees ajza booked a week or more ago and still not done, after the admin confirms. Khitmas that stall at
   * 26-29 of 30 are nearly always waiting on bookings like these.
   */
  releaseStaleBookings() {
    const stale = staleBookings(this.group.ajza, Date.now(), this.group.startsOn);
    if (!stale.length) {
      return;
    }
    const t = this.common.translation.gDashboard ?? {};
    const count = ajzaCount(stale.length, this.common.currentLanguage);
    const round = this.round;
    const dialogRef = this.dialog.open(ConfirmDialogComponent, {
      data: new ConfirmDialogModel(
        t.releaseTitle || 'إتاحة الأجزاء المتأخّرة؟',
        fill(t.releaseText || 'سيُتاح من جديد ما حُجز منذ أسبوع أو أكثر ولم يُتَمّ ({count}).', { count }),
        t.releaseYes,
        this.common.translation.dialog?.cancel
      ),
      maxWidth: '80vw',
    });
    dialogRef.afterClosed().subscribe((confirmed) => {
      if (!confirmed) {
        return;
      }
      const stillStale = stale.filter((juz) => !this.changedSince(juz, round));
      if (!stillStale.length) {
        return;
      }
      this.alert.show(fill(t.released || 'أُتيح {count} من جديد', { count: ajzaCount(stillStale.length, this.common.currentLanguage) }), 4000);
      stillStale.forEach((juz) => this.saveJuz(juz.index, '', JUZ_STATUS.IDLE, round, readerOf(juz)));
      this.$gaService.send('stale_bookings_released', { count: stillStale.length });
    });
  }

  /** The WhatsApp Status image for the moment on screen, drawn when its button is first touched. */
  private card: { key: string; image: Promise<Blob> } | null = null;

  /**
   * Draws the image for a juz just finished ("juz") or the completed khitma. Started on touch, so it's ready by the
   * click: Safari only lets a page share during a tap.
   */
  prepareCard(kind: 'juz' | 'complete'): Promise<Blob> {
    const finished = kind === 'juz' ? this.offerAfter : null;
    const key = `${kind}-${this.group.cycle || 0}-${finished}`;
    if (this.card?.key === key) {
      return this.card.image;
    }
    const t = this.common.translation.shareCard ?? {};
    // The juz just finished may not be in the group's data yet.
    const statuses = this.group.ajza.map((juz, index) => (index === finished ? JUZ_STATUS.DONE : juz.status));
    const done = statuses.filter((status) => status === JUZ_STATUS.DONE).length;
    const image = renderShareCard({
      headline: kind === 'juz'
        ? fill(t.juzHeadline || 'أتممتُ قراءة الجزء {juz}', { juz: finished + 1 })
        : t.completeHeadline || 'تمّت الختمة بفضل الله',
      title: this.group.title,
      statuses,
      highlight: finished,
      progress: fill(t.progress || 'تمّت قراءة {done} من 30 جزءًا', { done }),
      invitation: kind === 'juz' ? t.juzInvitation || 'اختاروا جزءًا وشاركونا الأجر' : t.completeInvitation || 'ابدؤوا ختمة جماعيّة لمن تحبّون',
      rtl: isRtl(this.common.currentLanguage),
    });
    image.catch(() => {});
    this.card = { key, image };
    return image;
  }

  /** Shares the image with a caption that carries the link: the group's after a juz, the home page after a khitma. */
  shareCard(kind: 'juz' | 'complete') {
    const t = this.common.translation.shareCard ?? {};
    const names = { juz: (this.offerAfter ?? 0) + 1, title: this.group.title, khitma: khitmaName(this.group.title) };
    const caption = kind === 'juz'
      ? fill(t.juzCaption || 'أتممتُ قراءة الجزء {juz} من {khitma} 🤍\nاختاروا جزءًا وشاركونا الأجر:', names) + '\n' + this.referral.groupUrl(this.group.id)
      : fill(t.completeCaption || 'تمّت {khitma} بفضل الله 🤍\nابدؤوا ختمة جماعيّة لمن تحبّون:', names) + '\n' + this.referral.homeUrl();
    const content = kind === 'juz' ? 'card_juz' : 'card_complete';
    this.prepareCard(kind).then(
      (image) => this.sharing.shareImage(image, `khitma-${kind}.png`, caption, content, this.group.id),
      // No image (a very old browser): the caption alone, on WhatsApp.
      () => this.sharing.whatsapp(caption, content, this.group.id)
    );
  }

  /** Set when the admin answers the after-Ramadan question on this phone. */
  private afterRamadanAnswered = false;

  private get afterRamadanKey(): string {
    return `afterRamadan:${this.group.id}:${hijri(new Date())?.year}`;
  }

  /**
   * Ramadan khitmas are the year's busiest; once Ramadan ends most groups stop. From the 20th of Ramadan (from Eid
   * for daily ones), their admin is asked whether the group continues with a weekly khitma.
   */
  get afterRamadanPrompt(): boolean {
    const schedule = this.group?.schedule;
    return (
      this.isAdmin &&
      this.group.purpose === 'ramadan' &&
      schedule?.every !== 'week' &&
      !this.afterRamadanAnswered &&
      isAfterRamadanPromptTime(new Date(), schedule?.every === 'day') &&
      !localStorage.getItem(this.afterRamadanKey)
    );
  }

  continueWeeklyAfterRamadan() {
    this.answerAfterRamadan('yes');
    const schedule = newSchedule('week', KHITMA_CYCLE_TYPE.AUTO_BOOK);
    this.groupsApi.setSchedule(this.group.id, schedule, firstFridayAfterRamadan(new Date()));
    this.alert.show(this.common.translation.ramadan?.afterDone || 'ستستمرّ الختمة كل جمعة بإذن الله', 4000);
  }

  answerAfterRamadan(action: 'yes' | 'later') {
    this.afterRamadanAnswered = true;
    localStorage.setItem(this.afterRamadanKey, action);
    this.$gaService.send('after_ramadan_weekly', { action });
  }

  /** In a khitma that waits for Ramadan: when it begins. Until then nobody is late, and nobody is reminded. */
  get awaitingLine(): string | null {
    return awaitingText(this.group.startsOn, this.common.translation, this.common.currentLanguage);
  }

  /** For khitmas that repeat by themselves: when the next round starts. */
  get repeatLine(): string | null {
    return repeatText(<any>this.group, this.common.translation, this.common.currentLanguage);
  }

  /**
   * For 12 hours after a round started by itself, everyone sees when: members found their juz changed overnight and
   * didn't know why. Rounds an admin starts show nothing new.
   */
  get roundStartLine(): string | null {
    const at = this.group.roundStartedAt?.toMillis?.();
    if (this.group.roundStartedBy !== 'schedule' || typeof at !== 'number' || Date.now() - at > RECENT_START_MS) {
      return null;
    }
    const when = whenText(new Date(at), new Date(), this.common.translation, this.common.currentLanguage);
    return fill(this.common.translation.newKhitma?.startedAuto || 'بدأت هذه الختمة تلقائيًا {when}.', { when });
  }

  /** Admins can undo it: the round it replaced is kept (see the service's undoRoundStart). */
  get canUndoRound(): boolean {
    return this.isAdmin && !!this.roundStartLine && this.group.previousRound?.forCycle === this.round;
  }

  /** Puts the previous round back as it was, after the admin confirms; what changed since the start is lost. */
  undoRoundStart() {
    const t = this.common.translation.sequential ?? {};
    const lang = this.common.currentLanguage;
    const startedAt = this.group.roundStartedAt?.toMillis?.() ?? 0;
    // The round start set every juz's time; later ones were changed in the new round.
    const changed = this.group.ajza.filter((juz) => (juz.updatedAt?.toMillis?.() ?? 0) > startedAt + 1000).length;
    const text = (t.undoText || 'تعود الأسماء وعلامات الإتمام كما كانت قبل بدء هذه الختمة.') +
      (changed ? ' ' + fill(t.undoChanges || 'وسيُلغى ما سُجّل فيها بعد بدئها ({count}).', { count: ajzaCount(changed, lang) }) : '');
    this.dialog
      .open(ConfirmDialogComponent, {
        data: new ConfirmDialogModel(t.undoTitle || 'الرجوع إلى الختمة السابقة؟', text, t.undoYes || 'رجوع', this.common.translation.dialog?.cancel),
        maxWidth: '80vw',
      })
      .afterClosed()
      .subscribe((confirmed) => {
        if (!confirmed) {
          return;
        }
        const failed = () =>
          this.alert.show(t.undoFailed || 'تعذّر الرجوع إلى الختمة السابقة. تأكّد من الاتصال بالإنترنت ثمّ أعد المحاولة.', 6000);
        // It reads the group from the server, so it can't work offline: say so at once.
        if (!navigator.onLine) {
          failed();
          return;
        }
        this.groupsApi.undoRoundStart(this.group.id).then((undone) => {
          if (undone) {
            this.alert.show(t.undone || 'عادت الختمة السابقة كما كانت.', 4000);
            this.$gaService.send('round_undone', { trigger: 'schedule' });
          }
        }, failed);
      });
  }

  // «هل تكرّرون الختمة؟»: when a one-time khitma completes, its admin is asked whether it should repeat (families
  // often read one for the deceased every Friday). Ramadan khitmas have their own question, after Ramadan.
  private repeatAnswered = false;

  private get repeatKey(): string {
    return `repeatAsked:${this.group.id}`;
  }

  get repeatPrompt(): boolean {
    const group = this.group;
    if (!this.isAdmin || !group?.isDone() || group.schedule || this.repeatAnswered || localStorage.getItem(this.repeatKey)) {
      return false;
    }
    const purpose = group.purpose as Purpose | undefined;
    return purpose ? ONE_TIME_PURPOSES.includes(purpose) && purpose !== 'ramadan' : (group.cycle ?? 0) === 0;
  }

  repeatKhitma(every: 'week' | 'month') {
    const schedule = newSchedule(every, KHITMA_CYCLE_TYPE.AUTO_BOOK);
    // The khitma is complete: the next round starts at the rhythm's next time.
    const first = nextRoundAt(schedule, new Date());
    this.groupsApi.setSchedule(this.group.id, schedule, first);
    this.answerRepeat(every);
    this.alert.show(savedScheduleText(schedule, first, this.common.translation, this.common.currentLanguage), 6000);
  }

  answerRepeat(action: 'week' | 'month' | 'no') {
    this.repeatAnswered = true;
    localStorage.setItem(this.repeatKey, action);
    this.$gaService.send('repeat_prompt', { action });
  }

  /** For a memorial khitma, the supplication for the deceased that its completion is for. */
  get memorialDuaText(): string | null {
    return this.group?.purpose === 'memorial' ? memorialDua(this.group.honoreeGender) : null;
  }

  /** "انضمّ عبر دعواتك 7 أشخاص، وقرؤوا 12 جزءًا." once this member's invitations brought someone. */
  impactLine: string | null = null;

  /** Members who start a khitma of their own are how khitma.net grows; only 1.4% did so far. */
  startOwnClicked(source: string) {
    this.$gaService.send('start_own_khitma_click', { source });
  }

  /** «ابدأ ختمة مثلها»: the same kind of khitma, for the same purpose, repeating the same way; never its names. */
  likeParams(source: string): Record<string, string> {
    // The same object while the group's kind is the same, so the template binding stays stable.
    const key = JSON.stringify([this.group.type, this.group.purpose, this.group.schedule, this.group.cycle]);
    const cached = this.likeCache.get(source);
    if (cached?.key === key) {
      return cached.params;
    }
    const params = startLikeParams(this.group, source);
    this.likeCache.set(source, { key, params });
    return params;
  }
  private likeCache = new Map<string, { key: string; params: Record<string, string> }>();

  dismissNextJuz() {
    this.$gaService.send('next_juz_offer', { action: 'dismissed' });
    this.offerAfter = null;
  }

  /** Whether finishing this juz completes the khitma: every other juz is already done. */
  private isLastJuz(juzIndex: number): boolean {
    return this.group.ajza.every((juz) => juz.index === juzIndex || juz.status === JUZ_STATUS.DONE);
  }

  private _hasAjza(): boolean {
    return this.myAjzaIndexes.length > 0;
  }

  juzSelected(juz: Juz) {

    if (this.marking) {
      this.toggleChosen(juz);
      return;
    }

    const isUpdateForOtherUserCaseAdminCase = (juz.owner != this.username);
    const isUpdateMyDoneJuzAdminCase = (juz.owner == this.username && juz.status == JUZ_STATUS.DONE);

    // if (this.isAdmin && (isUpdateForOtherUserCaseAdminCase || isUpdateMyDoneJuzAdminCase)) {
    //   this.adminJuzUpdate(juz);
    // }

    if (this.isAdmin) {
      this.adminJuzUpdate(juz);
    }

    if (juz.status != JUZ_STATUS.IDLE) {
      return;
    }

    this.$gaService.event('juz_selected');

    this.myAjzaIndexes.push(juz.index);

    this.saveJuz(juz.index, this.username, JUZ_STATUS.BOOKED, this.round, '');
  }

  /**
   * What another page left to do here, in the navigation's state: finish the juz whose «أتممت» was pressed and confirmed
   * on the Quran page (`finishJuz`), or thank for one that the join page has already saved (`finishedJuz`).
   */
  private finishFromElsewhere() {
    const { finishJuz, finishedJuz, round, ...state } = history.state ?? {};
    if (typeof finishJuz !== 'number' && typeof finishedJuz !== 'number') {
      return;
    }
    // Once: reloading the page keeps its state.
    history.replaceState(state, '');
    if (typeof finishedJuz === 'number') {
      this.thankFor(finishedJuz);
      return;
    }
    const reader = readerOf(this.group.ajza[finishJuz]);
    if (this.round !== round || !reader || this.myAjzaIndexes.includes(finishJuz)) {
      // Also when it was freed while she read: it is nobody else's.
      this.finishJuz(finishJuz, round);
    } else if (reader !== this.username) {
      this.changedHands(finishJuz, false);
    }
  }

  juzDone(juzIndex) {

    // The round on the screen when the member tapped: the dialog stays open while a new round may start.
    const round = this.round;
    const t = this.common.translation.sequential;
    const dialogRef = this.dialog.open(ConfirmDialogComponent, {
      data: new ConfirmDialogModel(fill(t?.dialog2Q || 'هل أتممت قراءة الجزء {juz}؟', { juz: juzIndex + 1 }), '', t?.doneYes, t?.doneNo),
      maxWidth: "80vw"
    });

    dialogRef.afterClosed().subscribe(dialogResult => {

      if (dialogResult) {
        this.finishJuz(juzIndex, round);
      }

    });

  }

  /** Marks the member's juz as read. `round` is the round they were asked in. */
  private finishJuz(juzIndex: number, round: number) {
    if (this.round !== round) {
      // Yesterday's juz is someone else's today: finishing it here would overwrite theirs.
      this.roundMovedOn(juzIndex, round);
      return;
    }

    this.$gaService.event('juz_done');
    this.referral.credit('read', this.group.id);

    const completesKhitma = this.isLastJuz(juzIndex);
    this.saveJuz(juzIndex, this.username, JUZ_STATUS.DONE, round, this.username);
    if (completesKhitma) {
      this.$gaService.send('khitma_completed', { completed_by: 'member' });
    }

    this.myAjzaIndexes = this.myAjzaIndexes.filter(_juzIndex => _juzIndex !== juzIndex)

    this.thankFor(juzIndex);
  }

  private thankFor(juzIndex: number) {
    this.markFinished(juzIndex);
    this.onAchievement.emit();

    // The moment someone finishes is when they're most willing to read more: offer the next free juz.
    this.offerAfter = juzIndex;
    if (this.offeredJuz !== null) {
      this.$gaService.send('next_juz_offer', { action: 'shown' });
    }
  }


  private markFinished(juzIndex: number) {
    this.celebrateJuzIndex = juzIndex;
    setTimeout(() => {
      if (this.celebrateJuzIndex === juzIndex) {
        this.celebrateJuzIndex = null;
      }
    }, 6000);
    // A light tick on Android phones; iPhones ignore it.
    if (typeof navigator.vibrate === 'function') {
      navigator.vibrate(15);
    }
  }

  juzGiveup(juzIndex) {

    this.$gaService.event('juz_giveup');

    const round = this.round;
    this.saveJuz(juzIndex, this.username, JUZ_STATUS.IDLE, round, this.username);
    this.myAjzaIndexes = this.myAjzaIndexes.filter(_juzIndex => _juzIndex !== juzIndex)

    // It acts at once, as always; the way back stays a few seconds, while nobody else has taken the juz.
    const t = this.common.translation.sequential ?? {};
    const text = fill(t.givenBack || 'أصبح الجزء {juz} متاحًا لغيرك', { juz: juzIndex + 1 });
    const message = this.alert.offer(text, t.undo || 'تراجع', UNDO_MS);
    const givenBack = { juzIndex, round, message };
    this.givenBack = givenBack;
    message.onAction().subscribe(() => {
      this.$gaService.send('giveup_undone');
      this.myAjzaIndexes = [...this.myAjzaIndexes, juzIndex].sort((a, b) => a - b);
      this.saveJuz(juzIndex, this.username, JUZ_STATUS.BOOKED, round, '');
    });
    message.afterDismissed().subscribe(() => {
      if (this.givenBack === givenBack) {
        this.givenBack = null;
      }
    });
  }

  /** While a round is being started: nothing moved until the server answered, so admins pressed again and skipped one. */
  private startingRound = false;

  startNewKhitmah() {

    if (this.startingRound) {
      return;
    }

    // The round on the screen: the dialog stays open while another admin may start the next one.
    const round = this.round;
    const startedAt = this.group.roundStartedAt?.toMillis?.();
    const data: StartNewKhitmaData = {
      title: this.group.title,
      author: this.group.author,
      description: this.group.description,
      cycle: this.group.cycle,
      schedule: this.group.schedule as RoundSchedule,
      pendingRoundAt: this.group.nextRoundAt?.toDate?.() ?? null,
      currentRoundAt: typeof startedAt === 'number' ? new Date(startedAt) : null,
      currentRoundBy: this.group.roundStartedBy ?? null,
    };
    const dialogRef = this.dialog.open(StartNewKhitmaComponent, {
      data,
      maxWidth: "80vw"
    });

    dialogRef.afterClosed().subscribe(selectedCycleType => {

      if (!selectedCycleType) {
        return;
      }

      this.$gaService.event('group_new_khitmah');

      const failed = () =>
        this.alert.show(this.common.translation.sequential?.startFailed || 'تعذّر بدء الختمة التالية. تأكّد من الاتصال بالإنترنت ثمّ أعد المحاولة.', 6000);
      // It reads the group from the server (see the service), so it can't work offline: say so at once.
      if (!navigator.onLine) {
        failed();
        return;
      }
      const t = this.common.translation.sequential ?? {};
      this.startingRound = true;
      this.alert.show(t.starting || 'جارٍ بدء الختمة…', STARTING_SHOWN_MS);
      this.groupsApi.startNewSequentialKhitmaCycle(this.group.id, selectedCycleType, round)
        .then((cycle) => {
          this.alert.show(fill(t.started || 'بدأت الختمة {n}', { n: cycle + 1 }), 5000);
          // The page shows the new round when it hears of it, its number and its names together. (The number used to
          // change at once, over the old round's names: marking them then wrote them back into the new round.)
          setTimeout(() => this.round !== cycle && listenAgain(), HEARD_BY_MS);
        }, failed)
        .finally(() => (this.startingRound = false));

    });


  }

  // getMyJuzReadUrl(juzIndex) {
  //   return GET_JUZ_READ_EXTERNAL_URL(juzIndex);
  // }

  shareKhitmaCompletedDua() {

    const dua = "اللهم ارحمني بالقرآن واجعله لي إماما ونورا وهدى ورحمة. اللهم ذكرني منه ما نسيت وعلمني منه ما جهلت وارزقني تلاوته آناء الليل وأطراف النهار واجعله لي حجة يا رب العالمين. اللهم أصلح لي ديني الذي هو عصمة أمري، وأصلح لي دنياي التي فيها معاشي، وأصلح لي آخرتي التي فيها معادي، واجعل الحياة زيادة لي في كل خير واجعل الموت راحة لي من كل شر. اللهم اجعل خير عمري آخره وخير عملي خواتمه وخير أيامي يوم ألقاك فيه. اللهم إني أسألك عيشة هنية وميتة سوية ومردا غير مخز ولا فاضح. اللهم إني أسألك خير المسألة وخير الدعاء وخير النجاح وخير العلم وخير العمل وخير الثواب وخير الحياة وخير الممات وثبتني وثقل موازيني وحقق إيماني وارفع درجتي وتقبل صلاتي واغفر خطيئاتي وأسألك العلا من الجنة. اللهم إني أسألك موجبات رحمتك وعزائم مغفرتك والسلامة من كل إثم والغنيمة من كل بر والفوز بالجنة والنجاة من النار. اللهم أحسن عاقبتنا في الأمور كلها، وأجرنا من خزي الدنيا وعذاب الآخرة. اللهم اقسم لنا من خشيتك ما تحول به بيننا وبين معصيتك ومن طاعتك ما تبلغنا بها جنتك ومن اليقين ما تهون به علينا مصائب الدنيا ومتعنا بأسماعنا وأبصارنا وقوتنا ما أحييتنا واجعله الوارث منا واجعل ثأرنا على من ظلمنا وانصرنا على من عادانا ولا تجعل مصيبتنا في ديننا ولا تجعل الدنيا أكبر همنا ولا مبلغ علمنا ولا تسلط علينا من لا يرحمنا. اللهم لا تدع لنا ذنبا إلا غفرته ولا هما إلا فرجته ولا دينا إلا قضيته ولا حاجة من حوائج الدنيا والآخرة إلا قضيتها يا أرحم الراحمين. ربنا آتنا في الدنيا حسنة وفي الآخرة حسنة وقنا عذاب النار. وصلى الله على سيدنا ونبينا محمد وعلى آله وأصحابه الأخيار وسلم تسليما كثيرا.";
    const text = this.memorialDuaText ? this.memorialDuaText + '\n\n' + dua : dua;
    this.sharing.share((this.group.title + this.common.translation.sequential?.done), text, 'completion_dua', this.group.id);
  }

  /** The names list: `was` is whose juz it was when the admin began typing. */
  juzOwnerEdited({ juz: updatedJuz, was }: JuzRename) {

    const owner = KhitmaGroup.refineOwnerName(updatedJuz.owner ?? '');
    const status = owner ? updatedJuz.status : JUZ_STATUS.IDLE;

    this.saveJuz(updatedJuz.index, owner, status, this.round, was);

  }

  /**
   * A member with no juz, whose name a booked juz has written differently (an admin re-typed it, ة for ه…): she is
   * asked whether it's hers, and takes it in one tap, without leaving the group. Nobody else sees anything.
   */
  get similarNames(): string[] {
    if (this.isAdmin || this.myAjzaIndexes?.length || this.group.isDone()) {
      return [];
    }
    return this.myNameWrittenDifferently;
  }

  /** The names of booked ajza that are this reader's name written another way. */
  private get myNameWrittenDifferently(): string[] {
    const mine = nameKey(this.username);
    const names = new Set<string>();
    for (const juz of this.group.ajza) {
      const owner = (juz.owner ?? '').trim();
      if (juz.status === JUZ_STATUS.BOOKED && owner && owner !== this.username && nameKey(owner) === mine) {
        names.add(owner);
      }
    }
    return [...names];
  }

  /**
   * Every juz is taken and none is under this member's name, not even one already read: the page showed nothing at
   * all, and members wrote that their juz had gone. She is told, and can pick her name as the khitma writes it.
   * Not the admin, who may not be reading; and a one-time khitma offers latecomers a juz instead (see suggestion).
   */
  get hasNoJuzHere(): boolean {
    return (
      !this.isAdmin && !this.myAjzaIndexes?.length && this.offerAfter === null && !this.group.isDone() && !this.group.hasIdleAjza() &&
      !this.myFinishedAjza.length && !this.myNameWrittenDifferently.length && this.suggestion === null
    );
  }

  get noJuzTitle(): string {
    return fill(this.common.translation.sequential?.noJuzTitle || 'لا يوجد جزء باسم «{name}» في هذه الختمة', { name: this.username });
  }

  get namesHere(): string[] {
    return namesIn(this.group);
  }

  continueAs(name: string, source = 'dashboard') {
    this.$gaService.send('member_reclaimed', { group_id: this.group.id, group_type: this.group.type || 'SEQUENTIAL', source });
    this.localDB.joinGroup(this.group.id, name);
    window.location.reload();
  }


}
