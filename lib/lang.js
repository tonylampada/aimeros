// Portuguese or English? A deterministic guess from function words and pt-only letters: no model, no dependency.
// detect(text) is 'pt', 'en' or null (too short or too even to tell); segments() splits a text into runs of one language.

const LANGS = ['pt', 'en'];

const PT = new Set(('de que não nao para com uma um você voce vocês está esta estão isso isto é e o os da das dos em na nas ' +
  'nos num numa mas por pelo pela pelos pelas como mais ele ela eles elas eu nós seu sua seus suas foi ser tem têm também ' +
  'tambem já ja muito muita quando ou esse essa esses essas este estes aqui agora então entao sim só ao aos à às ainda ' +
  'porque porquê vai vou ter fazer pode faz fiz era são sao meu minha tá ta né pra pro lá cadê depois antes sem sobre até ' +
  'quem qual onde tudo nada isso aquilo aquele aquela olá ola obrigado obrigada tchau bom boa ficou fica ficar acho ' +
  'deu dá vamos coisa assim sei quer quero precisa preciso estou estava').split(' '));

const EN = new Set(('the and is are of to you that with it this for on in be not but what have i we they was were will ' +
  'would can could should there their from by at an or if my your our has had just all about how why when which ' +
  "it's i'm don't doesn't didn't can't won't isn't let's let does did here now yes been get got some any out up than " +
  'then also these those its them he she his her like want need know think see make please thanks thank hello hi ' +
  "where who into over after before because something nothing there's that's you're we're they're i'll i've").split(' '));

// Words of both languages: half a point to each, so they never decide alone.
const BOTH = new Set(['a', 'as', 'do', 'no', 'me', 'so', 'se', 'come']);

const PT_LETTERS = /[ãõçâêôàáéíóú]/;

// Code, URLs and paths say nothing about the language around them.
function words(text) {
  return String(text)
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`\n]*`/g, ' ')
    .split(/\s+/)
    .filter((t) => t && !/^[a-z][a-z0-9+.-]*:\/\//i.test(t) && !/[\/\\_=<>{}\[\]@#$%^&*|~]|\w\.\w|\d/.test(t))
    .join(' ')
    .toLowerCase()
    .match(/\p{L}+(?:['’]\p{L}+)?/gu)?.map((w) => w.replace('’', "'")) ?? [];
}

function scores(text) {
  let pt = 0, en = 0;
  for (const w of words(text)) {
    if (BOTH.has(w)) { pt += 0.5; en += 0.5; continue; }
    if (PT.has(w)) pt += 1;
    else if (EN.has(w)) en += 1;
    if (PT_LETTERS.test(w)) pt += 2;
  }
  return { pt, en };
}

// The leader needs a point at least, a point clear of the other and half again as much.
function detect(text) {
  const { pt, en } = scores(text);
  const [hi, lo, lang] = pt >= en ? [pt, en, 'pt'] : [en, pt, 'en'];
  return hi >= 1 && hi - lo >= 1 && hi >= 1.5 * lo ? lang : null;
}

// A language code from settings ('pt-BR', 'en', null) as one of ours, else `fallback`.
function normalize(code, fallback = 'pt') {
  const short = typeof code === 'string' ? code.slice(0, 2).toLowerCase() : '';
  return LANGS.includes(short) ? short : fallback;
}

// Paragraphs, each detected; one that cannot tell takes the language before it (the first, `fallback`).
// Consecutive paragraphs of one language join into one run: [{lang, text}].
function segments(text, fallback = 'pt') {
  const runs = [];
  let lang = normalize(fallback);
  for (const para of String(text).split(/\n[^\S\n]*\n/)) {
    if (!para.trim()) continue;
    lang = detect(para) ?? lang;
    const last = runs.at(-1);
    if (last?.lang === lang) last.text += '\n\n' + para.trim();
    else runs.push({ lang, text: para.trim() });
  }
  return runs;
}

module.exports = { LANGS, detect, segments, normalize, scores };
