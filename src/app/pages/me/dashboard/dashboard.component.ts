import { Component, OnDestroy, OnInit, ViewEncapsulation, ChangeDetectionStrategy } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { Router } from '@angular/router';
import { Subscription } from 'rxjs';
import { GoogleAnalyticsService } from '../../../analytics';
import { KhitmaGroup, KhitmaGroup_Sequential, KHITMA_GROUP_TYPE } from '../../../entities/entities';
import { LocalDatabaseService } from '../../../local-database.service';
import { ConfirmDialogComponent, ConfirmDialogModel } from '../../../shared/confirm-dialog/confirm-dialog.component';
import { KhitmaGroupService } from '../../../khitma-group.service';
import { CommonService } from '../../../service/common.service';
import { fill } from '../../../share-messages';
import { SharedModule } from '../../../modules/shared.module';

@Component({
    selector: 'app-dashboard',
    templateUrl: './dashboard.component.html',
    styleUrls: ['./dashboard.component.scss'],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: true,
    imports: [SharedModule]
})
export class DashboardComponent implements OnInit, OnDestroy {

  groups: KhitmaGroup[];
  /** Some of their khitmas can't be reached yet: no connection, and no copy on the phone. */
  cannotLoad = false;
  private loading = Subscription.EMPTY;
  isShowArchive: boolean;

  constructor(private router: Router, private groupsApi: KhitmaGroupService, private localDB: LocalDatabaseService,
    private dialog: MatDialog,
    private $gaService: GoogleAnalyticsService, public common: CommonService) { }

  ngOnInit(): void {

    let ids = this.localDB.getMyGroups();

    if (ids.length > 0) {
      this.loading = this.groupsApi.getGroups(ids).subscribe((groups) => {

        this.cannotLoad = groups.length < ids.length;
        this.groups = groups;

        this.groups.forEach(group => {

          if (!group.type || group.type == KHITMA_GROUP_TYPE.SEQUENTIAL) {

            let seqKhitma = <KhitmaGroup_Sequential>group;

            const _isV2Api = !Array.isArray(seqKhitma.ajza);

            if (_isV2Api) {
              seqKhitma.ajza = KhitmaGroup_Sequential.convertAjzaToArray(seqKhitma.ajza);
            }

          }

        });

      });
    }

    this.isShowArchive = this.localDB.hasArchive();

  }


  ngOnDestroy(): void {
    this.loading.unsubscribe();
  }

  archiveGroup(group: KhitmaGroup) {

    this.$gaService.event('group_leave');

    const dialogData = new ConfirmDialogModel(this.common.translation.home?.archiveConfirm
      , fill(this.common.translation.home?.archiveGroup || 'ستنتقل مجموعة «{title}» إلى أرشيف الختمات.', { title: group.title })
      , this.common.translation.home?.archiveYes, this.common.translation.dialog?.cancel
    );

    const dialogRef = this.dialog.open(ConfirmDialogComponent, {
      data: dialogData,
      maxWidth: "80vw"
    });

    dialogRef.afterClosed().subscribe(confirmed => {

      if (confirmed) {
        this.localDB.archiveGroup(group);
        this.groups = this.groups.filter(item => item.id !== group.id);
        this.isShowArchive = true;
      }

    });

  }

}
