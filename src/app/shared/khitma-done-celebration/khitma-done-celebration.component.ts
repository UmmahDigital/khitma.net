import { Component, Input, OnInit, ChangeDetectionStrategy } from '@angular/core';

@Component({
    selector: 'app-khitma-done-celebration',
    templateUrl: './khitma-done-celebration.component.html',
    styleUrls: ['./khitma-done-celebration.component.scss'],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class KhitmaDoneCelebrationComponent implements OnInit {

  /** For a khitma read for someone who died: a quiet heading above the supplication, not a gift to open. */
  @Input() calm = false;

  isOpen = false;

  constructor() { }

  ngOnInit(): void {
  }

}
