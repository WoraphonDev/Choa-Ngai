/* A page at an address with a part of its own ('calendar/:id') finds that part in route.params: the router leaves `sub` empty for it. One that looks
   anywhere else never sees it, and says nothing. Read from the source of the three sites: every such address, its page, and the functions the page uses. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (url) => readFileSync(url, 'utf8').replace(/(^|[\s({,;])\/\*[\s\S]*?\*\//gm, '$1').replace(/(^|\s)\/\/.*$/gm, '$1');   // the code, without what the comments say; the /* in 'partner/*' starts none
const escaped = (s) => s.replace(/\$/g, '\\$');
/** what is written at the top of a file under this name, to its end */
const block = (code, start) => { if (start < 0) return ''; const rest = code.slice(start), first = rest.split('\n', 1)[0]; if (/;\s*$/.test(first)) return first; const end = rest.search(/\n[})\]].*/); return end < 0 ? rest : rest.slice(0, end + 2); };
const named = (code, name) => block(code, code.search(new RegExp(`^(export )?(default )?(async )?(const|let|function) ${escaped(name)}\\b`, 'm')));
/** and with it the functions of that file it uses, and theirs */
const withHelpers = (code, text) => { const seen = new Set(); let all = text; for (let from = text; from;) { let more = ''; for (const [name] of from.matchAll(/[A-Za-z_$][\w$]*/g)) if (!seen.has(name)) { seen.add(name); more += named(code, name); } all += more; from = more; } return all; };
/** where a name used in this file comes from: { url, name } ('default' for the file's own), or null */
const imported = (code, url, name) => { for (const [, whole, path] of code.matchAll(/^import ([^;]*?) from '(\.[^']+)';/gm)) { if (whole.split(/[,{]/)[0].trim() === name) return { url: new URL(path, url), name: 'default' }; if (/\{([^}]*)\}/.exec(whole)?.[1].split(',').some((x) => x.trim() === name)) return { url: new URL(path, url), name }; } return null; };
const sourceOf = (url, name) => {
  const code = read(url); let text = name === 'default' ? block(code, code.search(/^export default /m)) : named(code, name);
  const same = /^export default (\w+);/.exec(text); if (same) text = named(code, same[1]);
  const made = /^(?:export )?const \w+ = (\w+)\(/.exec(text) ?? new RegExp(`\\b${escaped(name)} = (\\w+)\\(`).exec(code), from = made && imported(code, url, made[1]);   // booking = bookingPage({ … }), which is in a file of its own
  return from ? sourceOf(from.url, from.name) : withHelpers(code, text);
};

test('every address with a :part in it opens a page that reads that part from route.params', () => {
  const wrong = [], count = {};
  for (const site of ['customer', 'partner', 'admin']) {
    const url = new URL(`./apps/${site}/main.js`, import.meta.url), code = read(url), keys = [...code.matchAll(/'([\w/-]*:\w[\w/:*-]*)':\s*([^,\n]+)/g)]; count[site] = keys.length;
    for (const [, key, value] of keys) {
      const [, page, member] = /^page\((\w+)(?:\.(\w+))?/.exec(value) ?? [], from = page && imported(code, url, page), text = !from ? '' : sourceOf(from.url, member ?? from.name);
      for (const [, part] of key.matchAll(/:(\w+)/g)) if (!new RegExp(`params\\??\\.${part}\\b`).test(text)) wrong.push(`${site}: ${key} (${part})`);
    }
  }
  assert.deepEqual(wrong, []); assert.ok(count.customer >= 13 && count.partner >= 2 && count.admin >= 2, JSON.stringify(count));
});
