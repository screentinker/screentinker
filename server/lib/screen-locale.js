'use strict';

/*
 * The screen's own language, for a live clock or date that names no locale.
 *
 * ⚠️ NOT THE ENGINE DEFAULT (qa-tv-2). `Intl.DateTimeFormat(undefined, ...)` and a bare
 * toLocaleTimeString() use the JS engine's ICU default, and on LG webOS 4 (Chrome 53) that is 'ko'
 * even when the TV's UI language, navigator.language, is en-US: the clock came out in Korean. This
 * picks navigator.language (then languages[0]) when the engine can format it, and 'en' otherwise.
 * ES5 on purpose: it is inlined into widget pages, slides and the kiosk page that old players run.
 */
function screenLocale() {
  var c = [];
  try { if (navigator.language) c.push(navigator.language); if (navigator.languages && navigator.languages[0]) c.push(navigator.languages[0]); } catch (e) {}
  for (var i = 0; i < c.length; i++) {
    try {
      if (typeof Intl !== 'undefined' && Intl.DateTimeFormat && Intl.DateTimeFormat.supportedLocalesOf && !Intl.DateTimeFormat.supportedLocalesOf([c[i]]).length) continue;
      new Date(0).toLocaleDateString(c[i]);
      return c[i];
    } catch (e) {}
  }
  return 'en';
}

// The source, for the pages that inline it.
const SCREEN_LOCALE_JS = screenLocale.toString();
// The clock widget's form: a global the page's own script reads.
const CLOCK_LOCALE_JS = `var __stLocale = (${SCREEN_LOCALE_JS})();`;

module.exports = { screenLocale, SCREEN_LOCALE_JS, CLOCK_LOCALE_JS };
