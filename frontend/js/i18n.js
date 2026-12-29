// Lightweight i18n loader. Each language is its own file under ./i18n/ so a
// translator can edit one file without touching the others. English is the
// canonical source — every other locale falls back to en for any missing key.
import en from './i18n/en.js';
import es from './i18n/es.js';
import fr from './i18n/fr.js';
import de from './i18n/de.js';
import pt from './i18n/pt.js';
import hi from './i18n/hi.js';
import it from './i18n/it.js';
import ja from './i18n/ja.js';
import zh from './i18n/zh.js';
import nl from './i18n/nl.js';
import da from './i18n/da.js';
import nb from './i18n/nb.js';
import ru from './i18n/ru.js';
import pl from './i18n/pl.js';
import ar from './i18n/ar.js';

const fallback = en;
const registry = { en, es, fr, de, pt, hi, it, ja, zh, nl, da, nb, ru, pl, ar };

// Languages written right to left. The page's dir follows the language, so the layout mirrors.
const RTL = new Set(['ar']);

let currentLang = localStorage.getItem('rd_lang') || navigator.language?.split('-')[0] || 'en';
if (currentLang === 'no') currentLang = 'nb';
if (!registry[currentLang]) currentLang = 'en';

function lookup(key) {
  return registry[currentLang]?.[key] ?? fallback[key] ?? key;
}

// Replace {name} placeholders in a string with the matching property of vars.
// Unknown placeholders pass through unchanged so a missing var is visible
// during development rather than silently dropped.
/*
 * The white-label brand name, available to EVERY string without threading it through call sites.
 *
 * #292: a reseller's customers were shown "ScreenTinker" in a dozen places the white-label settings
 * never touched — setup instructions, the empty-dashboard hint, onboarding, error text. Those are
 * translated strings, so the fix belongs in the translation layer: they say {brandName} and this
 * fills it in. Threading a variable through several hundred t() calls would have been the same fix
 * with several hundred chances to miss one.
 *
 * Read at CALL time, not captured: branding.js refreshes from the server after first paint, and a
 * value captured when this module loaded would keep showing the previous workspace's brand after a
 * switch. The default is the product's own name, so an un-branded install reads exactly as before.
 */
function brandName() {
  try {
    const n = typeof window !== 'undefined' && window.__ST_BRAND_NAME;
    return (typeof n === 'string' && n.trim()) ? asText(n.trim()) : 'ScreenTinker';
  } catch (e) { return 'ScreenTinker'; }
}

/*
 * ⚠️ THE NAME IS TYPED BY A WORKSPACE ADMIN AND LANDS IN EVERY STRING, so it has to be inert in
 * every place a string is written: as HTML, inside a quoted attribute, and as plain text.
 *
 * Escaping for HTML here would be wrong for the plain-text call sites (textContent, document.title,
 * placeholders), which would show "&lt;" literally, and several hundred call sites cannot each be
 * trusted to pick the right one. So the five characters that can open a tag or close an attribute
 * are swapped for look-alikes that are only ever text. "Joe's Signs" reads the same; markup does not
 * survive. "&" is left alone: on its own it cannot start a tag or end an attribute.
 */
const TEXT_ONLY = { '<': '\u2039', '>': '\u203A', '"': '\u201D', "'": '\u2019', '`': '\u2019' };
function asText(name) {
  return name.replace(/[<>"'`]/g, (c) => TEXT_ONLY[c]);
}

function format(s, vars) {
  // Note there is no `if (!vars) return s` short-circuit any more: {brandName} has to resolve in
  // strings that take no other variables, which is most of them.
  const all = { brandName: brandName(), ...(vars || {}) };
  return String(s).replace(/\{(\w+)\}/g, (m, k) => (k in all ? String(all[k]) : m));
}

export function t(key, vars) {
  return format(lookup(key), vars);
}

// Plural helper: looks up `${keyBase}_one` for n===1 else `${keyBase}_other`,
// auto-injects `{n}` into vars. Use for any string that varies on a count.
//
// A locale whose language has more than two plural forms (Russian: 1 экран, 2 экрана, 5 экранов)
// adds `${keyBase}_few` / `${keyBase}_many` next to `_one` / `_other`. Only when the locale has
// one of those for this key is the CLDR category from Intl.PluralRules used, so every existing
// locale keeps the plain n === 1 rule (French CLDR, for one, would make 0 singular).
const pluralRules = {};
function pluralCategory(n) {
  try {
    pluralRules[currentLang] ||= new Intl.PluralRules(currentLang);
    return pluralRules[currentLang].select(n);
  } catch { return n === 1 ? 'one' : 'other'; }
}

// Arabic has six (zero, one, two, few, many, other) and adds X_two / X_few / X_many; a missing
// category (X_zero, say) falls back to X_other.
const EXTRA_FORMS = ['_few', '_many', '_two', '_zero'];

export function tn(keyBase, n, vars = {}) {
  let key = keyBase + (n === 1 ? '_one' : '_other');
  const own = registry[currentLang];
  if (own && EXTRA_FORMS.some((f) => (keyBase + f) in own)) {
    const cldr = keyBase + '_' + pluralCategory(n);
    if (cldr in own) key = cldr;
  }
  return format(lookup(key), { n, ...vars });
}

const subscribers = new Set();

// Views and the navbar subscribe so they can rebuild themselves on language
// change. Also fires a `language-changed` CustomEvent and a hashchange so the
// existing hash router naturally re-renders the current view.
export function subscribe(fn) {
  subscribers.add(fn);
  return () => subscribers.delete(fn);
}

export function setLanguage(lang) {
  if (!registry[lang] || lang === currentLang) return;
  currentLang = lang;
  localStorage.setItem('rd_lang', lang);
  applyDocumentLanguage();
  subscribers.forEach((fn) => { try { fn(lang); } catch {} });
  window.dispatchEvent(new CustomEvent('language-changed', { detail: { lang } }));
  window.dispatchEvent(new HashChangeEvent('hashchange'));
}

export function getLanguage() {
  return currentLang;
}

// True when the current language is written right to left (Arabic).
export function isRtl(lang = currentLang) {
  return RTL.has(lang);
}

// The text direction of the current language, for <html dir> and for dir="..." on elements that
// are built outside the document (popups, print windows, exported HTML).
export function getDirection(lang = currentLang) {
  return isRtl(lang) ? 'rtl' : 'ltr';
}

function applyDocumentLanguage() {
  const root = document.documentElement;
  root.setAttribute('lang', currentLang);
  root.setAttribute('dir', getDirection());
}

export function getAvailableLanguages() {
  return [
    { code: 'en', name: 'English' },
    { code: 'ja', name: '日本語' },
    { code: 'zh', name: '简体中文' },
    { code: 'es', name: 'Español' },
    { code: 'fr', name: 'Français' },
    { code: 'it', name: 'Italiano' },
    { code: 'de', name: 'Deutsch' },
    { code: 'pt', name: 'Português' },
    { code: 'hi', name: 'हिन्दी' },
    { code: 'nl', name: 'Nederlands' },
    { code: 'da', name: 'Dansk' },
    { code: 'nb', name: 'Norsk' },
    { code: 'ru', name: 'Русский' },
    { code: 'pl', name: 'Polski' },
    { code: 'ar', name: 'العربية' },
  ];
}

// Apply the persisted language to <html lang=... dir=...> on first load so screen readers,
// CSS :lang() selectors and the right-to-left layout are right before any user interaction.
if (typeof document !== 'undefined') {
  applyDocumentLanguage();
}
