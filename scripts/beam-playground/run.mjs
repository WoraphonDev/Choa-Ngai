/* npm run beam:playground: every case tried at Beam's trial system, with our own connector and our own server (cases.mjs, place.mjs), and a report of what was not as we
   guessed (findings.mjs). The keys are the ones that paste.mjs keeps; nothing here prints one.
     (nothing)       goes on from where it stopped      --auto        only what needs nobody      --messages    Beam's own messages as well, through a tunnel for the time being
     --only=a,b      these alone, done or not            --fresh       from the beginning          --report      write the report again, and try nothing
     --mock          a rehearsal with the pretend Beam, with keys and a folder of its own, and nobody needed
   What is done, and what Beam answered, is kept in ~/.kickrent/beam-playground/state.json: numbers of Beam's, and no key. The report goes to BEAM_REPORT_DIR, or beside it.
   BEAM_TRY_DB_PORT: another port for its own database. 55440, the developer's, is refused. */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { REASON, createBeam } from '../../server/pay/beam.js';
import { PayError } from '../../server/pay/errors.js';
import { CARDS, CASES } from './cases.mjs';
import { compare, report } from './findings.mjs';
import { homeOf, odd, readKeys, saveKeys, tidy, tryKeys } from './keys.mjs';
import { openPlace } from './place.mjs';
import { Stopped, createTerminal } from './terminal.mjs';

