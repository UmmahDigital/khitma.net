import { Injectable } from "@angular/core";
import { ActivatedRoute, ActivatedRouteSnapshot, Router, RouterStateSnapshot, UrlTree } from "@angular/router";
import { Observable } from "rxjs";
import { AlertService } from "./alert.service";
import { isUnreachable, KhitmaGroupService } from "./khitma-group.service";
import { LocalDatabaseService } from "./local-database.service";
import { CHECK_PARAM } from "./referral";
import { CommonService } from "./service/common.service";

@Injectable()
export class GroupJoinedGuard  {
    constructor(
        private localDB: LocalDatabaseService, private router: Router, private groupsApi: KhitmaGroupService, private alert: AlertService, private common: CommonService) { }

    canActivate(route: ActivatedRouteSnapshot, state: RouterStateSnapshot):
        Observable<boolean | UrlTree> | Promise<boolean | UrlTree> | boolean | UrlTree {

        const groupId = route.params.groupId;
        const target = this.localDB.isGroupJoined(groupId) ? 'dashboard' : 'join';

        // Compare the route segment itself: a group ID can contain "join" or "dashboard".
        const currentChild = state.url.split(/[?#]/)[0].split('/').filter(Boolean)[2];
        if (currentChild !== target) {
            // The redirected navigation runs this guard again and loads the group once there. From the reminder's
            // link, the join page lists who is still reading; a phone that has joined goes to its own juz.
            const check = target === 'join' && route.queryParamMap.has(CHECK_PARAM);
            return this.router.createUrlTree(['group', groupId, target], check ? { queryParams: { [CHECK_PARAM]: 1 } } : {});
        }

        this.groupsApi.setCurrentGroup(groupId).subscribe({
            next: (group) => {
                if (!this.groupsApi.isValidGroup(group)) {
                    this.alert.show(this.common.translation.khitma?.notFound);
                    this.router.navigate(['/']);
                }
            },
            error: (error) => {
                // Without a connection the page says so, and opens the khitma once there is one (`unreachable`).
                if (!isUnreachable(error)) {
                    throw error;
                }
            },
        });

        return true;


    }
}