import { Inject, Injectable, signal } from '@angular/core';
import {
  KhitmaGroup,
  Juz,
  JUZ_STATUS,
  NUM_OF_AJZA,
  KHITMA_CYCLE_TYPE,
  KHITMA_GROUP_TYPE,
  KhitmaGroup_SameTask,
  KhitmaGroup_Sequential,
} from './entities/entities';

import { forkJoin, from, merge, Observable, of, Subject, Subscription } from 'rxjs';
import { catchError, map, switchMap, take } from 'rxjs/operators';
import {
  addDoc,
  collection,
  deleteField,
  doc,
  FieldPath,
  Firestore,
  getDoc,
  increment,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
} from 'firebase/firestore';
import { FIRESTORE, watchDoc } from './firestore';
import { firstRoundAt, isRoundDue, nextRoundAfterManualStart, nextRoundAt, RoundSchedule } from './schedule';
import { LocalDatabaseService } from './local-database.service';

@Injectable({
  providedIn: 'root',
})
export class KhitmaGroupService {
  private _currentGroup = new Subject();
  private _currentGroupObj: KhitmaGroup = null;
  private _currentGroupWatch: Subscription | null = null;

  /** Whether the current group can't be reached yet: no connection, and no copy on this phone. It opens once it can. */
  readonly unreachable = signal(false);

  private _isV2Api = true;

  constructor(
    @Inject(FIRESTORE) private db: Firestore,
    private localDB: LocalDatabaseService
  ) {}

  private groupDoc(groupId: string) {
    return doc(this.db, 'groups', groupId);
  }

  public getGroupDetailsOnce(groupId: string): Observable<KhitmaGroup> {
    return from(getDoc(this.groupDoc(groupId))).pipe(
      map((snapshot) => {
        const data = snapshot.data();
        const id = snapshot.id;
        return { id, ...data } as KhitmaGroup;
      })
    );
  }

  public setCurrentGroup(groupId: string) {
    // One khitma at a time: a change in the one left behind used to take over the page of the one open now, and
    // «أتممت» there marked the wrong khitma's juz.
    const leftBehind = this._currentGroupWatch;
    this.unreachable.set(false);
    this._currentGroupWatch = watchDoc(this.groupDoc(groupId), 'id', () => this.unreachable.set(true))
      .subscribe((group: any) => {
        if (!this.isValidGroup(group)) {
          // It doesn't exist: whoever opened it is told (group.routeguard.ts).
          return;
        }
        this.unreachable.set(false);

        this._isV2Api = !Array.isArray(group.ajza);

        if (this._isV2Api) {
          group.ajza = KhitmaGroup_Sequential.convertAjzaToArray(group.ajza);
        }

        this._currentGroupObj = group;
        this._currentGroup.next(this._currentGroupObj);
      });
    leftBehind?.unsubscribe();

    return this.getGroupDetailsOnce(groupId);
  }

  public getCurrentGroup() {
    return this._currentGroup;
  }

  /** A group as it changes, without making it the current group (the big screen, group-screen.component.ts). */
  public watchGroup(groupId: string, onUnreachable?: () => void): Observable<KhitmaGroup_Sequential | null> {
    return watchDoc(this.groupDoc(groupId), 'id', onUnreachable).pipe(
      map((group: any) => {
        if (!group?.ajza) {
          return null;
        }
        if (!Array.isArray(group.ajza)) {
          group.ajza = KhitmaGroup_Sequential.convertAjzaToArray(group.ajza);
        }
        return new KhitmaGroup_Sequential(group);
      })
    );
  }

  public getCurrentGroupId() {
    return this._currentGroupObj.id;
  }

  public createGroup(
    title, description, author, groupType?, firstTask?,
    deadline?: { targetAt: string; targetDate: string } | null,
    purpose?: { purpose: string; honoreeGender?: 'male' | 'female' } | null,
    schedule?: RoundSchedule | null
  ) {
    return this.createGroupForUser(
      title,
      description,
      author,
      null,
      groupType,
      firstTask,
      deadline,
      purpose,
      schedule
    );
  }

