const test = require('node:test');
const assert = require('node:assert/strict');
const { detect, segments, normalize } = require('../lib/lang');

const TABLE = [
  // Portuguese, with and without accents
  ['o deploy do service worker falhou', 'pt'],
  ['Não consegui abrir o arquivo, pode ver isso?', 'pt'],
  ['Feito. Agora o botao fica no canto e a lista carrega mais rapido', 'pt'],
  ['vc viu se o build passou? acho que nao', 'pt'],
  ['Atualizei o README e rodei os testes de novo.', 'pt'],
  ['Pronto, está no ar.', 'pt'],
  ['Ação concluída', 'pt'],
  // English
  ["Let's huddle.", 'en'],
  ['The build is green and the PR is ready for review.', 'en'],
  ["I think we should move this to the next sprint, what do you think?", 'en'],
  ['Done. I updated the tests and pushed to master.', 'en'],
  ['Can you check the logs?', 'en'],
  // Too short or too even to tell
  ['Sounds good!', null],
  ['ok', null],
  ['Deploy', null],
  ['a', null],
  ['', null],
  ['README.md', null],
  // Mixed: the larger side wins only when it clearly leads
  ['O commit "fix the bug in the parser" já está no master', 'pt'],
  ['The function is called `processarPedidoDoUsuario` and it is fine', 'en'],
  // Code, URLs and paths count for nothing
  ['Veja https://example.com/the/and/is/of/to e o arquivo /usr/lib/the_and.js', 'pt'],
  ['See `const não = é_isso()` in src/ação/está.js for the details', 'en'],
  ['```js\nconst a = "isso não é para você"\n```\nThis is the fix.', 'en'],
];

test('detect: pt, en or null on real-world-like text, the same every time', () => {
  for (const [text, want] of TABLE) {
    assert.equal(detect(text), want, JSON.stringify(text));
    assert.equal(detect(text), detect(text));
  }
});

test('"Sounds good!" is null or en, never pt', () => {
  assert.notEqual(detect('Sounds good!'), 'pt');
});

test('segments: paragraphs by language, a null one follows the one before, the first falls back', () => {
  const text = [
    'Fiz o deploy e está tudo funcionando.',
    'Sounds good!',
    'The tests are green and the PR is ready.',
    'I merged it too.',
    'ok',
    'Agora falta só a documentação.',
  ].join('\n\n');
  assert.deepEqual(segments(text, 'en'), [
    { lang: 'pt', text: 'Fiz o deploy e está tudo funcionando.\n\nSounds good!' },
    { lang: 'en', text: 'The tests are green and the PR is ready.\n\nI merged it too.\n\nok' },
    { lang: 'pt', text: 'Agora falta só a documentação.' },
  ]);
  assert.deepEqual(segments('Sounds good!\n\nThe deploy is done.', 'pt-BR'), [
    { lang: 'pt', text: 'Sounds good!' }, { lang: 'en', text: 'The deploy is done.' },
  ]);
  assert.deepEqual(segments('ok', null), [{ lang: 'pt', text: 'ok' }]);
  assert.deepEqual(segments('ok', 'en'), [{ lang: 'en', text: 'ok' }]);
  // A single line break is not a paragraph.
  assert.deepEqual(segments('The plan.\nO plano é este.', 'pt').length, 1);
});

test('normalize: our languages only', () => {
  assert.equal(normalize('pt-BR'), 'pt');
  assert.equal(normalize('EN'), 'en');
  assert.equal(normalize('fr'), 'pt');
  assert.equal(normalize(null, 'en'), 'en');
});
