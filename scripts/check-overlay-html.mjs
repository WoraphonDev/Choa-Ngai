#!/usr/bin/env node
/* ตรวจทุกค่าที่ส่งเข้าหน้าต่างของ @gecko-ui-kit (modal, drawer, reader, confirm, toast, popover, hovercard) ในทั้ง 3 แอป
   ทั้ง 3 แอปเปิด strictHtml() (src/apps/shell.js): สตริงธรรมดาแสดงเป็นตัวอักษรเสมอ HTML เข้าได้ทาง html`` หรือ raw() เท่านั้น
   สคริปต์นี้หาค่าที่ยังเป็นสตริงธรรมดาแต่มี HTML อยู่ข้างใน (จะแสดงเป็นแท็กให้เห็น) หรือมี esc() (จะ escape ซ้ำ เช่น &amp;)
   ใช้: node scripts/check-overlay-html.mjs [ไฟล์หรือโฟลเดอร์ ...]   ไม่เจออะไร = ออกด้วย 0 */
import { parseAst } from 'rolldown/parseAst';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

import { fileURLToPath } from 'node:url';
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const args = process.argv.slice(2);
const roots = args.length ? args : ['src'];
const files = [];
const walk = (p) => { if (statSync(p).isDirectory()) { for (const f of readdirSync(p)) if (!f.startsWith('.') && f !== 'data') walk(join(p, f)); } else if (p.endsWith('.js')) files.push(p); };
roots.forEach((r) => walk(join(ROOT, r)));

/* which arguments of which call take HTML: an object's keys, or a position */
const OBJ = { modal: ['title', 'sub', 'body', 'foot'], drawer: ['title', 'sub', 'head', 'body', 'foot'], reader: ['title', 'sub', 'body', 'foot', 'footer'],
  confirm: ['title', 'body'], askReason: ['title', 'body'], askBox: ['title', 'body'],
  sheet: ['title', 'sub'] };   // admin ads.js / content.js: drawer with a meta line (title and sub go to the drawer as they are)
