// The Slack plugin's Markdown (plugins/slack/lib/markdown.js): the words of a draft made the rich_text block
// chat.postMessage takes, and the same words in Slack's mrkdwn for `text`. Every block here is also held to
// Slack's reference by the stand-in's own check (test/fixtures/slack/fake-slack.js, badBlocks). No network.
const test = require('node:test');
const assert = require('node:assert');
const { toSlack } = require('../plugins/slack/lib/markdown');
const { badBlocks } = require('./fixtures/slack/fake-slack.js');

// The elements of the one rich_text block these words make, checked against Slack's reference on the way.
const els = (md) => {
  const m = toSlack(md);
  assert.deepStrictEqual([m.blocks.length, m.blocks[0].type, badBlocks(JSON.stringify(m.blocks))], [1, 'rich_text', null], md);
  return m.blocks[0].elements;
};
// The elements of a line of words.
const line = (md) => { const e = els(md); assert.deepStrictEqual([e.length, e[0].type], [1, 'rich_text_section'], md); return e[0].elements; };
const text = (t, ...style) => ({ type: 'text', text: t, ...(style.length ? { style: Object.fromEntries(style.map((k) => [k, true])) } : {}) });
const section = (...elements) => ({ type: 'rich_text_section', elements });

const EOD = `🏡 EOD

* 🤖 devbot: went after the quality of what the bots hand us to review
  * the [reviewer guides](https://github.com/acme/x/blob/main/guide.md) they attach to PRs were walls of text ([example](https://example.com/s/abc))
  * bots were testing UI changes on pages with made-up data
* 🔧 rfslot: I have a WIP ([rfslot#159](https://github.com/acme/rfslot/pull/159)) that runs it there
* 👀 code reviews`;

