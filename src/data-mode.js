/* Where the pages get their data: 'api', 'sample' (made-up data in this browser) or 'unreachable' (say so, with a way to try
   again); 'ask' when the API has to be asked first. On the built site made-up bookings and income must never show, whatever
   the address says and however the API fails (FIX-14). Kept free of the browser so a test can hold it to that.
   health: undefined before asking, true when /api/health answered ok, anything else (false, 'timeout', an error) when not */
export function dataMode({ isProd, search = '', health, demoBuild = false }) {
  if (demoBuild) return 'sample';   // a build made to be a demo says so itself (VITE_DATA=local)
  if (!isProd && new URLSearchParams(search).get('data') === 'local') return 'sample';
  if (health === undefined) return 'ask';
  if (health === true) return 'api';
  return isProd ? 'unreachable' : 'sample';
}