const POS = { toast: [0], popover: [1], hovercard: [1], hoverCard: [1], askWhy: [0, 1] };
const MARKUP = /<\/?[a-z][\w-]*[\s>/]|&(#\d+|#x[\da-f]+|[a-z]+);/i;
const ESC = new Set(['esc']);
/* calls that hand back HTML the app made itself (icons, kit pieces, page helpers) */
const HTMLISH = /^(icon|btn|tag|av|cell|card|chead|kpi|badge|empty|field|input|select|seg|chips|tabs|alert|scoreBox|shopMini|termsHTML|facList|planTerms|.*HTML|.*Html)$/;

const calleeName = (c) => (c.type === 'Identifier' ? c.name : c.type === 'MemberExpression' && !c.computed ? c.property.name : null);
const isTrusted = (n) => (n.type === 'CallExpression' && calleeName(n.callee) === 'raw') || (n.type === 'TaggedTemplateExpression' && calleeName(n.tag) === 'html');

/* what a value becomes once strictHtml is on: text (fine), safe (raw/html``, fine), or a problem */
function kind(n, src) {
  if (!n) return [];
  switch (n.type) {
    case 'Literal': return typeof n.value === 'string' && MARKUP.test(n.value) ? ['markup'] : [];
    case 'TemplateLiteral': {
      const out = n.quasis.some((q) => MARKUP.test(q.value.cooked ?? q.value.raw)) ? ['markup'] : [];
      for (const e of n.expressions) out.push(...inner(e, src));
      return out;
    }
    case 'ConditionalExpression': return [...kind(n.consequent, src), ...kind(n.alternate, src)];
    case 'LogicalExpression': return [...kind(n.left, src), ...kind(n.right, src)];
    case 'BinaryExpression': return n.operator === '+' ? [...kind(n.left, src), ...kind(n.right, src)] : [];
    case 'CallExpression': {
      if (isTrusted(n)) return [];
      const name = calleeName(n.callee);
      if (name === 'T' || name === 't' || name === 'translate') {
        const out = n.arguments[0] ? kind(n.arguments[0], src) : [];
        const vars = n.arguments[1];
        if (vars?.type === 'ObjectExpression') for (const p of vars.properties) if (p.value) out.push(...inner(p.value, src));
        return out;
      }
      if (ESC.has(name)) return ['esc'];
      if (name && HTMLISH.test(name)) return ['markup'];
      if (name === 'problem' || name === 'say' || name === 'String' || name === 'baht' || name === 'join') return [];
      return ['unknown'];
    }
    case 'TaggedTemplateExpression': return isTrusted(n) ? [] : ['unknown'];
    case 'Identifier': case 'MemberExpression': return ['unknown'];
    default: return [];
  }
}
/* a value inside a template or T() vars: esc() and HTML-making calls matter, plain values are text */
function inner(e, src) {
  if (isTrusted(e)) return ['markup'];   // raw()/html`` inside a plain template: the template itself must be html``
  if (e.type === 'CallExpression') {
    const name = calleeName(e.callee);
    if (ESC.has(name)) return ['esc'];
    if (name && HTMLISH.test(name)) return ['markup'];
    if (name === 'T' || name === 't') return kind(e, src);
    if (name === 'map' || name === 'join') return kind(e.callee.object ?? e, src).concat(e.arguments.flatMap((a) => (a.type === 'ArrowFunctionExpression' ? kind(a.body, src) : [])));
    return [];
  }
  if (e.type === 'TemplateLiteral' || e.type === 'ConditionalExpression' || e.type === 'LogicalExpression' || e.type === 'Literal') return kind(e, src);
  return [];
}

const problems = [];
for (const file of files) {
  const src = readFileSync(file, 'utf8');
  let ast;
  try { ast = parseAst(src, { sourceType: 'module' }); } catch (e) { problems.push({ file, line: 0, why: 'parse', text: e.message }); continue; }
  const lineOf = (pos) => src.slice(0, pos).split('\n').length;
  const report = (node, what, why) => { const kinds = [...new Set(why)]; if (kinds.length) problems.push({ file, line: lineOf(node.start), why: kinds.join('+'), text: `${what}: ${src.slice(node.start, Math.min(node.end, node.start + 140)).replace(/\s+/g, ' ')}` }); };
  (function visit(n) {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) { n.forEach(visit); return; }
    if (n.type === 'CallExpression') {
      const name = calleeName(n.callee);
      /* the options object itself, or each object a ternary / && picks between: askReason(off ? { … } : { … }) */
      const objects = (o) => (!o ? [] : o.type === 'ObjectExpression' ? [o] : o.type === 'ConditionalExpression' ? [...objects(o.consequent), ...objects(o.alternate)]
        : o.type === 'LogicalExpression' ? [...objects(o.left), ...objects(o.right)] : []);
      if (Object.hasOwn(OBJ, name ?? '')) for (const o of objects(n.arguments[0])) {
        for (const p of o.properties) {
          const key = p.key?.name ?? p.key?.value;
          if (p.type === 'Property' && OBJ[name].includes(key)) report(p.value, `${name} ${key}`, kind(p.value, src));
        }
      }
      /* a popover's content may be a function, popover(el, (close) => …): look at what it returns */
      const returned = (f) => (f.body.type !== 'BlockStatement' ? [f.body] : f.body.body.filter((st) => st.type === 'ReturnStatement' && st.argument).map((st) => st.argument));
      if (Object.hasOwn(POS, name ?? '')) for (const i of POS[name]) {
        const v = n.arguments[i]; if (!v) continue;
        const vals = v.type === 'ArrowFunctionExpression' || v.type === 'FunctionExpression' ? returned(v) : [v];
        for (const x of vals) report(x, `${name} #${i}`, kind(x, src));
      }
    }
    for (const k in n) if (k !== 'parent' && n[k] && typeof n[k] === 'object') visit(n[k]);
  })(ast);
}

for (const p of problems) console.log(`${relative(ROOT, p.file)}:${p.line}\t${p.why}\t${p.text}`);
console.log(`\n${problems.length} values to look at (markup = shows as tags, esc = escaped twice, unknown = check by hand)`);
process.exit(problems.some((p) => p.why !== 'unknown') ? 1 : 0);