  public createGroupForUser(
    title,
    description,
    author,
    authorId?,
    groupType?,
    firstTask?,
    deadline?: { targetAt: string; targetDate: string } | null,
    purpose?: { purpose: string; honoreeGender?: 'male' | 'female' } | null,
    schedule?: RoundSchedule | null
  ) {
    author = author.trim();
    const now = new Date();
    // The first round lasts at least half a round: a daily khitma created at 23:00 doesn't move on at midnight.
    const firstRound = schedule ? firstRoundAt(schedule, now, { startedAt: now }) : null;

    let newGroupObj = {
      title: title,
      description: description || '',
      author: author,
      type: groupType,
      cycle: 0,
      authorId: authorId || '',
      createdAt: serverTimestamp(),
      ...(deadline ? { targetAt: deadline.targetAt, targetDate: deadline.targetDate } : {}),
      ...(purpose?.purpose ? { purpose: purpose.purpose } : {}),
      ...(purpose?.honoreeGender ? { honoreeGender: purpose.honoreeGender } : {}),
      ...(schedule ? { schedule, ...(firstRound ? { nextRoundAt: Timestamp.fromDate(firstRound) } : {}) } : {}),
    };

    switch (groupType) {
      case KHITMA_GROUP_TYPE.SAME_TASK: {
        newGroupObj['task'] = firstTask;
        newGroupObj['members'] = {};
        newGroupObj['members'][author] = {
          // name: author,
          isTaskDone: false,
        };
        break;
      }

      case KHITMA_GROUP_TYPE.SEQUENTIAL: {
        newGroupObj['ajza'] = KhitmaGroup_Sequential.getEmptyAjzaObj(); // [todo]: static function to get empty ajza obj
        break;
      }

      case KHITMA_GROUP_TYPE.PAGES_DISTRIBUTION: {
        newGroupObj['members'] = {};
        newGroupObj['members'][author] = {
          // name: author,
          isTaskDone: false,
        };
        break;
      }
    }

    return addDoc(collection(this.db, 'groups'), newGroupObj);
  }

  public getGroupURL(groupId: string) {
    return location.origin + '/group/' + groupId;
  }

  public isValidGroup(group: KhitmaGroup) {
    return group && group.title ? true : false;
  }

  /** `targetDateChanged`: the admin typed a new date, so the date picked at creation (targetAt) no longer applies. */
  public updateGroupInfo(groupId, title, description, targetDate, admins, targetDateChanged = false) {
    updateDoc(this.groupDoc(groupId), {
      title: title,
      description: description || '',
      targetDate: targetDate || '',
      admins: admins || '',
      ...(targetDateChanged ? { targetAt: deleteField() } : {}),
    });
  }

  // ******** SEQUENTIAL KHITMA

  /**
   * Books, finishes, frees or renames one juz. `round` is the round the person saw when they acted (the current
   * one by default): a change made on a page that still showed an earlier round is refused by the rules
   * (firestore.rules) instead of landing on another reader's juz in the round that replaced it. Resolves once the
   * server has the change, which can be much later offline; rejects with `permission-denied` when it was refused.
   */
  updateJuz(groupId, juzIndex, ownerName, juzStatus, round?: number): Promise<void> {
    if (juzIndex == null) {
      return Promise.resolve(); // [todo]: handle error
    }
    return this.updateAjza(groupId, [{ index: juzIndex, owner: ownerName, status: juzStatus }], round);
  }

  /** The same for several ajza, in one write: all of them change, or none when the round has ended. */
  updateAjza(groupId, changes: { index: number; owner: string; status: number }[], round?: number): Promise<void> {
    let currentSequentialKhitma = <KhitmaGroup_Sequential>this._currentGroupObj;

    if (!groupId) {
      groupId = this._currentGroupObj.id;
    }

    round = round ?? (currentSequentialKhitma.cycle || 0);

    // [todo]: might need to change code below when supporting multigroup

    for (const { index, owner, status } of changes) {
      currentSequentialKhitma.ajza[index] = {
        index,
        status,
        owner: status == JUZ_STATUS.IDLE ? '' : owner || '',
      };
    }

    // When the last juz is done, the round is recorded as completed, in the same write.
    const completedRound = changes.some((juz) => juz.status == JUZ_STATUS.DONE) &&
      currentSequentialKhitma.ajza.every((juz) => juz.status == JUZ_STATUS.DONE)
      ? { ['completedRounds.' + round]: serverTimestamp() }
      : {};
    const guard = { lastJuzUpdate: { round, at: serverTimestamp() } };

    let saved: Promise<void>;
    if (this._isV2Api) {
      let updatedObj = {};
      // updatedAt: when this juz last changed, e.g. how long a booking has been waiting.
      for (const { index } of changes) {
        updatedObj['ajza.' + index] = { ...currentSequentialKhitma.ajza[index], updatedAt: serverTimestamp() };
      }

      saved = updateDoc(this.groupDoc(groupId), { ...updatedObj, ...completedRound, ...guard });
    } else {
      // LEGACY CODE
      saved = updateDoc(this.groupDoc(groupId), { ajza: currentSequentialKhitma.ajza, ...completedRound, ...guard });
    }

    // update also in the pesonal khitma
    const username = this.localDB.getUsername(groupId);
    for (const { index, owner } of changes) {
      if (owner == username) {
        this.localDB.updateMyPersonalKhitmahJuz(currentSequentialKhitma.ajza[index]);
      }
    }

    const finished = changes.filter((juz) => juz.status == JUZ_STATUS.DONE).length;
    if (finished) {
      this.updateGlobalKhitaCounter('ramadan2021', 'totalAjzaCounter', finished);
    }

    return saved;
  }