export const PORTS = { db: 55471, api: 8871, page: 8872, gate: 8873 };
const API = 'https://playground.api.beamcheckout.com/api/v1/', MIN = 60_000;
class Skipped extends Error {}
class Late extends Error {}
/** it waits for something the other cases bring: tried again after them */
class Later extends Late {}
const pause = (ms) => new Promise((ok) => { setTimeout(ok, ms); });
const thai = (d = new Date()) => d.toLocaleString('th-TH-u-ca-gregory', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok' });
/** what went wrong, in a word of ours: never a sentence that may hold more */
const codeOf = (e) => (e instanceof PayError ? `Beam: ${e.command ?? ''} ${e.code}` : /^our server|^the database/.test(e?.message ?? '') ? e.message : e?.code ?? e?.name ?? 'error');

export async function run({ args = [], env = process.env, term, ports = { ...PORTS, ...(env.BEAM_TRY_DB_PORT && { db: Number(env.BEAM_TRY_DB_PORT) }) }, pretend = null, open = (url) => { if (process.platform === 'darwin') spawn('open', [url], { stdio: 'ignore' }).on('error', () => {}); }, tunnel = cloudflared }) {
  const { say, ask, secret } = term, flag = (x) => args.includes(`--${x}`), only = args.find((a) => a.startsWith('--only='))?.slice(7).split(',') ?? null;
  if (ports.db === 55440) { say('หยุด: ถูกตั้งให้ใช้ฐานข้อมูลที่พอร์ต 55440 ซึ่งเป็นฐานข้อมูลสำหรับพัฒนา', 'ชุดลองนี้สร้างการจองและการจ่ายเงินลอง จึงใช้ฐานข้อมูลของตัวเองเท่านั้น', 'เอาค่า BEAM_TRY_DB_PORT ออก หรือตั้งเป็นพอร์ตอื่น แล้วเปิดใหม่'); return { ok: false, why: 'not_ours' }; }
  const home = homeOf(env), dir = join(home, 'beam-playground'), file = join(dir, 'state.json'); mkdirSync(dir, { recursive: true, mode: 0o700 });
  let keys = readKeys(env); if (!keys) { say('ยังไม่มีกุญแจของระบบทดลอง', 'ดับเบิลคลิก "วางกุญแจ Beam ทดลอง.command" ก่อน แล้วเปิดใหม่'); return { ok: false, why: 'no_keys' }; }
  const fetch = pretend?.fetch ?? globalThis.fetch, whose = createHash('sha256').update(keys.merchantId).digest('hex').slice(0, 12), secrets = () => [keys.apiKey, keys.webhookKey, keys.merchantId, Buffer.from(`${keys.merchantId}:${keys.apiKey}`).toString('base64')];

  /* ---------- what is done already ---------- */
  let state = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
  if (state && (flag('fresh') || state.whose !== whose)) { renameSync(file, join(dir, `state-${Date.now()}.json`)); state = null; }
  state ??= { whose, cases: {}, found: {}, back: null };
  const save = () => { const part = `${file}.part`; writeFileSync(part, JSON.stringify(state, null, 1), { mode: 0o600 }); renameSync(part, file); };
  const report_ = () => {
    const list = CASES.filter((c) => !c.extra || state.cases[c.id]).map((c) => ({ id: c.id, title: c.title, status: state.cases[c.id]?.status ?? 'todo', why: state.cases[c.id]?.why })), text = report({ found: state.found, cases: list, mode: pretend ? 'mock' : 'playground', at: thai(), secrets: secrets() });
    const to = join(pretend ? dir : env.BEAM_REPORT_DIR || dir, 'ผลลองกับ Beam ทดลอง.md'); writeFileSync(to, text, { mode: 0o600 }); say('', `รายงานอยู่ที่: ${to}`); return { to, text, rows: compare(state.found), list };
  };
  if (flag('report')) return { ok: true, ...report_() };

  say('ตรวจกุญแจกับระบบทดลองของ Beam…'); const good = await tryKeys(keys, { fetch });
  if (!good.ok) { say(good.why === 'live' ? 'หยุด: กุญแจที่เก็บไว้เป็นของระบบจริง ไม่ลองกับเงินจริง' : 'หยุด: Beam ไม่รับกุญแจที่เก็บไว้ หรือติดต่อ Beam ไม่ได้', 'เปิด "วางกุญแจ Beam ทดลอง.command" แล้วเลือกตรวจหรือวางใหม่'); return { ok: false, why: good.why }; }

  /* ---------- asking Beam ---------- */
  const plain = createBeam({ mode: 'playground', ...keys, webhookKeys: [], fetch }), unread = (command, why) => { const x = `${command} ${why}`; if (!(state.found.unread ?? []).includes(x)) { state.found.unread = [...state.found.unread ?? [], x]; save(); } };
  /* asked too often, or no answer to a question: again, more slowly each time (the guide: exponential, with some chance in it). One that writes is asked again only with its own key, which it has */
  const patient = async (fn) => { for (let i = 0; ; i++) try { return await fn(); } catch (e) { if (!(e instanceof PayError) || e.kind !== 'retry' || i >= 5) throw e; await pause((pretend ? 20 : 1500) * 2 ** i * (1 + Math.random() / 3)); } };
  const beam = new Proxy({}, { get: (_, name) => (...a) => patient(async () => { try { return await plain[name](...a); } catch (e) { if (e instanceof PayError && e.code === 'bad_answer') unread(name, e.about?.why ?? 'shape'); throw e; } }) });
  const raw = async (method, path, { key, body, wrongKey = false } = {}) => {
    for (let i = 0; ; i++) {
      const res = await fetch(API + path, { method, redirect: 'manual', signal: AbortSignal.timeout(20_000), headers: { authorization: `Basic ${Buffer.from(`${keys.merchantId}:${wrongKey ? 'not-the-key-of-anybody' : keys.apiKey}`).toString('base64')}`, accept: 'application/json', ...(body && { 'content-type': 'application/json' }), ...(key && { 'x-beam-idempotency-key': key }) }, ...(body && { body: JSON.stringify(body) }) });
      const text = await res.text(); let json = null; try { json = JSON.parse(text); } catch { /* not JSON */ } if (res.status === 429 && i < 5) { await pause(1500 * 2 ** i); continue; } return { status: res.status, json };
    }
  };
  const CODE = /^[A-Z][A-Z0-9_]{1,59}$/, said = (r) => { const code = r.json?.error?.errorCode; return `${r.status}${typeof code === 'string' && CODE.test(code) ? ` ${code}` : ''}`; };
  const wrong = (e) => { if (!(e instanceof PayError) || ['timeout', 'no_answer', 'server_error'].includes(e.code)) throw e; return { kind: e.kind, code: e.code, status: e.status ?? null }; };

  /* ---------- our own server, opened when first wanted ---------- */
  let place = null;
  const placed = async () => {
    if (place) return place; say('', 'กำลังเปิดเซิร์ฟเวอร์ลองของเรา (ครั้งแรกราว 1 นาที)…');
    const p = await openPlace({ home, keys, ports, back: state.back, ...(pretend && { preload: new URL('./pretend-net.mjs', import.meta.url).href, preloadEnv: { BEAM_PRETEND_AT: pretend.at } }) }); place = p; await p.start(); return p;
  };

  /* ---------- one case ---------- */
  /** fn until it gives something, asked more and more slowly. The person may type "ข้าม" · then: what is written down when it never does, and null given back */
  async function until(fn, { every = 3000, for: most = 20 * MIN, then = null, waiting = null } = {}, on) {
    const end = Date.now() + (pretend ? Math.min(most, 60_000) : most); let wait = pretend ? 300 : every, told = 0; const typed = pretend ? null : term.listen(); let skip = false; typed?.typed.then((x) => { if (/^(ข้าม|skip|s)$/i.test(x.trim())) skip = true; }, () => { skip = true; });
    try { for (;;) {
      if (term.stopped) throw new Stopped(); const r = await fn(); if (r) return r; if (skip) throw new Skipped();
      if (Date.now() > end) { if (then) { on.found(then, true); return null; } throw new Late(waiting ?? 'รอนานเกินไป'); }
      if (waiting && Date.now() - told > 30_000) { say(`  ${waiting}… (พิมพ์ ข้าม แล้วกด Enter ถ้าไม่ทำข้อนี้)`); told = Date.now(); }
      await pause(wait); if (!pretend) wait = Math.min(wait * 1.2, Math.max(every, 8000));
    } } finally { typed?.end(); }
  }
  const HOW = { good: 'จ่ายให้ผ่าน', declined: 'จ่ายให้ไม่ผ่าน' };
  function tools(c, mine) {
    const t = {
      say, beam, raw, said, wrong, kept: mine.kept ??= {}, place: placed, now: () => (pretend ? Date.now() + (pretend.ahead ?? 0) : Date.now()), get back() { return state.back ?? `http://localhost:${ports.page}/`; }, useBack(url) { state.back = url; save(); },
      keep(k, v) { mine.kept[k] = v; save(); }, had: (id, k) => state.cases[id]?.kept?.[k] ?? null, found(k, v) { state.found[k] = v; save(); },
      async once(k, fn) { if (!mine.kept[k]) { const v = await fn(); mine.kept[k] = v; save(); } return mine.kept[k]; },
      until: (fn, how) => until(fn, how, t), did: async (fn) => { try { await fn(); return { id: 'done' }; } catch (e) { return wrong(e); } },
      async pass(ms) { if (ms <= 0) return; if (!pretend) { for (const end = Date.now() + ms; Date.now() < end;) { if (term.stopped) throw new Stopped(); await pause(Math.min(500, Math.max(1, end - Date.now()))); } return; } if (ms > 15_000) { pretend.pass(ms); pretend.ahead = (pretend.ahead ?? 0) + ms; } else await pause(Math.min(ms, 1500)); },
      /** a booking of our own server's, with its page to pay at: the one from before when it can still be paid */
      async booked(p, days) {
        const b = mine.kept.booking; if (b) { if (mine.kept.paid) return b; const l = await p.link(b); if (!l.over) { t.keep('booking', { ...b, link: l }); return mine.kept.booking; } if (['confirmed'].includes((await p.read(b)).status)) { t.keep('paid', true); return b; } say('', 'การจองลองครั้งก่อนหมดเวลาแล้ว สร้างใหม่ให้'); for (const k of Object.keys(mine.kept)) delete mine.kept[k]; }
        const made = await p.booking(days); t.keep('booking', { ...made, link: await p.link(made) }); return mine.kept.booking;
      },
      /** paid, by what our own server says: it asks Beam itself, as when the traveller comes back to the site */
      confirmed: (p, b, { ask: sooner = true } = {}) => until(async () => { if ((await p.read(b)).status === 'confirmed') { say('✓ เงินเข้า และระบบของเรายืนยันการจองแล้ว'); return true; } if (sooner) await p.ask(b); return null; }, { waiting: 'รอเงินเข้า', every: 6000 }, t),
      /** the n-th refund of this booking is over, as our server knows it */
      given: (p, b, n) => until(async () => { const s = (await p.sends(b)).filter((x) => !['failed', 'cancelled'].includes(x.status)), odd_ = s.find((x) => x.status === 'sending' && x.lastError === 'unexpected_answer');
        if (odd_) {   // refused with a code that our connector does not know. The very same request with the very same key, as our server itself sends it again, says which
          const c = await p.charge(b), r = await raw('POST', 'refunds', { key: odd_.idemKey, body: { chargeId: c.chargeId, amount: odd_.amount, reason: REASON + odd_.id } });
          if (r.status !== 201) { t.found('refund_not_taken', said(r)); throw new Later(`Beam ยังไม่รับคำขอคืน (${said(r)}) อาจเพราะยอดใน Beam ไม่พอ ลองอีกครั้งหลังข้ออื่น`); } await p.hurry(); return null;
        } return s.length >= n && s.every((x) => x.status === 'succeeded' || x.stopReason) ? (say(s.every((x) => x.status === 'succeeded') ? '✓ คืนเงินแล้ว' : '! การคืนหยุดรอคน'), s) : null; }, { waiting: 'รอผลการคืนเงินจาก Beam', every: 4000, for: 30 * MIN }, t),
      async pay(l, how, { again = false } = {}) {
        const steps = []; const [no, name] = CARDS[how.card] ?? [];
        if (!again) steps.push('หน้าจ่ายของ Beam จะเปิดในเบราว์เซอร์'); else steps.push('ใช้หน้าจ่ายเดิม ถ้าปิดไปแล้ว เปิดลิงก์ข้างล่างอีกครั้ง');
        if (how.card) { steps.push(`เลือกจ่ายด้วยบัตร ${HOW[how.card] ? `เพื่อ${HOW[how.card]} ` : ''}ใช้บัตรทดลอง${name}`, `เลขบัตร ${no} · CVV 123 · วันหมดอายุเดือนไหนก็ได้ในปีหน้า · ชื่ออะไรก็ได้`); if (how.otp) steps.push(how.otp === 'right' ? 'หน้าถามรหัส: ใส่ 123456 แล้วกด Submit' : 'หน้าถามรหัส: ใส่ 000000 แล้วกด Submit (ตั้งใจใส่ผิด)'); }
        else { steps.push('เลือก QR พร้อมเพย์', how.promptpay ? 'ที่หน้า QR ให้หาปุ่มหรือลิงก์ไปหน้า Force Charge แล้วกด Mark as Succeeded' : how.scan === 2 ? 'เปิดลิงก์นี้อีกแท็บหนึ่ง แล้วเลือก QR พร้อมเพย์เหมือนกัน ให้มี 2 หน้าค้างไว้' : 'ไปให้ถึงหน้า Force Charge ที่มีปุ่ม Mark as Succeeded แต่ยังไม่ต้องกด และอย่าปิดหน้านั้น'); }
        say('', ...steps.map((x, i) => `  ${i + 1}. ${x}`), `  ลิงก์: ${l.url}`);
        if (pretend) { if (how.card) pretend.do({ linkId: l.linkId, card: how.card === 'otp' ? `otp_${how.otp}` : how.card }); else { for (let i = 0; i < Number(how.scan ?? 1); i++) pretend.do({ linkId: l.linkId, scan: true }); if (how.promptpay) pretend.do({ linkId: l.linkId, press: true }); } return; }
        const x = await ask(again ? '  กด Enter เมื่อพร้อม หรือพิมพ์ ข้าม: ' : '  กด Enter เพื่อเปิดหน้าจ่าย หรือพิมพ์ ข้าม: '); if (/^(ข้าม|skip|s)$/i.test(x)) throw new Skipped(); if (!again) open(l.url);
        if (how.scan) { const y = await ask('  เปิดค้างไว้แล้ว กด Enter (หรือพิมพ์ ข้าม): '); if (/^(ข้าม|skip|s)$/i.test(y)) throw new Skipped(); }
      },
      async press(l, n = 1) { say('', n > 1 ? '  กด Mark as Succeeded ทั้ง 2 หน้า ให้ติดกันที่สุด' : '  กลับไปที่หน้า Beam ที่ค้างไว้ แล้วกด Mark as Succeeded'); if (pretend) { for (let i = 0; i < n; i++) pretend.do({ linkId: l.linkId, press: true }); return; } const x = await ask('  กดแล้ว กด Enter (หรือพิมพ์ ข้าม): '); if (/^(ข้าม|skip|s)$/i.test(x)) throw new Skipped(); },
      /** the money left waiting is let in now, though the link is over → did it come in? */
      async late(l, why) { if (!mine.kept.pressed) { say('', `  ${why} มาดูว่ายังจ่ายได้ไหม`); await t.press(l); t.keep('pressed', Date.now()); } const end = Date.now() + (pretend ? 1500 : MIN); for (;;) { const { paid } = await beam.chargesOf({ linkId: l.linkId }); if (paid === 'yes') return true; if (Date.now() > end) return false; await pause(pretend ? 300 : 4000); } },
      gate: (path) => gate(path, t),
    };
    return t;
  }

  /* ---------- Beam's messages: a door of their own, and nothing else of this computer behind it ---------- */
  async function gate(path, t) {
    const heard = [], since = Date.now() - 1000; let refuse = 2, first = null;
    const door = createServer(async (req, res) => {
      const end = (n) => { res.writeHead(n); res.end(); }; if (req.method !== 'POST' || req.url !== path || Number(req.headers['content-length'] ?? 0) > 65_536) { req.resume(); end(404); return; }
      const parts = []; let size = 0; for await (const p of req) { size += p.length; if (size > 65_536) { end(413); return; } parts.push(p); } const body = Buffer.concat(parts), event = String(req.headers['x-beam-event'] ?? ''), hash = createHash('sha256').update(body).digest('hex'), at = Date.now();
      let when = null; try { const x = JSON.parse(body.toString('utf8')); when = Date.parse(x.updatedAt ?? x.createdAt ?? ''); } catch { /* not ours to read */ }
      const one = { event, hash, at, from: String(req.headers['cf-connecting-ip'] ?? ''), delay: Number.isFinite(when) ? Math.max(0, at - when) : null }; heard.push(one);
      /* the first message is refused twice, to see that it comes again, and when */
      if (event === 'charge.succeeded') first ??= hash; if (hash === first && refuse > 0) { refuse--; one.status = 503; end(503); return; }
      const r = await globalThis.fetch(`http://127.0.0.1:${ports.api}${path}`, { method: 'POST', body, headers: { 'content-type': 'application/json', 'x-beam-event': event, 'x-beam-signature': String(req.headers['x-beam-signature'] ?? '') } }).catch(() => ({ status: 502 })); one.status = r.status; end(r.status);
    });
    await new Promise((ok, no) => { door.on('error', no); door.listen(ports.gate, '127.0.0.1', ok); }); let way = null;
    const close = async () => { pretend?.hear(null); way?.close(); door.closeAllConnections(); await new Promise((ok) => { door.close(ok); }); };
    try {
      if (pretend) pretend.hear(`http://127.0.0.1:${ports.gate}${path}`);
      else {
        way = await tunnel(ports.gate); if (!way) { say('', 'ยังไม่มีโปรแกรมทำอุโมงค์ เปิด Terminal แล้วสั่ง:  brew install cloudflared', 'เสร็จแล้วเปิดใหม่ ข้อนี้ข้ามไปก่อนได้ ไม่กระทบข้ออื่น'); throw new Skipped(); }
        say('', 'อุโมงค์นี้เปิดให้เข้าได้ที่อยู่เดียว คือที่รับการแจ้งของ Beam และปิดเองเมื่อจบข้อนี้', '  1. เปิด playground-lighthouse.beamcheckout.com › Developers › Webhook Settings › Create Webhook', `  2. ช่อง Endpoint URL ใส่: ${way.url}${path}`, '  3. เลือก event ให้ครบทุกแบบในกลุ่ม charge, payment_link, refund และ transaction แล้วกด Save', '  4. เปิดรายการที่เพิ่งสร้าง แล้วคัดลอก HMAC Key');
        for (;;) { const x = tidy(await secret('  วาง HMAC Key แล้วกด Enter (ไม่ขึ้นบนจอ) หรือกด Enter เปล่าเพื่อข้าม: ')); if (!x) throw new Skipped(); if (!odd({ ...keys, webhookKey: x })) { keys = { ...keys, webhookKey: x }; saveKeys(keys, env); break; } say('  ✗ HMAC Key ไม่ครบ ลองคัดลอกใหม่'); }
      }
      const p = await t.place(); await p.start(keys);   // it reads the messages with this key from now on
    } catch (e) { await close(); throw e; }
    return { since, heard, close, gaps: () => { const l = heard.filter((h) => h.hash === first).map((h) => h.at); return l.slice(1).map((x, i) => x - l[i]); } };
  }

  /* ---------- all of them ---------- */
  const todo = CASES.filter((c) => (only ? only.includes(c.id) : (c.auto || !flag('auto')) && (!c.extra || flag('messages')) && state.cases[c.id]?.status !== 'done'));
  if (only) for (const c of todo) if (state.cases[c.id]?.status === 'done') delete state.cases[c.id];
  const people = todo.filter((c) => !c.auto), mins = (l) => l.reduce((n, c) => n + c.minutes, 0);
  say('', `เหลือ ${todo.length} กรณี · รันเอง ${todo.length - people.length} · ต้องมีคนกด ${people.length} (ราว ${mins(people)} นาที)`, 'ใช้บัตรทดลองและเงินทดลองเท่านั้น หยุดได้ทุกเมื่อด้วย Ctrl-C เปิดใหม่จะทำต่อจากเดิม');
  let stopped = false; const waits = [];
  /* those that waited for the others come once more at the end */
  const round = function* round() { let i = 0; for (const c of todo) yield [++i, c]; for (const c of waits.splice(0)) yield [i, c, true]; };
  try {
    for (const [i, c, last] of round()) {
      const mine = state.cases[c.id] ??= { kept: {} }, t = tools(c, mine);
      if (c.later?.(t)) { mine.status = 'later'; mine.why = 'เปิดอีกครั้งหลังจากนี้ 12 ชั่วโมง'; save(); continue; }
      say('', `── ${i}/${todo.length} ${last ? 'อีกครั้ง: ' : ''}${c.title}${c.auto ? '' : ` (ราว ${c.minutes} นาที)`} ──`);
      if (term.stopped) throw new Stopped(); if (last) await place?.hurry();
      try { await c.run(t); mine.status = 'done'; delete mine.why; say('✓ เสร็จ'); } catch (e) {
        if (e instanceof Stopped || term.stopped) throw new Stopped(); mine.status = e instanceof Skipped ? 'skipped' : 'failed'; mine.why = e instanceof Skipped ? null : e instanceof Late ? e.message : codeOf(e); if (e instanceof Later && !last) waits.push(c); say(e instanceof Skipped ? '– ข้าม เปิดใหม่เพื่อกลับมาทำได้' : `✗ ไม่จบ: ${mine.why} (เปิดใหม่เพื่อลองต่อ)`);
      }
      save();
    }
  } catch (e) { if (!(e instanceof Stopped)) throw e; stopped = true; say('', 'หยุดแล้ว เปิดใหม่จะทำต่อจากเดิม'); } finally { save(); if (place) { say('', 'กำลังปิดเซิร์ฟเวอร์ลอง…'); await place.close(); } }
  const made = report_(), money = made.rows.filter((r) => r.how === 'money').length;
  say(money ? `! มี ${money} เรื่องที่ต่างจากที่เดาและกระทบเงิน อยู่บนสุดของรายงาน` : 'ยังไม่พบเรื่องที่ต่างจากที่เดาแล้วกระทบเงิน', 'บอกฟรายเดย์ว่าลองแล้ว ฟรายเดย์อ่านรายงานเองได้');
  return { ok: !stopped && made.list.every((x) => x.status !== 'failed'), ...made };
}

/** a way in from the internet to one port here, for as long as this runs → { url, close }, or null without the program */
async function cloudflared(port) {
  const p = spawn('cloudflared', ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${port}`], { stdio: ['ignore', 'ignore', 'pipe'] });
  const url = await new Promise((ok) => { let text = ''; const timer = setTimeout(() => ok(null), 40_000); const end = (x) => { clearTimeout(timer); ok(x); }; p.on('error', () => end(null)); p.on('exit', () => end(null)); p.stderr.on('data', (d) => { text = (text + d).slice(-20_000); const m = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/.exec(text); if (m) end(m[0]); }); });
  if (!url) { p.kill(); return null; } return { url, close: () => p.kill() };
}

/** the rehearsal: a folder of its own, thrown away unless it is asked to be kept */
export async function rehearse({ args = [], env = process.env, term, ports }) {
  const { createPretend } = await import('./pretend.mjs'), pretend = await createPretend(), home = env.KICKRENT_HOME || mkdtempSync(join(tmpdir(), 'kickrent-beam-')), own = { ...env, KICKRENT_HOME: home };
  saveKeys(pretend.keys, own);
  try { return { home, ...await run({ args, env: own, term, ports, pretend }) }; } finally { await pretend.close(); if (!env.KICKRENT_HOME) rmSync(home, { recursive: true, force: true }); }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2), term = createTerminal(); let hit = false;
  for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => { if (hit && s === 'SIGINT') process.exit(130); hit = true; try { term.say('', 'กำลังหยุด…'); } catch { /* the window is gone */ } term.stop(); });
  try { const r = args.includes('--mock') ? await rehearse({ args, term, ports: { db: 55481, api: 8881, page: 8882, gate: 8883 } }) : await run({ args, term }); if (!r.ok) process.exitCode = 1; } catch (e) { term.say('', `ทำต่อไม่ได้: ${codeOf(e)}`, `เปิดใหม่จะทำต่อจากเดิม ถ้ายังไม่ได้ แจ้งฟรายเดย์`); process.exitCode = 1; } finally { term.close(); }
}
