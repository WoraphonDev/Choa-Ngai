#!/usr/bin/env node
/* ตรวจ t() / T() ที่เขียนลง HTML ตรงๆ ในทั้ง 3 แอป
   t() คืนข้อความ ไม่ escape ตัวแปร เพราะปลายทางส่วนใหญ่ (หน้าต่าง, toast, ป้ายของ @gecko-ui-kit) แสดงข้อความเป็นตัวอักษรอยู่แล้ว
   ถ้า escape ในตัว t() ชื่อร้านอย่าง Mike's Bikes จะกลายเป็น Mike&#39;s Bikes ในที่เหล่านั้น
   แต่เมื่อ t() อยู่ใน HTML (template ที่มีแท็ก, innerHTML, ป้ายของ btn / card / field / empty / kpi / chead, หัวหน้า)
   ตัวแปรที่มาจากข้างนอก (ชื่อร้าน ชื่อคน ข้อความที่ร้านพิมพ์ เลขจากระบบของร้าน) ต้องผ่าน esc() ก่อน
   สคริปต์นี้หาจุดที่ยังไม่ผ่าน: ตัวแปรต้องเป็น esc(…), ตัวเลข/วันที่/เงินจากตัวจัดรูปแบบของเรา, คำของเราเอง (ค่าคงที่ตัวพิมพ์ใหญ่, t() ซ้อน)
   หรือชื่อค่าที่อยู่ใน NUMBERS ด้านล่าง
   ที่ตรวจไม่ได้: t() ที่เก็บใส่ตัวแปรหรือ return ออกจากฟังก์ชันก่อน แล้วค่อยไปลง HTML ที่อื่น (ที่นั่นต้อง esc() ทั้งข้อความ)
   ใช้: node scripts/check-t-html.mjs [ไฟล์หรือโฟลเดอร์ ...]   ไม่เจออะไร = ออกด้วย 0   (server/test/t-html.test.js รันให้ทุกครั้ง) */
import { parseAst } from 'rolldown/parseAst';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

/* kit builders whose argument is written as HTML (README of @gecko-ui-kit/components, "HTML options"); the others
   (tag, iconBtn, sw, select, listingCard…) escape their texts themselves, and the overlays show a plain string as text */
const HTML_ARGS = { btn: [0], field: [0, 2], empty: [1, 2, 3], chead: [0, 1, 2], kpi: [0, 2], insertAdjacentHTML: [1] };
const HTML_KEYS = { card: ['title', 'sub', 'right', 'body'], alert: ['title', 'body'] };
/* array steps a text passes through unchanged on its way into a template */
const LIST = new Set(['map', 'flatMap', 'filter', 'join', 'slice', 'concat']);

/* our own formatters: they hand back a number, a date, an amount or our own words, never what somebody typed */
const FORMAT = new Set(['baht', 'bahtExact', 'bahtSum', 'thb', 'money', 'dShort', 'dTime', 'thaiDay', 'thaiClock', 'thaiDate', 'dDMY', 'dDM', 'dLong', 'when', 'ago', 'date', 'period', 'pct',
  'daysText', 'bikesText', 'nearDay', 'dueText', 'rangeText', 'onDay', 'leftText', 'hours', 'kmText', 'icon', 'num', 'Number', 'daysLeft', 'nonrefPct', 'insurancePerDay']);
const METHODS = new Set(['toFixed', 'toLocaleString', 'toLocaleTimeString', 'toLocaleDateString', 'reduce']);
/* names in capitals are our own constants, except these, which hold what the API sent */
const DATA = new Set(['MODELS', 'CITIES', 'COMPANY']);
const CONST = /^[A-Z][A-Z0-9_]*$/;
/* markup the page built itself, with esc() around what came from outside: whoHTML, el.outerHTML */
const OURS = /(HTML|Html)$/;
/* values that are numbers, times (10:00), years or ids we make ourselves: nothing a person typed. A new name goes
   here only when that is true of it; otherwise the page wraps the value in esc() */