  /**
   * These groups, in this order. Those that can't be reached (no connection, and no copy on the phone) are left out, and
   * join the list once they can: a single one used to leave the whole list empty.
   */
  getGroups(groupsIds: string[]): Observable<KhitmaGroup[]> {
    const known = new Map<string, KhitmaGroup>();
    const list = () => groupsIds.filter((id) => known.has(id)).map((id) => known.get(id));
    const add = (group: KhitmaGroup) => known.set(group.id, group);

    const firstTry = groupsIds.map((id) =>
      this.getGroupDetailsOnce(id).pipe(
        catchError((error) => {
          if (!isUnreachable(error)) {
            throw error;
          }
          return of(null);
        })
      )
    );
    return forkJoin(firstTry).pipe(
      switchMap((groups) => {
        groups.filter(Boolean).forEach(add);
        const later = groupsIds
          .filter((id) => !known.has(id))
          .map((id) => watchDoc<KhitmaGroup>(this.groupDoc(id), 'id').pipe(take(1), map((group) => (add(group), list()))));
        return merge(of(list()), ...later);
      })
    );
  }

  /**
   * Starts the next round, or goes one back (KHITMA_CYCLE_TYPE.REWIND), from the group as the server has it: a page
   * opened from the phone's cache, or offline, must not overwrite what others changed meanwhile. Needs a connection;
   * resolves to the new round's number. In a khitma that repeats, the round started by hand stands in for the next
   * automatic one, so the khitma doesn't move on twice. `from` is the round the admin was looking at: if the khitma
   * has left it already (another admin, or another phone, was first), nothing changes.
   */
  startNewSequentialKhitmaCycle(groupId: string, newCycleType: number, from: number): Promise<number> {
    const ref = this.groupDoc(groupId);
    return runTransaction(this.db, async (transaction) => {
      const data: any = (await transaction.get(ref)).data();
      if ((data.cycle || 0) !== from) {
        return data.cycle || 0;
      }
      const ajza: Juz[] = Array.isArray(data.ajza) ? data.ajza : KhitmaGroup_Sequential.convertAjzaToArray(data.ajza);
      const rewind = newCycleType === KHITMA_CYCLE_TYPE.REWIND;
      const cycle = rewind ? Math.max(0, (data.cycle || 0) - 1) : (data.cycle || 0) + 1;
      const schedule: RoundSchedule | null = data.schedule ?? null;
      const next = schedule && !rewind ? nextRoundAfterManualStart(schedule, data.nextRoundAt?.toDate?.() ?? null, new Date()) : null;
      transaction.update(ref, {
        cycle,
        ajza: newRoundAjzaObj(nextRoundAjza(ajza, newCycleType)),
        roundStartedAt: serverTimestamp(),
        roundStartedBy: 'admin',
        ...(next ? { nextRoundAt: Timestamp.fromDate(next) } : {}),
        ...withoutPickedDeadline(data),
        // Only a round that started by itself can be undone.
        previousRound: deleteField(),
      });
      return cycle;
    });
  }

