// Run the actual inbox and grouping rules without starting a node.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../../clients/web-ui/assets/talk.js'), 'utf8');
const talk = vm.runInNewContext(source + '\nTALK', {
  document: { addEventListener() {} },
  dayKey: seconds => Math.floor(seconds / 86400),
});

const spaces = [
  { id: 'group', title: 'На воде', last: { at: 2, text: 'Утром у причала' } },
  { id: 'one', title: 'Alice', dyad: true, last: { at: 3 } },
  { id: 'bot', title: 'Assistant', ai: true, dyad: true, last: { at: 4 } },
  { id: 'empty', title: 'Workshop' },
  { id: 'catalog', kind: 'directory' },
];
const pins = ['empty', 'absent', 'one'].map(terminal => ({ terminal }));
const ids = (filter, query = '') => talk.inbox(spaces, pins, filter, query, s => s.title).map(s => s.id);
assert.deepEqual(ids('all'), ['empty', 'one', 'bot', 'group', 'catalog']);
assert.deepEqual(ids('direct'), ['one']);
assert.deepEqual(ids('groups'), ['empty', 'group']);
assert.deepEqual(ids('groups', '  ПРИЧАЛА '), ['group']);
assert.deepEqual(ids('direct', 'причал'), []);
assert.deepEqual(ids('all', 'workshop'), ['empty']);
assert.equal(spaces[0].id, 'group', 'sorting Talk must not reorder other views');

const e = { author: 'alice', author_full: 'alice-long', produced_by: 'human', created_at: 86110 };
const next = patch => talk.grouped(e, { ...e, ...patch });
assert.equal(talk.grouped(null, e), false);
assert.equal(next({ created_at: 86200 }), true);
assert.equal(next({ created_at: 86400 }), false, 'midnight interrupts a photo strip');
assert.equal(next({ created_at: 86109 }), false);
assert.equal(next({ author_full: 'alice-other' }), false);
assert.equal(next({ produced_by: 'instrument' }), false);
assert.equal(next({ external: { address: 'remote' } }), false);
assert.equal(talk.grouped({ ...e, created_at: 85810 }, e), false, 'five minute pause');
assert.equal(talk.grouped({ ...e, created_at: 85811 }, e), true);
console.log('Talk inbox and conversation grouping passed');
