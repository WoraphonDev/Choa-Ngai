/* Flags for the language picker, as small SVGs (emoji flags don't show on Windows). English uses the UK flag, as the
   big booking sites do for English (UK). Each call gets its own ids, so several flags can be on the page at once. */
let n = 0;
const FLAGS = {
  th: () => '<rect width="9" height="6" fill="#A51931"/><rect y="1" width="9" height="4" fill="#F4F5F8"/><rect y="2" width="9" height="2" fill="#2D2A4A"/>',
  en: () => {
    const a = `cnf${++n}a`, b = `cnf${n}b`;
    return `<clipPath id="${a}"><path d="M0 0v30h60V0z"/></clipPath><clipPath id="${b}"><path d="M30 15h30v15zv15H0zH0V0zV0h30z"/></clipPath>
      <g clip-path="url(#${a})"><path d="M0 0v30h60V0z" fill="#012169"/><path d="M0 0l60 30m0-30L0 30" stroke="#fff" stroke-width="6"/>
      <path d="M0 0l60 30m0-30L0 30" clip-path="url(#${b})" stroke="#C8102E" stroke-width="4"/><path d="M30 0v30M0 15h60" stroke="#fff" stroke-width="10"/>
      <path d="M30 0v30M0 15h60" stroke="#C8102E" stroke-width="6"/></g>`;
  },
};
const BOX = { th: '0 0 9 6', en: '0 0 60 30' };
/** <svg> flag for a language id ('th', 'en'), decorative (the name is next to it or in the button's label) */
export const flag = (lang) => (FLAGS[lang] ? `<svg class="cn-flag" viewBox="${BOX[lang]}" preserveAspectRatio="xMidYMid slice" aria-hidden="true">${FLAGS[lang]()}</svg>` : '');
