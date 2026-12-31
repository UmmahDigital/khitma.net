import { Component, OnInit, ViewEncapsulation, ChangeDetectionStrategy, signal } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { MatIconRegistry } from '@angular/material/icon';
import { Router, Event, NavigationStart, NavigationEnd, NavigationError } from '@angular/router';
import { GoogleAnalyticsService } from './analytics';
import { CelebrationService } from './celebration.service';
import { LocalDatabaseService } from './local-database.service';
import { NotificationsService } from './notifications.service';
import { PwaService } from './pwa.service';
import { CommonService } from './service/common.service';
import { SeoService } from './seo.service';
import { PopMenuComponent } from './shared/pop-menu/pop-menu.component';
import { isMissingFileError, reloadForMissingFile } from './stale-page';
import { recoverFromStoppedDatabase } from './stopped-database';
import { currentTheme, onPhoneThemeChange, setTheme } from './theme';


@Component({
    selector: 'app-root',
    templateUrl: './app.component.html',
    styleUrls: ['./app.component.scss'],
    encapsulation: ViewEncapsulation.None,
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class AppComponent {

  isPwaInstalled = false;
  menuDialogRef;

  isDarkStyle = false;
  /** The big screen (/group/:id/screen) takes the whole width, without the toolbar. */
  isWide = false;

  unreadNotification = null;

  showCelebration = false;
  showLang = false;

  // Without a connection, changes are kept on the phone and sent later (firestore.ts); the bar says so.
  isOffline = !navigator.onLine;

  /** The look now (theme.ts): the phone's, or the one picked with the toolbar button. */
  darkTheme = signal(currentTheme() === 'dark');

  constructor(public pwa: PwaService, private dialog: MatDialog, private router: Router,
    private notificationsService: NotificationsService,
    private celebrationService: CelebrationService, public common: CommonService,
    iconRegistry: MatIconRegistry, private seo: SeoService, private analytics: GoogleAnalyticsService,
    private localDB: LocalDatabaseService) {

    // Outlined icons from a small self-hosted font (styles.scss), in the lighter line style.
    iconRegistry.setDefaultFontSetClass('material-symbols-outlined', 'mat-ligature-font');

    if (window.matchMedia('(display-mode: standalone)').matches) {
      this.isPwaInstalled = true;
    }

    this.router.events.subscribe((event: Event) => {

      if (event instanceof NavigationStart) { // NavigationEnd
        if (this.menuDialogRef) {
          this.menuDialogRef.close();
        }
      }
      else if (event instanceof NavigationEnd) {
        this.isDarkStyle = event.url === "/ramadan";
        this.isWide = /^\/group\/[^/?#]+\/screen([?#]|$)/.test(event.urlAfterRedirects);
        this.seo.update(event.urlAfterRedirects);

        // window.scroll(0, 0);

        document.querySelector('#app-content').scrollTo(0, 0);
      }
      else if (event instanceof NavigationError && isMissingFileError(event.error)) {
        // A page opened before a release, going to a page of the app it hasn't loaded yet (stale-page.ts).
        reloadForMissingFile(window, event.url);
      }
      else if (event instanceof NavigationError) {
        recoverFromStoppedDatabase(event.error, () => false, event.url);
      }
    });

    this.notificationsService.getUnreadNotification().subscribe(notification => {
      this.unreadNotification = notification
    });


    this.celebrationService.newCelebration().subscribe(() => {
      this.celebrate();
    });

    window.addEventListener('online', () => (this.isOffline = false));
    window.addEventListener('offline', () => (this.isOffline = true));

    onPhoneThemeChange(() => this.darkTheme.set(currentTheme() === 'dark'));

  }

  celebrate() {
    this.showCelebration = true;

    setTimeout(() => {
      this.showCelebration = false;
    }, 5000);
  }

  installPwa(): void {
    if (this.pwa.promptEvent) {
      this.pwa.promptEvent.prompt();
    }
  }

  /** Whether this phone has joined a khitma (one it archived since included). */
  get hasGroups(): boolean {
    return this.localDB.getMyGroups().length > 0 || this.localDB.hasArchive();
  }

  openMenu() {
    this.menuDialogRef = this.dialog.open(PopMenuComponent, {
      maxWidth: "80vw"
    });

  }

  showNotification() {
    this.notificationsService.showNotification(this.unreadNotification);
  }

  changeLanguage(value) {
    this.common.currentLanguage = value;
  }

  toggleTheme(): void {
    const theme = this.darkTheme() ? 'light' : 'dark';
    setTheme(theme);
    this.darkTheme.set(theme === 'dark');
    this.analytics.send('theme_changed', { theme });
  }

}
