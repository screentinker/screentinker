/*
 * "Which AI should I use?": the comparison above the provider picker in Settings > AI.
 *
 * A collapsed panel: three or four plain recommendations, then one card per provider this instance
 * and organization can use (lib/ai-providers.js guideOptions), each with what it powers in
 * ScreenTinker (slides and text, images, captions), how it bills, where the data goes and how hard
 * it is to set up. "Use" on a card hands the provider id to `onPick`, which selects it in the
 * picker (filling the address) and moves to the key field.
 *
 * ⚠️ BUILT BY PROPERTY ONLY. Every string goes in through textContent, every link through
 * setAttribute('href') from the fixed https:// constants in lib/ai-providers.js. Never a markup string, so a
 * translation (or anything else) can never become markup here.
 *
 * `doc` and `t` are passed in so the panel is built the same way in the page and in a test. Inside
 * this file the translator is called `tr`: the frontend scope guard (frontend-shared-helpers.test.js)
 * flags any bare `t(` that is not imported, and it does not read function parameters.
 */
import { GUIDE_CHECKED, FEATURES, LOCAL_COMPANIONS, DOCS_URL } from '../lib/ai-providers.js';

const httpsOnly = (u) => (typeof u === 'string' && /^https:\/\//.test(u) ? u : '');

function el(doc, tag, cls, text) {
  const e = doc.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

function link(doc, url, text) {
  const href = httpsOnly(url);
  if (!href) return null;
  const a = el(doc, 'a', 'ai-guide-link', text);
  // security-ok(url-sink): href is one of the fixed https:// constants in lib/ai-providers.js.
  a.setAttribute('href', href);
  a.setAttribute('target', '_blank');
  a.setAttribute('rel', 'noopener noreferrer');
  return a;
}

function button(doc, text, onClick) {
  const b = el(doc, 'button', 'btn btn-secondary btn-sm ai-guide-use', text);
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
}

/** One capability tick: "Slides & text: Yes". */
function capRow(doc, tr, feature, value) {
  const li = el(doc, 'li', `ai-guide-cap is-${value}`);
  const mark = el(doc, 'span', 'ai-guide-cap-mark', value === 'yes' ? '✓' : value === 'no' ? '✕' : '~');
  mark.setAttribute('aria-hidden', 'true');
  li.appendChild(mark);
  li.appendChild(el(doc, 'span', 'ai-guide-cap-name', tr(`ai_guide.feature.${feature}`)));
  li.appendChild(el(doc, 'span', 'ai-guide-cap-val', tr(`ai_guide.cap.${value}`)));
  li.setAttribute('title', tr(`ai_guide.feature_tip.${feature}`));
  return li;
}

function providerCard(doc, tr, p, onPick) {
  const name = tr(`ai_settings.provider.${p.id}`);
  const card = el(doc, 'div', 'ai-guide-card');
  card.setAttribute('data-provider', p.id);
  const head = el(doc, 'div', 'ai-guide-card-head');
  head.appendChild(el(doc, 'strong', 'ai-guide-name', name));
  head.appendChild(el(doc, 'span', `ai-guide-badge is-${p.setup}`, tr(`ai_guide.setup.${p.setup}`)));
  card.appendChild(head);

  const caps = el(doc, 'ul', 'ai-guide-caps');
  for (const f of FEATURES) caps.appendChild(capRow(doc, tr, f, p.caps[f]));
  card.appendChild(caps);

  const facts = el(doc, 'dl', 'ai-guide-facts');
  for (const [label, text] of [
    [tr('ai_guide.cost'), tr(`ai_guide.cost.${p.id}`)],
    [tr('ai_guide.privacy'), tr(`ai_guide.privacy.${p.id}`)],
  ]) {
    facts.appendChild(el(doc, 'dt', '', label));
    facts.appendChild(el(doc, 'dd', '', text));
  }
  const examples = [p.models.chat, p.models.image, p.models.speech].filter(Boolean);
  if (examples.length) {
    facts.appendChild(el(doc, 'dt', '', tr('ai_guide.models')));
    facts.appendChild(el(doc, 'dd', 'ai-guide-models', examples.join(', ')));
  }
  card.appendChild(facts);
  card.appendChild(el(doc, 'p', 'ai-guide-note', tr(`ai_guide.note.${p.id}`)));

  const actions = el(doc, 'div', 'ai-guide-actions');
  // "Use this" fits any card; the label says which provider for a screen reader.
  const use = button(doc, tr('ai_guide.use_this'), () => onPick(p.id));
  use.setAttribute('aria-label', tr('ai_guide.use', { name }));
  actions.appendChild(use);
  for (const a of [link(doc, p.keyUrl, tr('ai_guide.get_key')), link(doc, p.pricingUrl, tr('ai_guide.pricing')), link(doc, p.docsUrl, tr('ai_guide.download'))]) {
    if (a) actions.appendChild(a);
  }
  card.appendChild(actions);
  return card;
}

function hostedCard(doc, tr, onHosted) {
  const card = el(doc, 'div', 'ai-guide-card is-hosted');
  card.setAttribute('data-provider', 'hosted');
  const head = el(doc, 'div', 'ai-guide-card-head');
  head.appendChild(el(doc, 'strong', 'ai-guide-name', tr('ai_guide.hosted.name')));
  head.appendChild(el(doc, 'span', 'ai-guide-badge is-easy', tr('ai_guide.setup.none')));
  card.appendChild(head);
  const caps = el(doc, 'ul', 'ai-guide-caps');
  for (const f of FEATURES) caps.appendChild(capRow(doc, tr, f, f === 'images' ? 'yes' : 'no'));
  card.appendChild(caps);
  const facts = el(doc, 'dl', 'ai-guide-facts');
  facts.appendChild(el(doc, 'dt', '', tr('ai_guide.cost')));
  facts.appendChild(el(doc, 'dd', '', tr('ai_guide.cost.hosted')));
  facts.appendChild(el(doc, 'dt', '', tr('ai_guide.privacy')));
  facts.appendChild(el(doc, 'dd', '', tr('ai_guide.privacy.hosted')));
  card.appendChild(facts);
  const actions = el(doc, 'div', 'ai-guide-actions');
  actions.appendChild(button(doc, tr('ai_settings.hosted_link'), () => onHosted()));
  card.appendChild(actions);
  return card;
}

/**
 * The panel. `options` is guideOptions(...); `onPick(id)` selects a provider; `onHosted()` goes to
 * the AI credits card. Returns the <details> element (collapsed unless `open`).
 */
export function renderProviderGuide(doc, { t: tr, options, onPick, onHosted, open = false }) {
  const root = el(doc, 'details', 'ai-guide');
  if (open) root.setAttribute('open', '');
  root.appendChild(el(doc, 'summary', 'ai-guide-summary', tr('ai_guide.title')));
  const body = el(doc, 'div', 'ai-guide-body');
  body.appendChild(el(doc, 'p', 'ai-set-hint', tr('ai_guide.lead')));

  if (options.onlyPrivate) body.appendChild(el(doc, 'p', 'ai-guide-policy', tr('ai_guide.only_private')));

  if (options.recs.length) {
    const recs = el(doc, 'ul', 'ai-guide-recs');
    for (const r of options.recs) {
      const li = el(doc, 'li', 'ai-guide-rec');
      li.setAttribute('data-rec', r.id);
      const text = el(doc, 'div', 'ai-guide-rec-text');
      text.appendChild(el(doc, 'strong', '', tr(`ai_guide.rec.${r.id}`)));
      text.appendChild(el(doc, 'span', '', tr(`ai_guide.rec.${r.id}_why`)));
      li.appendChild(text);
      li.appendChild(r.provider
        ? button(doc, tr('ai_guide.use', { name: tr(`ai_settings.provider.${r.provider}`) }), () => onPick(r.provider))
        : button(doc, tr('ai_settings.hosted_link'), () => onHosted()));
      recs.appendChild(li);
    }
    body.appendChild(recs);
  }

  const grid = el(doc, 'div', 'ai-guide-grid');
  for (const p of options.providers) grid.appendChild(providerCard(doc, tr, p, onPick));
  if (options.hosted) grid.appendChild(hostedCard(doc, tr, onHosted));
  body.appendChild(grid);

  if (options.providers.some((p) => p.local)) {
    const local = el(doc, 'p', 'ai-set-hint ai-guide-local');
    local.appendChild(el(doc, 'span', '', `${tr('ai_guide.local_companions')} `));
    LOCAL_COMPANIONS.forEach((c, i) => {
      const a = link(doc, c.url, tr(`ai_guide.companion.${c.id}`));
      if (!a) return;
      if (i) local.appendChild(el(doc, 'span', '', ' · '));
      local.appendChild(a);
    });
    body.appendChild(local);
  }
  if (options.hiddenLocal) body.appendChild(el(doc, 'p', 'ai-set-hint', tr('ai_guide.local_hidden')));

  const foot = el(doc, 'p', 'ai-set-hint ai-guide-foot');
  foot.appendChild(el(doc, 'span', '', `${tr('ai_guide.checked', { date: GUIDE_CHECKED })} `));
  const docs = link(doc, DOCS_URL, tr('ai_guide.docs_link'));
  if (docs) foot.appendChild(docs);
  body.appendChild(foot);

  root.appendChild(body);
  return root;
}
