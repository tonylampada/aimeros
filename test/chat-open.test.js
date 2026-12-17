// What a socket gets when it starts watching a chat (lib/chat-open.js): the whole chat, or what changed since the
// copy the page holds.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Transcript } = require('../lib/transcript');
const { opening, WHOLE } = require('../lib/chat-open');

const line = (o) => JSON.stringify(o) + '\n';
const said = (id, text) => line({ type: 'assistant', uuid: id, message: { content: [{ type: 'text', text }] } });
const asked = (id, text) => line({ type: 'user', uuid: id, message: { role: 'user', content: text } });
function transcript(text) {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'aimeros-')), 't.jsonl');
  fs.writeFileSync(file, text);
  const tr = new Transcript(file, 'claude-code');
  tr.poll();
  return { tr, file };
}
// An assistant line's items are <uuid>:<n>, one per block.
const ids = (r) => r.items.map((i) => i.id.split(':')[0]);

test('a page that holds nothing gets the whole chat, and the rev to come back with', () => {
  const { tr, file } = transcript(asked('u1', 'pack the crates') + said('a1', 'Packed 12.'));
  const r = opening(tr, file, 'run1', null);
  assert.equal(r.since, undefined);
  assert.deepEqual(ids(r), ['u1', 'a1']);
  assert.equal(r.rev, tr.rev);
});

test('a page that holds the chat gets only the items added since its rev', () => {
  const { tr, file } = transcript(asked('u1', 'pack the crates') + said('a1', 'Packed 12.'));
  const held = { boot: 'run1', path: file, rev: tr.rev };
  assert.deepEqual(opening(tr, file, 'run1', held), { since: held.rev, rev: held.rev, items: [] }, 'nothing new: no items');
  fs.appendFileSync(file, asked('u2', 'and the pallets?') + said('a2', 'Wrapped 3.'));
  tr.poll();
  const r = opening(tr, file, 'run1', held);
  assert.equal(r.since, held.rev);
  assert.deepEqual(ids(r), ['u2', 'a2']);
  assert.equal(r.rev, tr.rev);
});

test('an item the page holds that changed since comes again', () => {
  const { tr, file } = transcript(asked('u1', 'list the bay') + line({ type: 'assistant', uuid: 'a1', message: { content: [{ type: 'tool_use', id: 'tu1', name: 'Bash', input: { command: 'ls bay' } }] } }));
  const held = { boot: 'run1', path: file, rev: tr.rev };
  fs.appendFileSync(file, line({ type: 'user', uuid: 'u2', message: { content: [{ type: 'tool_result', tool_use_id: 'tu1', content: 'crate-7' }] } }));
  tr.poll();
  const r = opening(tr, file, 'run1', held);
  assert.equal(r.items.length, 1);
  assert.equal(r.items[0].role, 'tool');
  assert.equal(r.items[0].output, 'crate-7');
  assert.ok(r.items[0].rev > held.rev);
});

test('another run of the server, another transcript or a rev it never gave: the whole chat', () => {
  const { tr, file } = transcript(asked('u1', 'pack the crates') + said('a1', 'Packed 12.'));
  const whole = (held, f = file) => { const r = opening(tr, f, 'run2', held); assert.equal(r.since, undefined); assert.deepEqual(ids(r), ['u1', 'a1']); };
  whole({ boot: 'run1', path: file, rev: tr.rev }); // the server restarted: its revs count from zero again
  whole({ boot: 'run2', path: '/elsewhere/old.jsonl', rev: tr.rev }); // the terminal has a new session
  whole({ boot: 'run2', path: file, rev: tr.rev + 5 });
  whole({ boot: 'run2', path: file, rev: -1 });
  whole({ boot: 'run2', path: file, rev: '1' });
  whole({ boot: 'run2', path: file });
});

test('a terminal with no transcript: an empty chat, whatever the page holds', () => {
  assert.deepEqual(opening(null, null, 'run1', null), { rev: 0, items: [] });
  assert.deepEqual(opening(null, null, 'run1', { boot: 'run1', path: null, rev: 0 }), { rev: 0, items: [] });
});

test('more changed than a whole chat carries: the whole chat, its newest items', () => {
  const { tr, file } = transcript(asked('u0', 'count'));
  const held = { boot: 'run1', path: file, rev: tr.rev };
  let more = '';
  for (let n = 1; n <= WHOLE + 20; n++) more += said('a' + n, 'n' + n);
  fs.appendFileSync(file, more);
  tr.poll();
  const r = opening(tr, file, 'run1', held);
  assert.equal(r.since, undefined);
  assert.equal(r.items.length, WHOLE);
  assert.equal(r.items[WHOLE - 1].text, 'n' + (WHOLE + 20));
});

test('a transcript that was cut and read again from its start: a copy from before gets the whole chat', () => {
  const { tr, file } = transcript(asked('u1', 'pack the crates') + said('a1', 'Packed 12.') + said('a2', 'Sealed.'));
  const before = { boot: 'run1', path: file, rev: tr.rev };
  fs.writeFileSync(file, asked('u9', 'start over'));
  tr.poll();
  const r = opening(tr, file, 'run1', before);
  assert.equal(r.since, undefined, 'the page holds a1 and a2, which are gone');
  assert.deepEqual(ids(r), ['u9']);
  // A copy taken after the cut resumes as usual.
  const after = { boot: 'run1', path: file, rev: r.rev };
  fs.appendFileSync(file, said('a9', 'Fresh.'));
  tr.poll();
  const again = opening(tr, file, 'run1', after);
  assert.equal(again.since, after.rev);
  assert.deepEqual(ids(again), ['a9']);
});