test('a daily update: a line, a list, a sub-list under its first item, named links', () => {
  const m = toSlack(EOD), e = els(EOD);
  assert.strictEqual(m.rich, true);
  assert.deepStrictEqual(e.map((x) => [x.type, x.style, x.indent, x.elements.length]), [
    ['rich_text_section', undefined, undefined, 1],
    ['rich_text_list', 'bullet', 0, 1],
    ['rich_text_list', 'bullet', 1, 2],
    ['rich_text_list', 'bullet', 0, 2],
  ], 'the sub-items are a list of their own, one level in, between the two parts of the list they are under');
  assert.deepStrictEqual(e[0], section(text('🏡 EOD\n\n')), 'the empty line after the title stays');
  assert.deepStrictEqual(e[1].elements, [section(text('🤖 devbot: went after the quality of what the bots hand us to review'))]);
  assert.deepStrictEqual(e[2].elements[0], section(
    text('the '), { type: 'link', url: 'https://github.com/acme/x/blob/main/guide.md', text: 'reviewer guides' },
    text(' they attach to PRs were walls of text ('), { type: 'link', url: 'https://example.com/s/abc', text: 'example' }, text(')'),
  ));
  assert.deepStrictEqual(e[2].elements[1], section(text('bots were testing UI changes on pages with made-up data')));
  assert.deepStrictEqual(e[3].elements, [
    section(text('🔧 rfslot: I have a WIP ('), { type: 'link', url: 'https://github.com/acme/rfslot/pull/159', text: 'rfslot#159' }, text(') that runs it there')),
    section(text('👀 code reviews')),
  ]);
  // No mark of Markdown is left in what Slack shows.
  assert.doesNotMatch(JSON.stringify(m.blocks), /\* |\]\(|\[reviewer/);
  // And the same for a notification: Slack's mrkdwn, a sub-item set in under its item.
  assert.strictEqual(m.text, [
    '🏡 EOD', '',
    '• 🤖 devbot: went after the quality of what the bots hand us to review',
    '    ◦ the <https://github.com/acme/x/blob/main/guide.md|reviewer guides> they attach to PRs were walls of text (<https://example.com/s/abc|example>)',
    '    ◦ bots were testing UI changes on pages with made-up data',
    '• 🔧 rfslot: I have a WIP (<https://github.com/acme/rfslot/pull/159|rfslot#159>) that runs it there',
    '• 👀 code reviews',
  ].join('\n'));
});

test('words with no Markdown in them are not formatted: they go as they were typed', () => {
  for (const plain of [
    'Rolling back now. Will report in 10 min. 🙏',
    'two lines\nand a third\n\nand a paragraph',
    'a < b & c > d, <!channel> <@U0INES> <https://x.example|not a link> &amp;',
    'see https://runbooks.example/courier/timeouts, then (https://x.example/a?b=1&c=2).',
    'Shipping v2.4.3 at noon. :acme-ship: :+1::skin-tone-3: :tada::rocket:',
    'snake_case_name, 2 * 3 * 4 = 24, 5*3*2, a_b_c, ~/.config and ~ 5 min, at 10:30:45, std::vector::iterator, C:\\Users\\robin',
    '#deploys is #1, 100% sure; 3 > 2; a - b; 1.5 or 2.0; (1) first',
    '@here and @channel, robin@acme.example, [not a link] (https://x.example) and [nor this](not-an-address)',
    '   kept as typed, with  two  spaces',
  ]) {
    const m = toSlack(plain);
    assert.strictEqual(m.rich, false, plain);
    assert.strictEqual(badBlocks(JSON.stringify(m.blocks)), null, plain);
  }
  assert.deepStrictEqual(toSlack(''), { rich: false, blocks: [], text: '', users: [], groups: [], notes: [] });
  assert.deepStrictEqual(toSlack(' \n\n '), { rich: false, blocks: [], text: '', users: [], groups: [], notes: [] });
  assert.deepStrictEqual(toSlack(null), { rich: false, blocks: [], text: '', users: [], groups: [], notes: [] });
  // What they would be as blocks says the same: text, an address as a link with no name, an emoji by its name.
  assert.deepStrictEqual(line('see https://x.example/a_b. :tada: ok'), [text('see '), { type: 'link', url: 'https://x.example/a_b' }, text('. '), { type: 'emoji', name: 'tada' }, text(' ok')]);
});

test('bold, italic, strike and code, alone and together; a mark counts only at the edge of a word', () => {
  assert.deepStrictEqual(line('**bold** *italic* _italic_ ~~strike~~ ~strike~ `code` __bold__ ***both***'), [
    text('bold', 'bold'), text(' '), text('italic', 'italic'), text(' '), text('italic', 'italic'), text(' '), text('strike', 'strike'), text(' '), text('strike', 'strike'), text(' '),
    text('code', 'code'), text(' '), text('bold', 'bold'), text(' '), text('both', 'bold', 'italic'),
  ]);
  assert.deepStrictEqual(line('**bold with _italic_ and `code` inside** then ~~**gone**~~'), [
    text('bold with ', 'bold'), text('italic', 'bold', 'italic'), text(' and ', 'bold'), text('code', 'bold', 'code'), text(' inside', 'bold'), text(' then '), text('gone', 'bold', 'strike'),
  ]);
  assert.deepStrictEqual(line('(**x**), "*y*"; _snake_case_ and **2 * 3**'), [text('('), text('x', 'bold'), text('), "'), text('y', 'italic'), text('"; '), text('snake_case', 'italic'), text(' and '), text('2 * 3', 'bold')]);
  // Inside code nothing is a mark, and an address stays an address.
  assert.deepStrictEqual(line('run `rm -rf **build** <dir> https://x.example` now'), [text('run '), text('rm -rf **build** <dir> https://x.example', 'code'), text(' now')]);
  // A mark that opens and never closes, or stands apart from the words, is text.
  for (const t of ['**not closed', 'a ** b ** c', 'x*y*z', '_ spaced _', 'file_name_v2 and __init', '~ 5 ~ 6']) assert.strictEqual(toSlack(t).rich, false, t);
});

test('a link: its label is what shows, formatting in the label stays, an address on its own is a link too', () => {
  assert.deepStrictEqual(line('[the runbook](https://runbooks.example/courier)'), [{ type: 'link', url: 'https://runbooks.example/courier', text: 'the runbook' }]);
  assert.deepStrictEqual(line('**[PR 482](https://github.com/kestrel-labs/courier/pull/482)** and [a *new* one](https://x.example/a_(b)?c=1&d=2)'), [
    { type: 'link', url: 'https://github.com/kestrel-labs/courier/pull/482', text: 'PR 482', style: { bold: true } }, text(' and '),
    { type: 'link', url: 'https://x.example/a_(b)?c=1&d=2', text: 'a ' }, { type: 'link', url: 'https://x.example/a_(b)?c=1&d=2', text: 'new', style: { italic: true } }, { type: 'link', url: 'https://x.example/a_(b)?c=1&d=2', text: ' one' },
  ]);
  // A link takes no code style: the label is linked, as plain words.
  assert.deepStrictEqual(line('[`rfslot#159`](https://github.com/acme/rfslot/pull/159) [mail](mailto:robin@acme.example)'), [{ type: 'link', url: 'https://github.com/acme/rfslot/pull/159', text: 'rfslot#159' }, text(' '), { type: 'link', url: 'mailto:robin@acme.example', text: 'mail' }]);
  assert.deepStrictEqual(line('**see https://x.example/a.** (https://y.example/b)'), [text('see ', 'bold'), { type: 'link', url: 'https://x.example/a', style: { bold: true } }, text('.', 'bold'), text(' ('), { type: 'link', url: 'https://y.example/b' }, text(')')]);
  // Only an address of the web or of mail is one: anything else stays as it was typed.
  for (const t of ['[x](javascript:alert(1))', '[x](/relative)', '[x](file:///etc/passwd)', '[x]()']) assert.strictEqual(toSlack(t).rich, false, t);
  assert.strictEqual(toSlack('[the runbook](https://runbooks.example/courier?a=1&b=2)').text, '<https://runbooks.example/courier?a=1&amp;b=2|the runbook>');
});

test('lists: bullets and numbers, sub-lists by two spaces, four, or a tab; a numbered list goes on after its sub-list', () => {
  const shape = (md) => els(md).map((x) => (x.type === 'rich_text_list' ? [x.style, x.indent, x.offset || 0, x.elements.map((i) => i.elements.map((e) => e.text).join(''))] : x.type));
  for (const pad of ['  ', '    ', '\t', '   ']) {
    assert.deepStrictEqual(shape(`- a\n${pad}- a1\n${pad}- a2\n${pad}${pad}- deep\n- b`), [['bullet', 0, 0, ['a']], ['bullet', 1, 0, ['a1', 'a2']], ['bullet', 2, 0, ['deep']], ['bullet', 0, 0, ['b']]], JSON.stringify(pad));
  }
  assert.deepStrictEqual(shape('* a\n+ b\n- c'), [['bullet', 0, 0, ['a', 'b', 'c']]], 'any of the three marks');
  assert.deepStrictEqual(shape('1. one\n2. two\n   - under two\n   - again\n3. three\n4. four'), [['ordered', 0, 0, ['one', 'two']], ['bullet', 1, 0, ['under two', 'again']], ['ordered', 0, 2, ['three', 'four']]], 'three is still three');
  assert.deepStrictEqual(shape('3) c\n4) d'), [['ordered', 0, 2, ['c', 'd']]], 'it starts where its first number says');
  assert.deepStrictEqual(shape('- a\n  1. x\n  2. y\n- b\n  1. z'), [['bullet', 0, 0, ['a']], ['ordered', 1, 0, ['x', 'y']], ['bullet', 0, 0, ['b']], ['ordered', 1, 0, ['z']]], 'a sub-list counts from one under each item');
  assert.deepStrictEqual(shape('- a\n\n- b\n\n  - b1\n\nafter'), [['bullet', 0, 0, ['a', 'b']], ['bullet', 1, 0, ['b1']], 'rich_text_section'], 'an empty line between items leaves one list');
  assert.deepStrictEqual(shape('- a\n - b\n- c'), [['bullet', 0, 0, ['a', 'b', 'c']]], 'one column is not a sub-list');
  assert.deepStrictEqual(shape(`- 0\n${Array.from({ length: 12 }, (_, i) => `${'  '.repeat(i + 1)}- ${i + 1}`).join('\n')}`).map((x) => x[1]), [0, 1, 2, 3, 4, 5, 6, 7, 8], 'no deeper than eight levels in');
  // An item's words are formatted like any, and the lines set in under it are its own.
  assert.deepStrictEqual(els('- **done**: [it](https://x.example) :tada:\n  and more\n- next')[0].elements, [
    section(text('done', 'bold'), text(': '), { type: 'link', url: 'https://x.example', text: 'it' }, text(' '), { type: 'emoji', name: 'tada' }, text('\nand more')),
    section(text('next')),
  ]);
  // What is no list: a mark with nothing after it, a number with no space, a dash in a sentence.
  for (const t of ['-', '* ', '1.5 is more', '1.', 'a - b', '-5 degrees', '2026. A year.']) assert.strictEqual(toSlack(t).rich, false, t);
  assert.strictEqual(toSlack('1. one\n   - a\n     - deep\n2. two').text, '1. one\n    ◦ a\n        ▪︎ deep\n2. two');
});

test('a quote, a block of code, and the words around them', () => {
  assert.deepStrictEqual(els('He said:\n> retries exhausted\n> after **5** attempts\n\nso we wait'), [
    section(text('He said:\n')),
    { type: 'rich_text_quote', elements: [text('retries exhausted\nafter '), text('5', 'bold'), text(' attempts')] },
    section(text('\nso we wait')),
  ]);
  assert.deepStrictEqual(els('>one\n>\n> > three'), [{ type: 'rich_text_quote', elements: [text('one\n\nthree')] }]);
  assert.deepStrictEqual(els('The log:\n```js\nif (a < b && c) {\n  **not bold** <@U0INES>\n}\n```\nthat is all'), [
    section(text('The log:\n')),
    { type: 'rich_text_preformatted', elements: [text('if (a < b && c) {\n  **not bold** <@U0INES>\n}')] },
    section(text('that is all')),
  ]);
  assert.deepStrictEqual(els('- item\n  ```\n  set in\n    more\n  ```\n- next').map((x) => x.type), ['rich_text_list', 'rich_text_preformatted', 'rich_text_list'], 'code under an item stands on its own');
  assert.deepStrictEqual(els('- item\n  ```\n  set in\n    more\n  ```')[1].elements, [text('set in\n  more')], 'without the indentation of its fence');
  // Code that is never closed, or has nothing in it, is text.
  for (const t of ['```\nnot closed', '```\n```', '> ']) assert.strictEqual(toSlack(t).rich, false, t);
  assert.strictEqual(toSlack('> a < b\n> c\n```\nx > y\n```\nend').text, '&gt; a &lt; b\n&gt; c\n```\nx &gt; y\n```\nend');
});

test('what Slack reads as markup is only text: nobody is named, nothing is escaped twice', () => {
  // In a block the words are themselves; in `text` they are escaped, as Slack asks.
  const m = toSlack('**heads up** <!channel> <@U0INES> <#C0GEN> a < b & c > d &amp; <https://evil.example|click>');
  assert.deepStrictEqual(m.blocks[0].elements, [section(text('heads up', 'bold'), text(' <!channel> <@U0INES> <#C0GEN> a < b & c > d &amp; <'), { type: 'link', url: 'https://evil.example|click' }, text('>'))]);
  assert.strictEqual(m.text, '*heads up* &lt;!channel&gt; &lt;@U0INES&gt; &lt;#C0GEN&gt; a &lt; b &amp; c &gt; d &amp;amp; &lt;<https://evil.example|click>&gt;');
  // Nothing these words can say becomes a mention: the only elements are text, link and emoji.
  const kinds = new Set();
  const walk = (e) => { if (e.type) kinds.add(e.type); (e.elements || []).forEach(walk); };
  for (const t of [EOD, '- <@U0INES> <!here>\n> <!everyone>\n```\n<!channel>\n```\n@channel **@here** [<@U0INES>](https://x.example)']) toSlack(t).blocks.forEach(walk);
  assert.deepStrictEqual([...kinds].sort(), ['link', 'rich_text', 'rich_text_list', 'rich_text_preformatted', 'rich_text_quote', 'rich_text_section', 'text']);
  // A mark kept as it is with a backslash: the mark shows, the backslash does not.
  assert.deepStrictEqual(line('\\*not italic\\* and \\[no](link) 1\\. no list \\\\'), [text('*not italic* and [no](link) 1. no list \\')]);
  assert.strictEqual(toSlack('\\*not italic\\*').rich, true, 'so it goes as a block: as text Slack would make it bold');
  assert.strictEqual(toSlack('\\*not italic\\*').text, '*not italic*');
});

test('emoji: a :shortcode: is an emoji by its name, with its tone; what only looks like one is text', () => {
  assert.deepStrictEqual(line('**done** :pr-merged: :+1::skin-tone-3: :tada::rocket: :100:'), [
    text('done', 'bold'), text(' '), { type: 'emoji', name: 'pr-merged' }, text(' '), { type: 'emoji', name: '+1::skin-tone-3' }, text(' '), { type: 'emoji', name: 'tada' }, { type: 'emoji', name: 'rocket' }, text(' '), { type: 'emoji', name: '100' },
  ]);
  assert.deepStrictEqual(line('**at** 10:30:45, :30: and a:b:c, std::vector::iterator'), [text('at', 'bold'), text(' 10:30:45, :30: and a:b:c, std::vector::iterator')]);
  assert.strictEqual(toSlack('**done** :pr-merged: :+1::skin-tone-3:').text, '*done* :pr-merged: :+1::skin-tone-3:');
});

test('the lines of a message stay where they were: empty lines before and after a list, none added', () => {
  assert.deepStrictEqual(els('**Title**\n- a\n- b\ndone'), [section(text('Title', 'bold'), text('\n')), { type: 'rich_text_list', style: 'bullet', indent: 0, elements: [section(text('a')), section(text('b'))] }, section(text('done'))]);
  assert.deepStrictEqual(els('Title\n\n\n- a\n\n\ndone\n\n').map((x) => (x.type === 'rich_text_section' ? x.elements[0].text : x.type)), ['Title\n\n\n', 'rich_text_list', '\n\ndone']);
  assert.deepStrictEqual(els('\n\n  - a\r\n  - b\r\n'), [{ type: 'rich_text_list', style: 'bullet', indent: 0, elements: [section(text('a')), section(text('b'))] }], 'empty lines at either end are not the message\'s');
  assert.strictEqual(toSlack('Title\n\n- a\n\ndone').text, 'Title\n\n• a\n\ndone');
  // As long as a draft may be: it is one block, and it is made at once.
  const long = Array.from({ length: 400 }, (_, i) => `- item ${i} with **bold** and [a link](https://x.example/${i})`).join('\n');
  const t0 = Date.now(), m = toSlack(long);
  assert.deepStrictEqual([m.blocks.length, m.blocks[0].elements.length, m.blocks[0].elements[0].elements.length, badBlocks(JSON.stringify(m.blocks))], [1, 1, 400, null]);
  toSlack(`${'**a '.repeat(3000)}\n${'_'.repeat(6000)}\n${'[x]('.repeat(3000)}`);
  assert.ok(Date.now() - t0 < 2000, 'no pattern runs away on words that only look like Markdown');
});

test('a person is named by @name, by handle, by first name when it is one person\'s, by id; the rest stays text and is told', () => {
  const people = [{ id: 'U0CAIO', names: ['Caio', 'Caio Souza', 'caio.s'] }, { id: 'U0LUCAS', names: ['', 'Lucas Lima', 'lucas'] }, { id: 'U0LU', names: ['Lú', 'Lucas Prado', 'lp'] }, { id: 'U0JOSE', names: ['José Añil', 'José Añil', 'jose'] }];
  const say = (t) => { const r = toSlack(t, people); return [r.text, r.users, r.notes]; };
  assert.deepStrictEqual(say('@Caio, @lucas LIMA and @jose anil: see **@lp**. <@U0LU>'), ['<@U0CAIO>, <@U0LUCAS> and <@U0JOSE>: see *<@U0LU>*. <@U0LU>', ['U0CAIO', 'U0LUCAS', 'U0JOSE', 'U0LU'], []]);
  assert.deepStrictEqual(toSlack('@Caio.', people).blocks[0].elements[0].elements, [{ type: 'user', user_id: 'U0CAIO' }, { type: 'text', text: '.' }]);
  // A first name, or a handle, that two people answer to names neither.
  assert.deepStrictEqual(say('@Lucas and @lucas'), ['@Lucas and @lucas', [], [{ text: '@Lucas', why: 'ambiguous', ids: ['U0LUCAS', 'U0LU'] }, { text: '@lucas', why: 'ambiguous', ids: ['U0LUCAS', 'U0LU'] }]]);
  assert.deepStrictEqual(say('@nobody <@U0NONE> @Caiox'), ['@nobody &lt;@U0NONE&gt; @Caiox', [], [{ text: '@nobody', why: 'unknown' }, { text: '<@U0NONE>', why: 'unknown' }, { text: '@Caiox', why: 'unknown' }]]);
  // A whole channel is never named, whoever is called that.
  assert.deepStrictEqual(toSlack('@channel @here @Everyone <!channel>', [{ id: 'U0HERE', names: ['here'] }]).notes.map((n) => n.why), ['whole', 'whole', 'whole']);
  assert.deepStrictEqual(toSlack('@here', [{ id: 'U0HERE', names: ['here'] }]).users, []);
  // Not a name: an address, code, the label of a link. And with no people given, nobody is named or told.
  assert.deepStrictEqual(say('a@caio.example `@Caio` [@Caio](https://a.example)'), ['a@caio.example `@Caio` <https://a.example|@Caio>', [], []]);
  assert.deepStrictEqual([toSlack('@Caio').rich, toSlack('@Caio').notes, toSlack('@Caio', people).rich], [false, [], true]);
});
