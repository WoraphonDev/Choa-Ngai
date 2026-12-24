/* mockup only: Thai, and always the sample data (?data=local), so nothing here can reach a running API */
try { localStorage.setItem('cn-lang', 'th'); } catch {}
{
  const q = new URLSearchParams(location.search);
  if (q.get('data') !== 'local') { q.set('data', 'local'); history.replaceState(null, '', `${location.pathname}?${q}${location.hash}`); }
}
