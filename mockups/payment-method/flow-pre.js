/* mockup only: tells mock.js it runs inside the step-by-step walk, and starts at the shop's page */
window.MK_FLOW = true;
if (!location.hash) history.replaceState(null, '', location.pathname + location.search + '#/search/nimman-wheels');
