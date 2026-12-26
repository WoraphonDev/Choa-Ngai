/* What counts as typed and not saved, before the shop site is loaded again as another shop (รล-01) */
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { hasUnsaved, watchUnsaved } from './unsaved.js';

const on = {};
watchUnsaved({ addEventListener: (type, f) => { on[type] = f; } });
const made = [];
/* a field as the page has it: in: the box it stands in, save: the save button beside it */
const field = ({ tagName = 'INPUT', type = 'text', value = '', inBox = true, save = null } = {}) => {
  const box = { querySelector: () => save };
  const el = { tagName, type, value, defaultValue: value, isConnected: true, matches: () => true, closest: (q) => (q.includes('.gk-view') ? box : inBox ? box : null) };
  made.push(el); return el;
};
const type = (el, v) => { on.focusin({ target: el }); el.value = v; on.input({ target: el }); };
beforeEach(() => { made.splice(0).forEach((el) => { el.isConnected = false; }); assert.equal(hasUnsaved(), false); });

test('a field with another value than it had counts, until it is put back or the page draws its form again', () => {
  const el = field({ value: 'เดิม' });
  type(el, 'ใหม่'); assert.equal(hasUnsaved(), true);
  type(el, 'เดิม'); assert.equal(hasUnsaved(), false);
  type(el, 'ใหม่'); el.isConnected = false; assert.equal(hasUnsaved(), false);
});
test('a search and a field that saves itself do not count; an answer being written does', () => {
  type(field({ type: 'search' }), 'x'); type(field({ inBox: false }), 'x'); assert.equal(hasUnsaved(), false);
  type(field({ tagName: 'TEXTAREA', type: 'textarea', inBox: false }), 'กำลังตอบ'); assert.equal(hasUnsaved(), true);
});
test('a choice made with buttons counts by the save button beside it', () => {
  const save = { isConnected: true, disabled: false, contains: () => false }, b = field({ inBox: false, save }); made.push(save);
  on.click({ target: { closest: () => b } }); assert.equal(hasUnsaved(), true);
  save.disabled = true; assert.equal(hasUnsaved(), false, 'nothing to save after all');
});
