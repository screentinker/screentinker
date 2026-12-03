/*
 * The AI settings dialog moved to Settings > AI (components/ai-settings.js). This name stays so every
 * caller, and any page still holding the old module, lands in the new place instead of breaking:
 * admins are taken to the section, everyone else is told who can set AI up.
 */
import { goToAiSettings } from './ai-settings.js';

export async function openAiSettingsModal() {
  return goToAiSettings();
}
