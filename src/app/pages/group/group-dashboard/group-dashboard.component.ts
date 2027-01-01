import { Component, OnDestroy, OnInit, ViewChild, ViewEncapsulation, ChangeDetectionStrategy } from '@angular/core';
import { ProgressCounts, progressCounts } from '../../../shared/ajza-progress/ajza-progress.component';
import { KhitmaGroup, JUZ_STATUS, KHITMA_GROUP_TYPE, KhitmaGroup_Sequential, KhitmaGroup_SameTask, KhitmaGroup_Pages } from '../../../entities/entities';
import { LocalDatabaseService } from '../../../local-database.service';
import { KhitmaGroupService } from '../../../khitma-group.service';

import { MatDialog } from '@angular/material/dialog';
import { ConfirmDialogModel, ConfirmDialogComponent } from '../../../shared/confirm-dialog/confirm-dialog.component';


import { Overlay, OverlayContainer, ScrollStrategy } from '@angular/cdk/overlay';
import { GoogleAnalyticsService } from '../../../analytics';
import { Title } from '@angular/platform-browser';
import { AlertService } from '../../../alert.service';
import { SharingService } from '../../../sharing.service';
import { ReferralService } from '../../../referral.service';
import { ajzaCount, fill, inviteMessage } from '../../../share-messages';
import { staleBookings } from '../../../booking-age';
import { awaitedDay, firstRoundAt, isRoundDue, RoundSchedule, savedScheduleText } from '../../../schedule';
import { startLikeParams } from '../../../start-like';
import { arabicComma } from '../../../languages';
import { ScheduleComponent, ScheduleDialogData } from '../../../dialog/schedule/schedule.component';
import { EditKhitmaDetailsComponent } from '../../../dialog/edit-khitma-details/edit-khitma-details.component';
import { StartNewKhitmaComponent } from '../../../dialog/start-new-khitma/start-new-khitma.component';
import { NativeShareService } from '../../../native-share.service';
import { Router } from '@angular/router';
import { NewTaskComponent } from '../../../dialog/new-task/new-task.component';
import { StatusMessageGenerators } from './status-messages';
import { Subject, Subscription } from 'rxjs';
import { Group_SameTask_Component } from './group-types/sametask/sametask.component';
import { Group_Pages_Component } from './group-types/pages/pages.component';
import { Group_Sequential_Component } from './group-types/sequential/sequential.component';
import { CelebrationService } from '../../../celebration.service';
import { CommonService } from '../../../service/common.service';


