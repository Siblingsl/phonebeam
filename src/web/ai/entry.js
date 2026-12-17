/**
 * PhoneBeam AI — public entry bridge (served at `/ai.js`).
 *
 * Exports the engine controller, config helpers and the standalone panel
 * mount point. The standalone UI (`ui.js`) is implemented by the frontend
 * panel task; this module only re-exports it.
 */

import {
  PhoneBeamAI,
  createPhoneBeamAI,
  DEFAULT_LIMITS,
  DEFAULT_CONFIG,
  normalizeConfig,
} from './engine.js';

export {
  PhoneBeamAI,
  createPhoneBeamAI,
  DEFAULT_LIMITS,
  DEFAULT_CONFIG,
  normalizeConfig,
};

/** AI engine schema/API version. */
export const AI_VERSION = '1.0.0';

/** Standalone bottom panel mount (implemented in `ui.js`). */
export { mountStandalonePanel } from './ui.js';
