import { Component, NgZone, OnInit, ChangeDetectionStrategy } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { ActivatedRoute, Router } from '@angular/router';
import { GoogleAnalyticsService } from '../../../analytics';
import {
  Juz,
  JUZ_STATUS,
  KhitmaGroup,
  KHITMA_GROUP_TYPE,
  KhitmaGroup_SameTask,
} from '../../../entities/entities';
import { KhitmaGroupService } from '../../../khitma-group.service';
import { LocalDatabaseService } from '../../../local-database.service';
import { namesIn } from '../../../names';
import { CHECK_PARAM } from '../../../referral';
import { ReferralService } from '../../../referral.service';
import { CommonService } from '../../../service/common.service';
import { fill } from '../../../share-messages';
import { ConfirmDialogComponent, ConfirmDialogModel } from '../../../shared/confirm-dialog/confirm-dialog.component';

@Component({
    selector: 'app-group-join',
    templateUrl: './group-join.component.html',
    styleUrls: ['./group-join.component.scss'],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class GroupJoinComponent implements OnInit {
  group: KhitmaGroup;
  inviteLink: string;
  username: string;
  /** «اسمي ليس هنا»: joining as usual, instead of the readers' names. */
  notListed = false;
  /** The juz being saved as read. */
  saving: number | null = null;

  constructor(
    private groupsApi: KhitmaGroupService,
    private localDB: LocalDatabaseService,
    private $gaService: GoogleAnalyticsService,
    private referral: ReferralService,
    private router: Router,
    private route: ActivatedRoute,
    private dialog: MatDialog,
    private common: CommonService,
    private _ngZone: NgZone
  ) {}

  ngOnInit() {
    this.groupsApi
      .getCurrentGroup()
      .subscribe((value: KhitmaGroup) => (this.group = value));
  }

  /** Links opened inside these apps get their own storage, so the member's place is lost when they open it elsewhere. */
  readonly inAppBrowser = /Instagram|FBAN|FBAV|FB_IAB|FBIOS|Snapchat|musical_ly|TikTok|Line\//i.test(navigator.userAgent);

  /**
   * Names already in the group: whoever has a juz (or is a member, in task and page groups). A member whose phone
   * forgot them (a new phone, iOS clearing site data, another browser) picks their name instead of retyping it,
   * which had to match exactly or their juz stayed booked forever.
   */
  get existingNames(): string[] {
    return namesIn(this.group);
  }

  /** No connection, and no copy of the khitma on this phone. */
  get cannotLoad(): boolean {
    return this.groupsApi.unreachable();
  }

  /** Opened from the reminder's link (?check=1), until she says her name isn't there. */
  get checking(): boolean {
    return !this.notListed && this.route.snapshot.queryParamMap.has(CHECK_PARAM);
  }

  /** The ajza still being read, with their readers' names, for the reminder's link. */
  get stillReading(): Juz[] {
    const group: any = this.group;
    if (!this.checking || !Array.isArray(group?.ajza)) {
      return [];
    }
    // The one being saved keeps its place until its khitma opens.
    return group.ajza.filter((juz: Juz) => (juz.status === JUZ_STATUS.BOOKED || juz.index === this.saving) && juz.owner?.trim());
  }

  /**
   * «أتممت» from the reminder, on a phone that hasn't joined: she confirms, and the phone knows her from then on. The
   * khitma opens only once the server has it: people close the page as soon as it says it's done.
   */
  checkOff(juz: Juz) {
    const { index, owner } = juz;
    // The round on the screen when she tapped: the dialog stays open while a new round may start.
    const round = this.group.cycle || 0;
    const t = this.common.translation.sequential;
    this.dialog
      .open(ConfirmDialogComponent, {
        data: new ConfirmDialogModel(owner.trim(), fill(t?.dialog2Q || 'هل أتممت قراءة الجزء {juz}؟', { juz: index + 1 }), t?.doneYes, t?.doneNo),
        maxWidth: '80vw',
      })
      .afterClosed()
      .subscribe((confirmed) => {
        if (!confirmed) {
          return;
        }
        const ajza: Juz[] = (this.group as any).ajza;
        const completesKhitma = ajza.every((other) => other.index === index || other.status === JUZ_STATUS.DONE);
        const open = (state: object) => this.router.navigate(['/group', this.group.id, 'dashboard'], { replaceUrl: true, state });

        this.saving = index;
        this.localDB.joinGroup(this.group.id, owner);
        this.groupsApi.updateAjza(this.group.id, [{ index, owner, status: JUZ_STATUS.DONE, was: owner }], round).then(
          () => {
            const event = { group_id: this.group.id, group_type: 'SEQUENTIAL', cycle: round };
            this.$gaService.send('juz_done', event);
            this.$gaService.send('check_link_done', event);
            if (completesKhitma) {
              this.$gaService.send('khitma_completed', { ...event, completed_by: 'member' });
            }
            open({ finishedJuz: index });
          },
          // Refused: a new round has begun, or the juz is someone else's by now. The khitma's page says so.
          () => open({ finishJuz: index, round })
        );
      });
  }

  /** Back in as an existing member: nothing is written, so their juz and done status stay as they are. */
  continueAs(name: string) {
    this.$gaService.send('member_reclaimed', { group_id: this.group.id, group_type: this.group.type || 'SEQUENTIAL' });
    this.localDB.joinGroup(this.group.id, name);
    window.location.reload();
  }

  join() {
    // The keyboard can send the form before the button is ready.
    if (!this.group || !this.username?.trim()) {
      return;
    }
    this.$gaService.send('group_joined', { group_id: this.group.id, group_type: this.group.type || 'SEQUENTIAL' });

    let username = KhitmaGroup.refineOwnerName(this.username);

    this.localDB.joinGroup(this.group.id, username);
    // Joining through a shared link counts for whoever shared it, once the khitma's page has opened.
    this.referral.noteJoin(this.group.id);
    if (
      this.group.type === KHITMA_GROUP_TYPE.SAME_TASK ||
      this.group.type === KHITMA_GROUP_TYPE.PAGES_DISTRIBUTION
    ) {
      this.groupsApi.addGroupMember(this.group.id, username).then(() => window.location.reload());
    } else {
      window.location.reload();
    }

    // this.router.navigate(['/group', this.group.id, 'dashboard']);

    // this._ngZone.run(() => { this.router.navigate(['/group', this.group.id, 'dashboard']) });
  }
}
