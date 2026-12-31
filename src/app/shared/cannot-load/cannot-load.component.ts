import { ChangeDetectionStrategy, Component } from '@angular/core';
import { serverAnswers } from '../../stale-page';

/** In place of what can't be shown yet: no connection, and no copy on the phone. It leaves once the data arrives. */
@Component({
  selector: 'app-cannot-load',
  templateUrl: './cannot-load.component.html',
  styleUrls: ['./cannot-load.component.scss'],
  changeDetection: ChangeDetectionStrategy.Eager,
  standalone: false,
})
export class CannotLoadComponent {
  retrying = false;

  /** Loads the page again, if the server answers: without a connection, the browser would show its own error page. */
  retry() {
    this.retrying = true;
    serverAnswers(window).then((answers) => {
      if (answers) {
        window.location.reload();
      } else {
        this.retrying = false;
      }
    });
  }
}