@Component({
    selector: 'app-group-dashboard',
    templateUrl: './group-dashboard.component.html',
    styleUrls: ['./group-dashboard.component.scss'],
    encapsulation: ViewEncapsulation.None,
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class GroupDashboardComponent implements OnInit, OnDestroy {

  @ViewChild(Group_SameTask_Component) sameTaskGroupChildComponent: Group_SameTask_Component;
  @ViewChild(Group_Pages_Component) pagesGroupChildComponent: Group_Pages_Component;
  @ViewChild(Group_Sequential_Component) sequentialGroupChildComponent: Group_Sequential_Component;


  readonly KHITMA_GROUP_TYPE = KHITMA_GROUP_TYPE;

  group;// : KhitmaGroup_Sequential | KhitmaGroup_SameTask;
  progress: ProgressCounts | null = null;


  username: string;
  isAdmin: boolean = false;
  isGroupInfoExpanded: false;
  isInitiated = false;

  userWatch$: Subject<string> = new Subject();

  inviteMsg = "";
  statusMsg = "";

  private groupSubscription: Subscription;

  constructor(private groupsApi: KhitmaGroupService,
    private localDB: LocalDatabaseService,
    private dialog: MatDialog,
    private $gaService: GoogleAnalyticsService,
    private titleService: Title,
    private alert: AlertService,
    private sharing: SharingService,
    private referral: ReferralService,
    private router: Router,
    private celebrationService: CelebrationService, public common: CommonService) {
  }

  ngOnInit(): void {

    this.groupSubscription = this.groupsApi.getCurrentGroup().subscribe((group: KhitmaGroup) => {

      this.titleService.setTitle(group.title);

      if (!group) {
        return;
      }

      switch (group.type) {
        case KHITMA_GROUP_TYPE.SAME_TASK: {
          this.group = new KhitmaGroup_SameTask(group);
          break;
        }
        case KHITMA_GROUP_TYPE.SEQUENTIAL: {
          this.group = new KhitmaGroup_Sequential(group);
          break;
        }
        case KHITMA_GROUP_TYPE.PAGES_DISTRIBUTION: {
          this.group = new KhitmaGroup_Pages(group);
          break;
        }
        default: {
          this.group = new KhitmaGroup_Sequential(group);
        }
      }

      this.group.type = this.group.type || KHITMA_GROUP_TYPE.SEQUENTIAL; // compitability
      this.progress = progressCounts(this.group);

      if (!this.isInitiated) {
        this.username = this.localDB.getUsername(this.group.id);
        this.isAdmin = this.group.isAdmin(this.username);
        this.isInitiated = true;
        // Its menu button is in the toolbar, beside the others (group-dashboard.component.scss).
        document.body.classList.toggle('has-group-menu', !this.isAdmin);
        this.referral.creditJoin(this.group.id);
      }

      this.$gaService.setGroupContext({
        group_id: this.group.id,
        group_type: this.group.type,
        role: this.isAdmin ? 'admin' : 'member',
        cycle: this.group.cycle || 0,
        ...(this.group.purpose ? { group_purpose: this.group.purpose } : {}),
      });

      this.inviteMsg = inviteMessage(this.common.translation, this.group.title, this.referral.groupUrl(this.group.id));

      this.startDueRound();
    });

  }

  /** The round this page already tried to start, so it tries once per round. */
  private dueRoundTried: number | null = null;

  /** A repeating khitma whose next round is due: whoever opens it first starts it (once; see startScheduledRound). */
  private startDueRound() {
    const group = this.group;
    const cycle = group.cycle || 0;
    if (group.type !== KHITMA_GROUP_TYPE.SEQUENTIAL || this.dueRoundTried === cycle || !isRoundDue(<any>group, Date.now())) {
      return;
    }
    this.dueRoundTried = cycle;
    this.groupsApi
      .startScheduledRound(group.id)
      .then((started) => {
        if (started) {
          this.$gaService.send('round_started', { trigger: 'schedule', every: group.schedule.every });
        }
      })
      .catch(() => {});
  }

  openSchedule() {
    const data: ScheduleDialogData = {
      current: (this.group.schedule as RoundSchedule) ?? null,
      roundStartedAt: this.currentRoundStart(),
      complete: !!this.group.isDone?.(),
      awaited: awaitedDay(this.group.startsOn),
    };
    this.dialog
      .open<ScheduleComponent, ScheduleDialogData, RoundSchedule | null>(ScheduleComponent, {
        data,
        maxWidth: '90vw',
        width: '380px',
      })
      .afterClosed()
      .subscribe((schedule) => {
        if (schedule === undefined) {
          return;
        }
        const first = schedule ? this.firstRound(schedule) : null;
        this.groupsApi.setSchedule(this.group.id, schedule, first);
        this.$gaService.send('schedule_set', { every: schedule?.every ?? 'off' });
        this.alert.show(savedScheduleText(schedule, first, this.common.translation, this.common.currentLanguage), 6000);
      });
  }

  /** When the round under way started (a new khitma's first round: when it was created), if that's known. */
  private currentRoundStart(): Date | null {
    const group = this.group;
    const started = group.roundStartedAt?.toMillis?.() ?? (group.cycle ? undefined : group.createdAt?.toMillis?.());
    return typeof started === 'number' ? new Date(started) : null;
  }

  /** When a khitma that starts repeating first moves on by itself: not before its current round is half through. */
  private firstRound(schedule: RoundSchedule): Date | null {
    return firstRoundAt(schedule, new Date(), {
      startedAt: this.currentRoundStart(),
      complete: this.group.isDone?.(),
      awaited: awaitedDay(this.group.startsOn),
    });
  }

  /** Booked a week or more ago and still not done: the admin can free them for others. */
  get staleCount(): number {
    return this.group?.ajza ? staleBookings(this.group.ajza, Date.now(), this.group.startsOn).length : 0;
  }

  get releaseStaleLabel(): string {
    const template = this.common.translation.gDashboard?.releaseStale || 'إتاحة الأجزاء المتأخّرة ({count})';
    return fill(template, { count: this.staleCount });
  }

  ngOnDestroy(): void {
    document.body.classList.remove('has-group-menu');
    this.groupSubscription?.unsubscribe();
    this.$gaService.setGroupContext(null);
  }

  getKhitmaStatusMsg() {
    return StatusMessageGenerators[this.group.type](this.group, this.referral.groupUrl(this.group.id), this.common.translation, this.common.currentLanguage);
  }


  shareStatusMsg() {
    this.sharing.share((this.common.translation.gDashboard?.status + this.group.title), this.getKhitmaStatusMsg(), 'status', this.group.id);
  }

  shareInviteMsg() {
    this.sharing.share((this.common.translation.gDashboard?.invite + this.group.title), this.inviteMsg, 'invite', this.group.id);
  }

  /** No connection, and no copy of the khitma on this phone. */
  get cannotLoad(): boolean {
    return this.groupsApi.unreachable();
  }

  /** «السلام عليكم يا سارة،»: Arabic and Urdu end the greeting with their comma. */
  get greetingComma(): string {
    return arabicComma(this.common.currentLanguage) ? '،' : '';
  }

  /** «ابدأ ختمة مثلها» in the members' menu: a khitma like this one, without its names (start-like.ts). */
  get likeParams(): Record<string, string> {
    // The same object while the group's kind is the same, so the template binding stays stable.
    const key = JSON.stringify([this.group?.type, this.group?.purpose, this.group?.schedule, this.group?.cycle]);
    if (this.likeCache?.key !== key) {
      this.likeCache = { key, params: startLikeParams(this.group ?? {}, 'group_menu') };
    }
    return this.likeCache.params;
  }
  private likeCache: { key: string; params: Record<string, string> } | null = null;

  startLikeClicked() {
    this.$gaService.send('start_own_khitma_click', { source: 'group_menu' });
  }

  /** The khitma on a TV or laptop where people gather (group-screen.component.ts). */
  openBigScreen() {
    this.router.navigate(['/group', this.group.id, 'screen']);
  }


  showEditGroupDialog() {

    const dialogRef = this.dialog.open(EditKhitmaDetailsComponent, {
      data: {
        title: this.group.title,
        author: this.group.author,
        descreption: this.group.description,
        targetDate: this.group.targetDate,
        admins: this.group.admins,
      },
      maxWidth: "80vw"
    });

    dialogRef.afterClosed().subscribe(dialogResult => {

      if (dialogResult) {

        this.groupsApi.updateGroupInfo(this.group.id,
          dialogResult.title,
          dialogResult.description,
          dialogResult.targetDate,
          dialogResult.admins,
          (dialogResult.targetDate || '') !== (this.group.targetDate || '')
        );

      }

    });

  }

  leaveGroup() {

    // Only a sequential group's booked ajza change hands when a member leaves (see the children's 'leave-group').
    const hasBookings = !!this.sequentialGroupChildComponent?.myAjzaIndexes?.length;
    const t = this.common.translation.gDashboard;
    const dialogRef = this.dialog.open(ConfirmDialogComponent, {
      data: new ConfirmDialogModel(t?.confirm, hasBookings ? t?.advice : '', t?.leave, t?.stay),
      maxWidth: "80vw"
    });

    dialogRef.afterClosed().subscribe(dialogResult => {

      if (dialogResult) {

        this.$gaService.event('group_leave');


        this.userWatch$.next('leave-group'); // update the children



        this.localDB.archiveGroup(this.group);

        if (this.group.type === KHITMA_GROUP_TYPE.SAME_TASK) {
          this.groupsApi.removeGroupMember(this.group.id, this.username).then(() => {
            this.router.navigate(['/']);

          });

        }
        else {
          this.router.navigate(['/']);

        }

      }

    });

  }


  celebrate() {
    this.celebrationService.celebrate();
  }




}
