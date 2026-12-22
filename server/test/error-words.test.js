/* Every error code the server can answer has words somewhere: in src/error-words.js, in the page that expects it, or it is
   listed here as one nobody reads. A new fail(…, 'code') without words fails this test. Reads files only. */
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { describe, it } from 'node:test';
import en from '../../src/i18n/en.js';
import partnerEn from '../../src/i18n/partner-en.js';
import { ERROR_CODES, errorText } from '../../src/error-words.js';

const root = new URL('../../', import.meta.url);
const files = (dir) => readdirSync(new URL(dir, root), { recursive: true }).map(String).filter((f) => f.endsWith('.js')).map((f) => `${dir}/${f}`);
const read = (f) => readFileSync(new URL(f, root), 'utf8');

/* answers to other machines, and to requests no page of ours makes */
const NOBODY = {
  stripe_event_invalid: 'Stripe', checkout_amount_mismatch: 'Stripe', booking_payment_state: 'Stripe', checkout_pending: 'Stripe',
  bad_json: 'a body that is not JSON', no_code: 'the test sign-in', city_or_shop: 'a search without either',
};

describe('words for the server\'s error codes', () => {
  it('each code has words, or is one nobody reads', () => {
    const pages = files('src').filter((f) => !f.includes('/i18n/')).map(read).join('\n'), missing = {};
    let seen = 0;
    for (const f of files('server').filter((x) => !x.includes('/test/'))) {
      for (const m of read(f).matchAll(/fail\(\s*(?:\d{3}|[^,()]+\?[^,]+)\s*,\s*'([a-z][a-z0-9_]{2,40})'/g)) {
        seen += 1;
        if (!ERROR_CODES.includes(m[1]) && !Object.hasOwn(NOBODY, m[1]) && !new RegExp(`\\b${m[1]}\\b`).test(pages)) (missing[m[1]] ||= []).push(f);
      }
    }
    assert.ok(seen > 200, `the pattern still finds them (${seen})`);
    assert.deepEqual(missing, {});
  });

  it('fills in the numbers the server sent, and has nothing to say about a code it does not know', () => {
    assert.equal(errorText({ code: 'too_many_bikes', body: { error: 'too_many_bikes', bikes: 2 } }), 'ย้ายได้ไม่เกินจำนวนรถในการจองเดิม (2 คัน)');
    for (const e of [undefined, null, {}, { code: 'http_500' }, { code: 'constructor' }]) assert.equal(errorText(e), null);
  });

  it('is in English too', () => {
    const src = read('src/error-words.js');
    const keys = [...src.matchAll(/T\('((?:[^'\\]|\\.)*)'/g)].map((m) => m[1].replace(/\\'/g, "'"));
    assert.ok(keys.length > 40);
    assert.deepEqual(keys.filter((k) => !en[k] && !partnerEn[k]), []);
    /* the same {names} in both */
    for (const k of keys) assert.deepEqual([...(en[k] || partnerEn[k]).matchAll(/\{\w+\}/g)].map(String).sort(), [...k.matchAll(/\{\w+\}/g)].map(String).sort(), k);
  });
});
