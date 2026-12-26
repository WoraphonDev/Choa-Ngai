/* The name a shop reads before the booking fee is paid (server/lib/guest-name.js): one first name, as its owner writes it */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { appIn } from '../lib/contact-mask.js';
import { firstNameOf } from '../lib/guest-name.js';

const all = (rows) => { for (const [name, shown, ...surnames] of rows) assert.equal(firstNameOf(name, surnames), shown, name); };

test('ordinary names stay as they are written', () => all([
  ["O'Brien Pat", "O'Brien"], ['Pat O’Brien', 'Pat', 'O’Brien'], ['Anne-Marie', 'Anne-Marie'], ['Anne-Marie Duval', 'Anne-Marie', 'Duval'], ['Nguyễn Văn A', 'Nguyễn'], ['王小明', '王小明'], ['ณัฐ', 'ณัฐ'],
  ['J.R. Smith', 'J.R.', 'Smith'], ['Zoë', 'Zoë'], ['Łukasz Nowak', 'Łukasz'], ['Мария Иванова', 'Мария'], ['José', 'José'], ['محمد علي', 'محمد'], ['김민준', '김민준'], ['さくら', 'さくら'], ['กิ๊ก (นิมมาน)', 'กิ๊ก'],
  ['ไลนา ใจดี', 'ไลนา'], ['ไลลา', 'ไลลา'], ['Lineker Gary', 'Lineker'], ['Line Hansen', 'Line', 'Hansen'], ['Wa-Ling Chan', 'Wa-Ling'], ['Igor', 'Igor'], ['Wayne', 'Wayne'], ['น.ส.สมหญิง ใจดี', 'น.ส.สมหญิง', 'ใจดี'], ['สมชายใจดี', 'สมชาย', 'ใจดี'],
]));
test('"surname, first name" shows the first name, and "Jr." is no name', () => all([
  ['Hollingsworth, John', 'John'], ['Hollingsworth, John', 'John', 'Hollingsworth'], ['HOLLINGSWORTH, John Paul', 'John'], ['Hollingsworth, Mr. John', 'John'], ['John Smith, Jr.', 'John', 'Smith'], ['王, 小明', '小明'],
]));
test('nothing that reaches the traveller is shown: the safe first name, or none', () => {
  all([['Somchai somchai@example.com', 'Somchai'], ['somchai@example.com Somchai', 'Somchai'], ['081-234-5678 สมชาย', 'สมชาย'], ['สมชาย 0812345678', 'สมชาย'], ['example.com/somchai Jo', 'Jo'], ['Somchai(ig:som.bike)', 'Somchai'],
    ['ไลน์somchai99 สมชาย', 'สมชาย'], ['ไลน์สมชาย มานี', 'มานี'], ['som.bike99', null], ['line_somchai99', null], ['Jo | line somchai', 'Jo'], ['Somchai LINE somchai', 'Somchai'], ['LINE somchai', 'LINE'], ['@somchai99', null], ['', null], [null, null]]);
  for (const name of ['somchai@example.com', 'LINE:somchai99 Jo', 'WhatsApp +66812345678', '0812345678', 'IG: somchai_99', 'Jo.somchai_99', 'ไอดี somchai99', 'https://example.com/x', '๐๘๑๒๓๔๕๖๗๘', 'ｓｏｍ＠example.com', 'telegram @somchai99', 'แอดไลน์ somchai.99'])
    assert.doesNotMatch(firstNameOf(name) ?? '', /somchai|\d|@|example|๐/i, name);
});
test('a chat app’s name is told from a name that only begins like one', () => {
  assert.deepEqual(['LINE', 'ไลน์', 'WhatsApp', 'ไอจี', 'ไลน์สมชาย', 'line-somchai', 'Lineker', 'ไลนา', 'ไลน่า', 'Wa-Ling', 'Wayne', 'สมชาย'].map(appIn), ['is', 'is', 'is', 'is', 'joined', 'joined', '', '', '', '', '', '']);
});
