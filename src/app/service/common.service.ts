import { HttpClient } from '@angular/common/http';
import { Injectable } from '@angular/core';
import { fromEvent, race, timer } from 'rxjs';
import { map, retry } from 'rxjs/operators';
import { appLanguage, isRtl, LANGUAGES } from '../languages';

@Injectable({
  providedIn: 'root'
})
export class CommonService {


  translation: any = { loaded: false }
  private textsLoaded: () => void;
  /** Resolves once `translation` holds the texts; until then the templates show their own, in Arabic. */
  readonly whenLoaded = new Promise<void>((resolve) => (this.textsLoaded = resolve));
  missingTranslation: any = { loaded: true }
  languages = LANGUAGES.map((language) => ({ text: language.name, value: language.code }));
  constructor(private httpClient: HttpClient) {
    this.loadTranslationFile();
  }


  get currentLanguage() {
    return appLanguage();
  }

  set currentLanguage(value) {
    window.localStorage.setItem('lng', value.toLocaleLowerCase());
    this.translation.loaded = false;
    window.location.reload();
  }

  loadTranslationFile() {
    const lng = this.currentLanguage;
    if (!this.translation.loaded) {
      this.httpClient.get(`assets/translate/${lng}.json`, { responseType: 'json' })
        .pipe(
          map((texts) => {
            if (!texts) {
              throw new Error('Empty texts');
            }
            return texts;
          }),
          // On a poor connection they are asked for again, after 1, 2, 4… up to 15 seconds, or once it is back.
          retry({ delay: (_error, tries) => race(timer(Math.min(1000 * 2 ** (tries - 1), 15_000)), fromEvent(window, 'online')) })
        )
        .subscribe(data => {
          this.translation = data;
          this.textsLoaded();
          const dir = isRtl(lng) ? "rtl" : "ltr";
          document.body.classList.remove("rtl", "ltr");
          document.body.classList.add(dir);
        }
        );
    }
  }


}