  /**
   * Puts back the round that the latest automatic start replaced, exactly as it was: names, ✓ marks, its round number
   * and when it started. An admin whose khitma moved on by itself re-typed every name by hand instead. Resolves to
   * whether it was undone. The next automatic start stays as it is: the one that was due would only start again.
   */
  undoRoundStart(groupId: string): Promise<boolean> {
    const ref = this.groupDoc(groupId);
    return runTransaction(this.db, async (transaction) => {
      const data: any = (await transaction.get(ref)).data();
      const previous = data?.previousRound;
      if (!previous || previous.forCycle !== (data.cycle || 0)) {
        return false;
      }
      transaction.update(ref, {
        cycle: previous.cycle,
        ajza: previous.ajza,
        roundStartedAt: previous.roundStartedAt ?? deleteField(),
        roundStartedBy: previous.roundStartedBy ?? deleteField(),
        ...(previous.targetAt ? { targetAt: previous.targetAt, targetDate: previous.targetDate ?? '' } : {}),
        previousRound: deleteField(),
      });
      return true;
    });
  }

  /** Repeats the khitma on a rhythm (see schedule.ts), or stops repeating it (null); `startAt` sets the first round. */
  setSchedule(groupId: string, schedule: RoundSchedule | null, startAt?: Date | null) {
    const next = schedule ? startAt ?? nextRoundAt(schedule, new Date()) : null;
    return updateDoc(this.groupDoc(groupId), {
      schedule: schedule ?? deleteField(),
      nextRoundAt: next ? Timestamp.fromDate(next) : deleteField(),
    });
  }

  /**
   * Starts the next round of a repeating khitma if it's due, in a transaction: when several members open the group
   * at once, only one of them starts it. Resolves to whether this call started it.
   */
  startScheduledRound(groupId: string): Promise<boolean> {
    const ref = this.groupDoc(groupId);
    return runTransaction(this.db, async (transaction) => {
      const data: any = (await transaction.get(ref)).data();
      if (!data) {
        return false;
      }
      const ajza: Juz[] = Array.isArray(data.ajza) ? data.ajza : KhitmaGroup_Sequential.convertAjzaToArray(data.ajza);
      const now = new Date();
      if (ajza.length !== NUM_OF_AJZA || !isRoundDue({ ...data, ajza }, now.getTime())) {
        return false;
      }
      const next = nextRoundAt(data.schedule, now);
      transaction.update(ref, {
        cycle: (data.cycle || 0) + 1,
        ajza: newRoundAjzaObj(nextRoundAjza(ajza, data.schedule.cycleType)),
        roundStartedAt: serverTimestamp(),
        roundStartedBy: 'schedule',
        nextRoundAt: next ? Timestamp.fromDate(next) : deleteField(),
        ...withoutPickedDeadline(data),
        previousRound: previousRoundOf(data, (data.cycle || 0) + 1),
      });
      return true;
    });
  }

  // ******** SAMETASK KHITMA

  updateGroupTask(groupId, newTask, currentCycle, resetedMembers) {
    updateDoc(this.groupDoc(groupId), {
      task: newTask,
      members: resetedMembers,
      cycle: currentCycle + 1,
    });
  }

  // A member's place is found with a FieldPath: in a dotted path, the dot of «د. سارة» split her name in two, and names
  // with a slash or a bracket were refused.

  addGroupMember(groupId, memberName): Promise<void> {
    memberName = memberName.trim();

    const current: any = this._currentGroupObj;
    if (current?.id === groupId && current.members?.[memberName]) {
      // Already a member, typing her name on another phone: her task, and her pages, stay as they are.
      return Promise.resolve();
    }

    return updateDoc(this.groupDoc(groupId), new FieldPath('members', memberName), { isTaskDone: false });
  }

  removeGroupMember(groupId, memberName) {
    let updatedObj = {};
    updatedObj['members'] = {};
    updatedObj['members'][memberName] = deleteField();

    return setDoc(this.groupDoc(groupId), updatedObj, { merge: true });
  }

  updateMemberTask(groupId, memberName, isDone: boolean) {
    updateDoc(
      this.groupDoc(groupId),
      new FieldPath('members', memberName, 'isTaskDone'), isDone,
      'totalDoneTasks', increment(isDone ? 1 : -1)
    );
  }

  // ******** GLOBAL KHITMA

  private globalDoc(id: string) {
    return doc(this.db, 'global', id);
  }

  watchGlobalKhitma(id: string): Observable<any> {
    return watchDoc(this.globalDoc(id));
  }

