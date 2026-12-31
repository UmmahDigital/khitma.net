import { Component, NgZone, OnInit, ChangeDetectionStrategy } from '@angular/core';
import { Router } from '@angular/router';
import { GoogleAnalyticsService } from '../../../analytics';
import {
  KhitmaGroup,
  KHITMA_GROUP_TYPE,
  KhitmaGroup_SameTask,
} from '../../../entities/entities';
import { KhitmaGroupService } from '../../../khitma-group.service';
import { LocalDatabaseService } from '../../../local-database.service';
import { namesIn } from '../../../names';
import { ReferralService } from '../../../referral.service';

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

  constructor(
    private groupsApi: KhitmaGroupService,
    private localDB: LocalDatabaseService,
    private $gaService: GoogleAnalyticsService,
    private referral: ReferralService,
    private router: Router,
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
