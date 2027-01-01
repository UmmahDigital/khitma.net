import { Component, OnDestroy, OnInit, ChangeDetectionStrategy } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { ActivatedRoute, Params, Router } from '@angular/router';
import { combineLatest, Subscription } from 'rxjs';
import { GoogleAnalyticsService } from '../../analytics';
import { GET_JUZ_READ_EXTERNAL_URL } from 'src/app/entities/entities';
import { KhitmaGroupService } from '../../khitma-group.service';
import { LocalDatabaseService } from '../../local-database.service';
import { SharedModule } from '../../modules/shared.module';
import { CommonService } from '../../service/common.service';
import { ConfirmDialogComponent, ConfirmDialogModel } from '../../shared/confirm-dialog/confirm-dialog.component';
import { fill } from '../../share-messages';

@Component({
    selector: 'app-quran',
    templateUrl: './quran.component.html',
    styleUrls: ['./quran.component.scss'],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: true,
    imports: [SharedModule]
})
export class QuranComponent implements OnInit, OnDestroy {

  urlSafe: SafeResourceUrl;
  juzNumber = 1;
  /** Until the mushaf, another site's page, has loaded: a few seconds, blank before. */
  loading = true;

  /** The khitma this juz was opened from (`?group=`), when this phone has joined it: the bar leads back to it. */
  groupId: string | null = null;
  /** Whether the juz is still this member's to finish there. */
  isMine = false;
  private round = 0;

  private subscriptions = new Subscription();
  private groupSubscription: Subscription | null = null;

  constructor(public sanitizer: DomSanitizer, private route: ActivatedRoute, private router: Router, private dialog: MatDialog,
    private groupsApi: KhitmaGroupService, private localDB: LocalDatabaseService, private analytics: GoogleAnalyticsService,
    public common: CommonService) { }

  ngOnInit() {

    this.subscriptions.add(combineLatest([this.route.params, this.route.queryParams]).subscribe(
      ([params, query]: Params[]): void => {

        this.juzNumber = Number(params.juzIndex) || 1;

        let url = GET_JUZ_READ_EXTERNAL_URL(this.juzNumber - 1);
        this.urlSafe = this.sanitizer.bypassSecurityTrustResourceUrl(url);

        this.watchGroup(query.group);
      }));


  }

  ngOnDestroy(): void {
    document.body.classList.remove('has-bottom-bar');
    this.subscriptions.unsubscribe();
    this.groupSubscription?.unsubscribe();
  }

  private watchGroup(groupId: string | undefined) {
    this.groupSubscription?.unsubscribe();
    this.groupId = groupId && this.localDB.isGroupJoined(groupId) ? groupId : null;
    this.isMine = false;
    document.body.classList.toggle('has-bottom-bar', !!this.groupId);
    if (!this.groupId) {
      return;
    }
    const username = this.localDB.getUsername(this.groupId);
    this.groupSubscription = this.groupsApi.watchGroup(this.groupId).subscribe((group) => {
      this.isMine = !!group?.getMyAjzaIndexes(username).includes(this.juzNumber - 1);
      this.round = group?.cycle || 0;
    });
  }

  /** The frame also reports a load when it is made, before it has an address. */
  frameLoaded(frame: EventTarget) {
    if ((frame as HTMLIFrameElement).src) {
      this.loading = false;
    }
  }

  /**
   * «أتممت», asked as on the khitma's page, which then marks the juz as read: the thanks and the next free juz are
   * there (finishFromQuranPage in sequential.component.ts).
   */
  finish() {
    // The round on the screen when the member tapped: the dialog stays open while a new round may start.
    const round = this.round;
    const t = this.common.translation.sequential;
    this.dialog
      .open(ConfirmDialogComponent, {
        data: new ConfirmDialogModel(fill(t?.dialog2Q || 'هل أتممت قراءة الجزء {juz}؟', { juz: this.juzNumber }), '', t?.doneYes, t?.doneNo),
        maxWidth: '80vw',
      })
      .afterClosed()
      .subscribe((confirmed) => {
        if (!confirmed) {
          return;
        }
        this.analytics.send('quran_bar_done', { group_id: this.groupId, cycle: round });
        // In place of this page: «back» shouldn't return to a juz already finished.
        this.router.navigate(['/group', this.groupId, 'dashboard'], { replaceUrl: true, state: { finishJuz: this.juzNumber - 1, round } });
      });
  }
}
