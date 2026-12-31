/*
 * "Which screens?" in the Simple view (Upload, Make a sign, News headlines): one tick box per screen.
 *
 * Nothing is ticked for you, so a new sign never lands on a screen nobody chose. The one exception is
 * a workspace with a single screen, where there is nothing to choose. With no screen ticked the button
 * says that it only saves, so "saved" is never mistaken for "on the screen".
 */
import { t } from '../i18n.js';

/** The `checked` attribute a screen starts with, or ''. */
export function startsTicked(devices) {
  return devices.length === 1 ? ' checked' : '';
}

/** Keep the button's text in step with the ticks: `showLabel` with a screen ticked, "just save" without. */
export function wireScreenChecks(container, showLabel) {
  const button = container.querySelector('[data-guide-next]');
  const boxes = [...container.querySelectorAll('.simple-checks input')];
  if (!button || !boxes.length) return;
  const sync = () => { button.textContent = boxes.some((b) => b.checked) ? showLabel : t('simple.where.save_only'); };
  boxes.forEach((b) => b.addEventListener('change', sync));
  sync();
}
