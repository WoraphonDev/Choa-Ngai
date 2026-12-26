/* The translator with its dictionaries loaded: for the server (emails, the pages search engines read) and scripts,
   which need every word at once. The web apps load them only on an English page instead (src/i18n.js). */
import EN from './en.js';
import PARTNER_EN from './partner-en.js';
import BUSINESS_EN from './partner-business-en.js';
import { useDicts } from './translate.js';

/* the shop's site (/partner/) has its own list; where both have a text, the customer site's wording wins */
useDicts('en', PARTNER_EN, BUSINESS_EN, EN);
export * from './translate.js';