const NUMBERS = new Set(['n', 'i', 'slot', 'km', 'awayKm', 'minDays', 'days', 'groupMax', 'left', 'cancelHours', 'adults', 'children', 'childAges',
  'sold', 'seats', 'tank', 'upcoming', 'minAge', 'reviews', 'total', 'booked', 'units', 'daysToDue', 'bookingCount', 'freeFromDays', 'since',
  'pick', 'drop', 'open', 'close']);

const calleeName = (c) => (c.type === 'Identifier' ? c.name : c.type === 'MemberExpression' && !c.computed ? c.property.name : null);
const rootOf = (m) => { let x = m; while (x.type === 'MemberExpression' || x.type === 'ChainExpression') x = x.type === 'ChainExpression' ? x.expression : x.object; return x; };
const isT = (n) => n.type === 'CallExpression' && n.callee.type === 'Identifier' && (n.callee.name === 't' || n.callee.name === 'T');
/* a template with a tag in it, or one that fills an attribute: <b>${…}</b>, aria-label="${…}" */
const isHtml = (tpl) => { const s = tpl.quasis.map((q) => q.value.cooked ?? q.value.raw).join('\u0000'); return /<\/?[a-z]/i.test(s) || /[\w-]=["']\u0000/.test(s); };

/** can this variable hold markup somebody typed? false when it is escaped, a number, a date, or our own words */
function safe(e) {
  switch (e?.type) {
    case 'Literal': return true;
    case 'TemplateLiteral': return e.expressions.every(safe);
    case 'ConditionalExpression': return safe(e.consequent) && safe(e.alternate);
    case 'LogicalExpression': return safe(e.left) && safe(e.right);
    case 'BinaryExpression': return e.operator !== '+' || (safe(e.left) && safe(e.right));
    case 'UnaryExpression': case 'UpdateExpression': return true;
    case 'ParenthesizedExpression': case 'ChainExpression': return safe(e.expression);
    case 'TaggedTemplateExpression': return calleeName(e.tag) === 'html';
    case 'ArrayExpression': return e.elements.every((x) => x && safe(x));
    case 'CallExpression': {
      const name = calleeName(e.callee), member = e.callee.type === 'MemberExpression';
      if (name === 'esc' || name === 'raw') return true;
      if (isT(e)) return varsOf(e).every(safe);   // our own words; its variables count like any other
      if (member && e.callee.object.type === 'Identifier' && e.callee.object.name === 'Math') return true;
      if (member && METHODS.has(name)) return true;
      if (member && (name === 'join' || name === 'filter' || name === 'slice' || name === 'toLowerCase' || name === 'toUpperCase' || name === 'trim')) return safe(e.callee.object);
      if (member && (name === 'map' || name === 'flatMap')) { const f = e.arguments[0]; return f?.type === 'ArrowFunctionExpression' && f.body.type !== 'BlockStatement' && safe(f.body); }
      return !member && FORMAT.has(name);
    }
    case 'Identifier': return (CONST.test(e.name) && !DATA.has(e.name)) || NUMBERS.has(e.name) || OURS.test(e.name);
    case 'MemberExpression': {
      if (e.computed) return e.property.type === 'Literal' && typeof e.property.value === 'number' ? safe(e.object) : CONST.test(rootOf(e).name ?? '') && !DATA.has(rootOf(e).name);
      if (e.property.name === 'length' || e.property.name === 'size' || OURS.test(e.property.name)) return true;
      const root = rootOf(e);
      if (root.type === 'Identifier' && CONST.test(root.name) && !DATA.has(root.name)) return true;
      return NUMBERS.has(e.property.name);
    }
    default: return false;
  }
}
/* the values a t() call fills in; a spread or a whole object handed over cannot be read here, so it counts as unknown */
function varsOf(call) {
  const v = call.arguments[1];
  if (!v) return [];
  if (v.type !== 'ObjectExpression') return [v];
  return v.properties.map((p) => (p.type === 'Property' ? p.value : p));
}

/** every t() call in `src` that is written into HTML with a variable that may hold what somebody typed */
export function check(src, file = '') {
  const ast = parseAst(src, { sourceType: 'module' });
  const up = new Map();
  const calls = [];
  (function visit(n, parent) {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) { n.forEach((x) => visit(x, parent)); return; }
    if (typeof n.type === 'string') { up.set(n, parent); if (isT(n) && n.arguments[1]) calls.push(n); parent = n; }
    for (const k in n) if (n[k] && typeof n[k] === 'object') visit(n[k], parent);
  })(ast, null);

  /* where the call's text goes: the name of the HTML place, or null (a text place, or one this script cannot follow) */
  const place = (call) => {
    let n = call, p = up.get(n);
    for (; p; n = p, p = up.get(p)) {
      switch (p.type) {
        case 'TemplateLiteral': if (isHtml(p)) return 'template'; break;
        case 'ConditionalExpression': if (p.test === n) return null; break;
        case 'BinaryExpression': if (p.operator !== '+') return null; break;
        case 'LogicalExpression': case 'ParenthesizedExpression': case 'ArrayExpression': case 'SpreadElement': case 'ChainExpression': break;
        case 'ArrowFunctionExpression': {   // list.map((x) => t(…)).join(', ')
          const c = up.get(p);
          if (p.body !== n || c?.type !== 'CallExpression' || !LIST.has(calleeName(c.callee)) || !c.arguments.includes(p)) return null;
          p = c; break;
        }
        case 'MemberExpression': {          // [t(…), …].filter(Boolean).join(' · ')
          const c = up.get(p);
          if (p.object !== n || c?.type !== 'CallExpression' || c.callee !== p || !LIST.has(calleeName(p))) return null;
          p = c; break;
        }
        case 'CallExpression': {
          const name = calleeName(p.callee), i = p.arguments.indexOf(n);
          return i >= 0 && HTML_ARGS[name]?.includes(i) ? `${name}()` : null;   // esc(t(…)) and the kit's text options end here
        }
        case 'Property': {
          const o = up.get(p), c = o && up.get(o), key = p.key?.name ?? p.key?.value;
          if (p.value !== n || o?.type !== 'ObjectExpression') return null;
          if (c?.type === 'CallExpression' && c.arguments.includes(o) && HTML_KEYS[calleeName(c.callee)]?.includes(key)) return `${calleeName(c.callee)} ${key}`;
          /* a page's head { eyebrow, title, sub }: the shell writes eyebrow and sub as HTML, the title as text */
          if ((key === 'sub' || key === 'eyebrow') && o.properties.some((x) => (x.key?.name ?? x.key?.value) === 'eyebrow')) return `page head ${key}`;
          return null;
        }
        case 'AssignmentExpression':
          return p.right === n && p.left.type === 'MemberExpression' && /^(inner|outer)HTML$/.test(p.left.property?.name ?? '') ? p.left.property.name : null;
        default: return null;
      }
    }
    return null;
  };

  const lineOf = (pos) => src.slice(0, pos).split('\n').length;
  const out = [];
  for (const call of calls) {
    const where = place(call);
    if (!where) continue;
    const v = call.arguments[1];
    const bad = v.type !== 'ObjectExpression' ? [src.slice(v.start, v.end)]
      : v.properties.filter((p) => !safe(p.type === 'Property' ? p.value : p)).map((p) => src.slice(p.start, p.end).replace(/\s+/g, ' '));
    if (bad.length) out.push({ file, line: lineOf(call.start), where, vars: bad, text: src.slice(call.start, Math.min(call.end, call.start + 120)).replace(/\s+/g, ' ') });
  }
  return out;
}

/** the same over files and folders under the project (src by default; the dictionaries hold no code) */
export function checkAll(roots = ['src']) {
  const files = [];
  const walk = (p) => { if (statSync(p).isDirectory()) { for (const f of readdirSync(p)) if (!f.startsWith('.') && f !== 'i18n') walk(join(p, f)); } else if (p.endsWith('.js') && !p.endsWith('.test.js')) files.push(p); };
  roots.forEach((r) => walk(join(ROOT, r)));
  return files.flatMap((f) => check(readFileSync(f, 'utf8'), relative(ROOT, f)));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const problems = checkAll(args.length ? args : undefined);
  for (const p of problems) console.log(`${p.file}:${p.line}\t${p.where}\t${p.vars.join(' | ')}\n\t${p.text}`);
  console.log(`\n${problems.length} t() calls put a value into HTML without esc()`);
  process.exit(problems.length ? 1 : 0);
}
