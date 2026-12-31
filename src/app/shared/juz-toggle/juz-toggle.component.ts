import { Component, EventEmitter, Input, OnInit, Output, ViewEncapsulation, ChangeDetectionStrategy } from '@angular/core';
import { Juz, JUZ_STATUS } from 'src/app/entities/entities';

@Component({
    selector: 'app-juz-toggle',
    templateUrl: './juz-toggle.component.html',
    styleUrls: ['./juz-toggle.component.scss'],
    encapsulation: ViewEncapsulation.None,
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class JuzToggleComponent implements OnInit {

  @Input() juz: Juz;
  @Input() isMyJuz: boolean;
  /** Plays the "finished" moment once, when this circle appears as done. */
  @Input() celebrate = false;
  /** Chosen to be marked as read, with others. */
  @Input() chosen = false;

  stateName: string;

  constructor() { }

  ngOnInit(): void {

    switch (this.juz.status) {
      case JUZ_STATUS.IDLE: this.stateName = "idle"; break;
      case JUZ_STATUS.BOOKED: this.stateName = "booked"; break;
      case JUZ_STATUS.DONE: this.stateName = "done"; break;
    }


  }

  getCssClasses() {

    let classes = this.stateName;

    if (this.isMyJuz) {
      classes += " my-juz";
    }

    if (this.celebrate && this.stateName === "done") {
      classes += " celebrate";
    }

    if (this.chosen) {
      classes += " chosen";
    }

    return classes;
  }

}
