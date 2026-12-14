/* Real photos. src/data/photos.json is written by `npm run photos` (scripts/fetch-photos.mjs) from the list in
   scripts/photos.config.json: files in public/photos/, each with its author, licence and source page on Wikimedia
   Commons. Most are CC BY or CC BY-SA, so every photo must stay credited: see the credits page (#/help/credits).
   A model or place with no photo falls back to the drawn pictures in art.js. */
import manifest from './photos.json';
import { t } from '../i18n.js';

const BASE = import.meta.env?.BASE_URL ?? '/';
export const photoSrc = (p) => BASE + p.src;
/** "ภาพ: ชื่อช่างภาพ · CC BY-SA 4.0" */
export const photoCredit = (p) => `${t('ภาพ: {author}', { author: p.author })} · ${p.license}`;
export const modelShots = (modelId) => manifest.models[modelId] || [];
export const placeShots = (cityId) => manifest.places[cityId] || [];
/** every photo with what it shows, for the credits page */
export const allShots = () => ({ models: manifest.models, places: manifest.places });
