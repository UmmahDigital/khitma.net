import { InjectionToken } from '@angular/core';
import { initializeApp } from 'firebase/app';
import {
  connectFirestoreEmulator,
  DocumentReference,
  Firestore,
  initializeFirestore,
  memoryLocalCache,
  onSnapshot,
  persistentLocalCache,
  persistentMultipleTabManager,
  Query,
} from 'firebase/firestore';
import { Observable } from 'rxjs';
import { environment } from '../environments/environment';
import { hasGroupsForAMinute } from './local-database.service';
import { databaseStoppedBefore } from './stopped-database';

export const FIRESTORE = new InjectionToken<Firestore>('Firestore', {
  providedIn: 'root',
  factory: () => {
    // Groups are kept on the phone (IndexedDB, shared by its tabs): they open at once on the next visit, and what
    // people change without a connection is sent when it returns, even after the page was closed. Where the phone
    // can't keep them (no IndexedDB, or a broken one), Firestore falls back to memory, as before.
    // Only once the phone has been in a khitma for a minute: on a first visit from a link, iPhones often delete what
    // the site stored about ten seconds in. Firestore can't write anything once its database is gone, so creating a
    // khitma failed, and so did picking a juz right after joining. Nor in a tab where it stopped lately.
    const firestore = initializeFirestore(initializeApp(environment.firebaseConfig), {
      localCache: hasGroupsForAMinute() && !databaseStoppedBefore()
        ? persistentLocalCache({ tabManager: persistentMultipleTabManager() })
        : memoryLocalCache(),
    });
    if (environment.useEmulators) {
      connectFirestoreEmulator(firestore, 'localhost', 8080);
    }
    return firestore;
  },
});

/**
 * Live document data, like AngularFire's `valueChanges()`. With `idField`, the document ID is set under that key.
 * When the server can't be reached and the phone has no copy, Firestore answers with a document that doesn't exist. That
 * only means "not known yet": `onUnreachable` hears of it, and the data follows once the server answers.
 */
export function watchDoc<T = any>(ref: DocumentReference, idField?: string, onUnreachable?: () => void): Observable<T> {
  return new Observable<T>((subscriber) =>
    onSnapshot(
      ref,
      (snapshot) => {
        if (snapshot.metadata.fromCache && !snapshot.exists()) {
          onUnreachable?.();
          return;
        }
        subscriber.next((idField ? { ...snapshot.data(), [idField]: snapshot.id } : snapshot.data()) as T);
      },
      (error) => subscriber.error(error)
    )
  );
}

/**
 * Firestore listens again at once. After a loss of connection that the phone didn't notice, it waits up to a minute
 * before it tries, and the page shows what it knew before; this event, which phones send when they do notice, ends that.
 */
export function listenAgain(win: Window = window): void {
  win.dispatchEvent(new Event('online'));
}

/** Live query results, like AngularFire's collection `valueChanges()`. */
export function watchQuery<T = any>(query: Query, idField?: string): Observable<T[]> {
  return new Observable<T[]>((subscriber) =>
    onSnapshot(
      query,
      (snapshot) =>
        subscriber.next(
          snapshot.docs.map((d) => (idField ? { ...d.data(), [idField]: d.id } : d.data()) as T)
        ),
      (error) => subscriber.error(error)
    )
  );
}