  getGlobalKhitmaOnce(id: string): Observable<any> {
    return from(getDoc(this.globalDoc(id))).pipe(map((snapshot) => snapshot.data()));
  }

  updateGlobalKhitaCounter(khitmaId, counterId, delta) {
    let obj = {};
    obj[counterId] = increment(delta);

    updateDoc(this.globalDoc(khitmaId), obj);
  }

  globalKhitmaUpdateJuz(id, juzIndex, isDone) {
    let obj = {};

    const delta = isDone ? 1 : -1;

    obj['ajza.' + juzIndex] = increment(delta);
    obj['totalAjzaCounter'] = increment(delta);

    updateDoc(this.globalDoc(id), obj);
  }

  //** PAGES GROUP ************************************************************************************************** */

  updatePagesAndStart(groupId, members) {
    let updatedObj = {};
    updatedObj['members'] = members;
    updatedObj['isStarted'] = true;

    return updateDoc(this.groupDoc(groupId), updatedObj);
  }

  updateGroupMembers(groupId, members) {
    let updatedObj = {};
    updatedObj['members'] = members;

    return updateDoc(this.groupDoc(groupId), updatedObj);
  }

  updateGroupStartStatus(groupId, isStarted) {
    let updatedObj = {};
    updatedObj['isStarted'] = isStarted;

    return updateDoc(this.groupDoc(groupId), updatedObj);
  }
}

/** Whether a read failed because the server couldn't be reached, and the phone has no copy. */
export function isUnreachable(error: { code?: string } | null): boolean {
  return error?.code === 'unavailable';
}

/** The ajza of a new round, from the last one's (KHITMA_CYCLE_TYPE). */
export function nextRoundAjza(ajza: Juz[], cycleType: number): Juz[] {
  // Everyone moves to the juz after theirs (after 30 comes 1).
  const shifted = (keep: (juz: Juz) => boolean) =>
    Array.from({ length: NUM_OF_AJZA }, (_, i) => {
      const previous = ajza[i == 0 ? NUM_OF_AJZA - 1 : i - 1];
      return keep(previous)
        ? new Juz({ index: i, owner: previous.owner || '', status: JUZ_STATUS.BOOKED })
        : new Juz({ index: i, owner: '', status: JUZ_STATUS.IDLE });
    });

  switch (cycleType) {
    case KHITMA_CYCLE_TYPE.AUTO_BOOK:
      return shifted((juz) => juz.status != JUZ_STATUS.IDLE);
    case KHITMA_CYCLE_TYPE.AUTO_BOOK_FOR_DONE_ONLY:
      return shifted((juz) => juz.status == JUZ_STATUS.DONE);
    case KHITMA_CYCLE_TYPE.REWIND:
      return KhitmaGroup_Sequential.getPreviousCycleAjza(ajza);
    default:
      return KhitmaGroup_Sequential.getEmptyAjzaArray();
  }
}

/** As stored: a map by index, every juz of the new round starting now (bookings made for members included). */
function newRoundAjzaObj(ajza: Juz[]) {
  const ajzaObj = KhitmaGroup_Sequential.convertAjzaToObj(ajza);
  for (const key of Object.keys(ajzaObj)) {
    ajzaObj[key] = { ...ajzaObj[key], updatedAt: serverTimestamp() };
  }
  return ajzaObj;
}

/** The round an automatic start replaces, as stored, for undoRoundStart; `forCycle` is the round replacing it. */
function previousRoundOf(data: any, forCycle: number) {
  return {
    cycle: data.cycle || 0,
    ajza: data.ajza ?? KhitmaGroup_Sequential.getEmptyAjzaObj(),
    forCycle,
    ...(data.roundStartedAt ? { roundStartedAt: data.roundStartedAt } : {}),
    ...(data.roundStartedBy ? { roundStartedBy: data.roundStartedBy } : {}),
    ...(data.targetAt ? { targetAt: data.targetAt, targetDate: data.targetDate ?? '' } : {}),
  };
}

/**
 * A deadline picked as a date when the khitma was created (targetAt, with targetDate its text) is that khitma's: the
 * next round starts without it, rather than with «انتهى الموعد» on every round of a khitma that now repeats. A date
 * the admin typed has no targetAt and stays.
 */
function withoutPickedDeadline(data: { targetAt?: string }) {
  return data.targetAt ? { targetAt: deleteField(), targetDate: deleteField() } : {};
}
