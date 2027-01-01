import { Component, OnInit, Input, Output, EventEmitter, ViewEncapsulation, ChangeDetectionStrategy } from '@angular/core';

import { Juz, JUZ_STATUS } from '../../entities/entities';
import { JuzRename } from '../juz/juz.component';

@Component({
    selector: 'app-juz-list',
    templateUrl: './juz-list.component.html',
    styleUrls: ['./juz-list.component.scss'],
    encapsulation: ViewEncapsulation.None,
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class JuzListComponent implements OnInit {

  @Input() ajza: Juz[];
  @Input() myAjzaIndexes?: number[];
  @Input() allowEdit?: boolean;

  @Output() onEdited?= new EventEmitter<JuzRename>();
  @Output() onJuzSelection?= new EventEmitter<Juz>();


  constructor() { }

  ngOnInit(): void {
  }

  juzClicked(juz: Juz) {
    this.onJuzSelection.emit(juz);
  }

  juzEdited(rename: JuzRename) {
    this.onEdited.emit(rename);
  }

}
