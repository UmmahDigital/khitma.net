import { Component, OnDestroy, OnInit, ViewEncapsulation, ChangeDetectionStrategy } from '@angular/core';
import { ActivatedRoute, Params } from '@angular/router';
import { Subscription } from 'rxjs';
import { AlertService } from '../../../alert.service';
import { Juz, JUZ_STATUS, KhitmaGroup, KHITMA_GROUP_TYPE } from '../../../entities/entities';
import { GoogleAnalyticsService } from '../../../analytics';
import { LocalDatabaseService } from '../../../local-database.service';
import { SharingService } from '../../../sharing.service';
import { ReferralService } from '../../../referral.service';
import { fill, inviteMessage } from '../../../share-messages';
import { ChangeRefused, KhitmaGroupService } from '../../../khitma-group.service';
import { CommonService } from '../../../service/common.service';
import { SharedModule } from '../../../modules/shared.module';
import { QrCodeComponent } from '../../../shared/qr-code/qr-code.component';

@Component({
    selector: 'app-group-invite',
    templateUrl: './group-invite.component.html',
    styleUrls: ['./group-invite.component.scss'],
    encapsulation: ViewEncapsulation.None,
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: true,
    imports: [SharedModule, QrCodeComponent]
})
export class GroupInviteComponent implements OnInit, OnDestroy {
  group: KhitmaGroup;
  inviteLink: string;
  inviteMsg: string;

  /** The khitma's ajza as they change, while the organiser can still take one here. */
  ajza: Juz[] = [];
  /** «جزء آخر»: the grid is open. */
  choosingJuz = false;
  /** The juz the organiser took here. */
  takenJuz: number | null = null;
  /** No connection, and no copy of the khitma on this phone. */
  cannotLoad = false;
  private username: string | null = null;
  private watching = new Subscription();

  /** The big screen shows ajza; same-task and page groups don't have them. */
  get sharesAjza(): boolean {
    return !this.group?.type || this.group.type === KHITMA_GROUP_TYPE.SEQUENTIAL;
  }

  constructor(
    private route: ActivatedRoute,
    private groupsApi: KhitmaGroupService,
    private alert: AlertService,
    private sharing: SharingService,
    private referral: ReferralService,
    private localDB: LocalDatabaseService,
    private analytics: GoogleAnalyticsService,
    public common: CommonService
  ) {}

  ngOnInit() {
    this.route.params.subscribe((params: Params): void => {
      const groupId = params.groupId;

      this.watching.add(this.groupsApi
        .getGroups([groupId])
        .subscribe(([group]) => {
          this.cannotLoad = !group;
          if (!group) {
            return;
          }
          this.group = group;

          this.inviteLink = this.referral.groupUrl(this.group.id);

          this.inviteMsg = inviteMessage(this.common.translation, this.group.title, this.inviteLink);

          this.offerJuz(groupId);
        }));
    });
  }

  ngOnDestroy(): void {
    this.watching.unsubscribe();
  }

  /** «ابدأ بنفسك»: whoever is in a juz khitma, and has none yet, can take theirs before inviting others. */
  private offerJuz(groupId: string) {
    if (!this.sharesAjza || !this.localDB.isGroupJoined(groupId)) {
      return;
    }
    this.username = this.localDB.getUsername(groupId);
    this.watching.add(this.groupsApi.getCurrentGroup().subscribe((group: any) => (this.ajza = group.id === groupId ? group.ajza : [])));
    // The page already has the khitma: this only follows its changes.
    this.groupsApi.setCurrentGroup(groupId).subscribe({ error: () => {} });
  }

  /** The first free juz; null when they have one already, or none is free. */
  get firstFreeJuz(): number | null {
    if (this.ajza.some((juz) => juz.status !== JUZ_STATUS.IDLE && (juz.owner ?? '').trim() === this.username)) {
      return null;
    }
    return this.ajza.find((juz) => juz.status === JUZ_STATUS.IDLE)?.index ?? null;
  }

  get takeText(): string {
    return fill(this.common.translation.gInvite?.takeJuz || 'أقرأ الجزء {juz}', { juz: this.firstFreeJuz + 1 });
  }

  get takenText(): string {
    return fill(this.common.translation.juz?.a11yMine || 'الجزء {n}، محجوز لك', { n: this.takenJuz + 1 });
  }

  takeJuz(index: number) {
    if (this.ajza[index]?.status !== JUZ_STATUS.IDLE) {
      return;
    }
    this.takenJuz = index;
    this.analytics.send('juz_selected', { source: 'invite', group_id: this.group.id });
    const change = { index, owner: this.username, status: JUZ_STATUS.BOOKED, was: '' };
    this.groupsApi.updateAjza(this.group.id, [change], this.group.cycle || 0).catch((error) => {
      if (!(error instanceof ChangeRefused)) {
        throw error;
      }
      // Someone who already had the link was quicker: the next free juz is offered.
      this.takenJuz = null;
      const taken = this.common.translation.sequential?.juzTaken || 'سبقك قارئ آخر إلى الجزء {juz}. اختر جزءًا آخر.';
      this.alert.show(fill(taken, { juz: index + 1 }), 8000);
    });
  }

  sendOnWhatsApp() {
    this.sharing.whatsapp(this.inviteMsg, 'invite', this.group.id);
  }

  share() {
    this.sharing.share(this.common.translation.gInvite?.share, this.inviteMsg, 'invite', this.group.id);
  }

  copy() {
    this.sharing.copy(this.inviteMsg, 'invite', this.group.id);
  }
}
