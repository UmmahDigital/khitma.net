// The extra organisers («مسؤولون إضافيّون») are one line of text, and people separate the names in every way: «سارة، هدى»,
// «سارة هدى», «سارة وهدى», «سارة ♡». A member is one of them when her name is there in whole words. Found anywhere in it,
// as it was until January 2027, «نور» had the organiser's tools where «نورة» was named.

const LETTER = /[\p{L}\p{M}\p{N}]/u;
/** «و» before a name, joined to it. */
const AND = /(^|[^\p{L}\p{M}\p{N}])و$/u;
/** Before a name, these make it someone else's: «أم سارة» isn't «سارة». */
const RELATED_TO = /(?:^|[^\p{L}\p{M}\p{N}])و?(?:[أا]مّ?|[أا]ب[ويا]|[أإا]بن|بنت?)\s+$/u;

export function isNamedIn(organisers: string | null | undefined, name: string): boolean {
  const list = organisers ?? '';
  for (let at = name ? list.indexOf(name) : -1; at >= 0; at = list.indexOf(name, at + 1)) {
    const before = list.slice(0, at).replace(AND, '$1');
    if (!LETTER.test(before.slice(-1)) && !LETTER.test(list.charAt(at + name.length)) && !RELATED_TO.test(before)) {
      return true;
    }
  }
  return false;
}
