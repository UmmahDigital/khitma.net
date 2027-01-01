import { Component, EventEmitter, Input, OnChanges, OnInit, Output, SimpleChanges, ViewEncapsulation, ChangeDetectionStrategy } from '@angular/core';
import { Juz, JUZ_STATUS, readerOf } from '../../entities/entities';
import { CommonService } from '../../service/common.service';
import { AGE_SHOWN_FROM_DAYS, bookedForDays, bookingAgeText } from '../../booking-age';
import { fill } from '../../share-messages';

/** A juz with the name an admin gave it, and whose it was when they began typing ('' for a free one). */
export interface JuzRename {
  juz: Juz;
  was: string;
}

@Component({
    selector: 'app-juz',
    templateUrl: './juz.component.html',
    styleUrls: ['./juz.component.scss'],
    encapsulation: ViewEncapsulation.None,
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class JuzComponent implements OnInit, OnChanges {

  @Input() juz: Juz;
  @Input() isMyJuz: boolean;
  @Input() isEditMode?: boolean;

  @Output() onJuzSelection?= new EventEmitter<Juz>();
  @Output() onEdited?= new EventEmitter<JuzRename>();

  stateName: string;
  msg: string;
  cssClasses: string;

  updatedOwner: string;
  private typedOver = '';
  /** For admins: how long this juz has been booked ("محجوز منذ 9 أيام"), once it's been a while. */
  ageText: string = null;

  constructor(public common: CommonService) {
  }

  ngOnInit(): void {
    this.refresh();
  }

  /**
   * The juz changes whenever anyone in the khitma changes theirs. A name the admin is typing here stays: the row used
   * to be redrawn, and what she had typed was lost.
   */
  ngOnChanges(changes: SimpleChanges): void {
    if (changes['juz']?.firstChange) {
      return;
    }
    this.refresh(this.isTypedOver(changes['juz']?.previousValue ?? this.juz));
  }

  /** Whether the field holds another name than the juz has: one the admin is typing, or hasn't saved. */
  isTypedOver(juz = this.juz): boolean {
    return (this.updatedOwner || '') !== (juz.owner || '');
  }

  private refresh(keepTyping = false): void {

    if (!keepTyping || !this.isTypedOver()) {
      this.updatedOwner = this.juz.owner;
      this.typedOver = readerOf(this.juz);
    }

    switch (this.juz.status) {
      case JUZ_STATUS.IDLE: this.stateName = "idle"; break;
      case JUZ_STATUS.BOOKED: this.stateName = "booked"; break;
      case JUZ_STATUS.DONE: this.stateName = "done"; break;
    }

    let _cssClasses = this.stateName;

    if (this.isEditMode) {
      _cssClasses += " edit-mode";
    }

    this.msg = this.common.translation.juz?.notRead;

    if (this.isMyJuz) {
      _cssClasses += " my-juz";
    }

    if (this.juz.status == JUZ_STATUS.IDLE) {
      _cssClasses += " selectable";
      this.msg = this.common.translation.juz?.select;
    }

    this.cssClasses = _cssClasses;

    const days = this.juz.status == JUZ_STATUS.BOOKED ? bookedForDays(this.juz) : null;
    this.ageText = this.isEditMode && days >= AGE_SHOWN_FROM_DAYS ? bookingAgeText(days, this.common.translation, this.common.currentLanguage) : null;
  }

  juzClicked() {
    this.onJuzSelection.emit(this.juz);
  }

  /** The names have no labels: whose name a field holds, for screen readers. */
  get nameLabel(): string {
    return fill(this.common.translation.juz?.nameField || 'اسم قارئ الجزء {n}', { n: this.juz.index + 1 });
  }

  /** The keyboard's «done» saves too, and closes the keyboard. */
  saveOnEnter(event: Event) {
    if (this.isTypedOver()) {
      this.updateOwner(this.updatedOwner);
    }
    (event.target as HTMLInputElement).blur();
  }

  /** Sends the juz with its new name; the juz shown stays as it is until the khitma has the change. */
  updateOwner(newOwner: string) {

    // Keyboards add a space after a word they suggest. It isn't saved, and left here it looked like a name still to save.
    newOwner = this.updatedOwner = (newOwner || '').trim();

    const status = this.juz.status == JUZ_STATUS.IDLE && newOwner != "" ? JUZ_STATUS.BOOKED : this.juz.status;

    this.onEdited.emit({ juz: new Juz({ ...this.juz, owner: newOwner, status }), was: this.typedOver });

  }


}
