import { Injectable } from '@angular/core';
import { MatSnackBar, MatSnackBarRef } from '@angular/material/snack-bar';

@Injectable({
  providedIn: 'root'
})
export class AlertService {

  constructor(private snackBar: MatSnackBar) { }

  public show(msg: string, duration?: number) {
    this.snackBar.open(msg, '', { duration: duration || 2000 });
  }

  /** A message with one thing to do about it («تراجع»). */
  public offer(msg: string, action: string, duration: number): MatSnackBarRef<unknown> {
    return this.snackBar.open(msg, action, { duration });
  }
}
