/* Can this server make an invoice PDF, with Chromium's sandbox on? (FIX-29)
   Run it inside the back office container, as the image's own user:
     cd deploy && docker compose exec admin node scripts/check-invoice-sandbox.mjs
   It makes one sample invoice the way the back office does (server/lib/invoice-pdf.js) and, while Chromium runs, reads
   every Chromium process from /proc. It passes when the PDF is made, no process carries a flag that turns the sandbox
   off, and the process that draws the page (the renderer) is in a process namespace below the container's, under one
   more seccomp filter than the container gives every process. Whether the sandbox can start depends on the server's
   kernel and Docker settings (deploy/seccomp-chromium.json), so run it once on each new server. Exit code 0 = pass. */
import { readdirSync, readFileSync } from 'node:fs';
import { userInfo } from 'node:os';
import { invoicePdf } from '../server/lib/invoice-pdf.js';

const OFF = ['--no-sandbox', '--disable-setuid-sandbox', '--disable-seccomp-filter-sandbox', '--disable-namespace-sandbox'];
const field = (status, name) => (status.match(new RegExp(`^${name}:\\s*(.*)$`, 'm')) || [])[1]?.trim() ?? '';
/* how deep a process sits in process namespaces (NSpid has one number per level), and how many seccomp filters it is under */
const state = (pid) => { const st = readFileSync(`/proc/${pid}/status`, 'utf8'); return { name: field(st, 'Name'), depth: field(st, 'NSpid').split(/\s+/).filter(Boolean).length, filters: Number(field(st, 'Seccomp_filters') || 0) }; };
const base = state('self');   // this script: what the container itself gives every process
const seen = new Map();       // process type → its most sandboxed sighting (a child shows its parent's state for an instant after it starts)
const look = () => {
  for (const pid of readdirSync('/proc').filter((d) => /^\d+$/.test(d))) {
    try {
      const st = state(pid);
      if (!/^chrom/i.test(st.name) || /crashpad/.test(st.name)) continue;
      /* a child the zygote made keeps its arguments in one string with spaces, so split on both */
      const args = readFileSync(`/proc/${pid}/cmdline`, 'utf8').split(/[\0 ]+/).filter(Boolean);
      if (!args.length) continue;   // it is ending
      const type = (args.find((a) => a.startsWith('--type=')) || '--type=browser').slice(7);
      const row = { type, depth: st.depth, filters: st.filters, off: OFF.filter((f) => args.includes(f)) };
      const old = seen.get(type);
      if (!old || row.depth > old.depth || row.filters > old.filters || row.off.length > old.off.length)
        seen.set(type, { type, depth: Math.max(row.depth, old?.depth || 0), filters: Math.max(row.filters, old?.filters || 0), off: [...new Set([...(old?.off || []), ...row.off])] });
    } catch { /* the process ended between two reads */ }
  }
};
const watch = setInterval(look, 5);

const sample = { number: 'CHECK-0001', month: '2026-12', issuedOn: '2026-12-22', dueOn: '2027-01-05', shopName: 'ร้านทดสอบ', shopAddress: '1 ถนนทดสอบ เชียงใหม่',
  commissionLines: [{ bookings: 3, basis: 450000, rate: 0.12, amount: 54000 }], advertising: 10000, subtotal: 64000, vat: 4480 };
const config = { chromium: process.env.INVOICE_CHROMIUM || '/usr/bin/chromium', issuerName: 'บริษัท ทดสอบ จำกัด', issuerAddress: 'กรุงเทพฯ', issuerTaxId: '0000000000000', vatBps: 700 };

let pdf = null, error = '';
try { pdf = await invoicePdf(sample, config); } catch (e) { error = String(e?.message || e); }
clearInterval(watch);

const rows = [...seen.values()], renderer = rows.find((r) => r.type === 'renderer');
const problems = [];
if (!pdf) problems.push(`no PDF was made: ${(error.split('\n').find((l) => /sandbox|permitted|namespace/i.test(l)) || error.split('\n')[0]).slice(0, 400)}`);
for (const r of rows) if (r.off.length) problems.push(`the ${r.type} process runs with ${r.off.join(' ')}`);
if (pdf && !renderer) problems.push('no renderer process was seen (the page was drawn too fast to read it: run the check again)');
if (renderer && renderer.depth <= base.depth) problems.push('the renderer shares the process namespace of the server: the sandbox is not on');
if (renderer && renderer.filters <= base.filters) problems.push('the renderer has no seccomp filter of its own: the sandbox is not on');

console.log(`user: ${userInfo().username} · the container itself: process namespace depth ${base.depth}, seccomp filters ${base.filters}`);
console.log(`PDF: ${pdf ? `${pdf.length} bytes` : 'none'}`);
for (const r of rows) console.log(`chromium ${r.type}: process namespace depth ${r.depth}, seccomp filters ${r.filters}${r.off.length ? `, ${r.off.join(' ')}` : ''}`);
console.log(problems.length ? `FAIL\n- ${problems.join('\n- ')}` : 'PASS: the invoice is made and Chromium\'s sandbox is on');
process.exit(problems.length ? 1 : 0);
