// List prices for "Usage by space" (lib/spend.js): what the tokens would have cost at API list price, in USD
// per million tokens. An estimate: on a subscription it shows weight, not a bill.
//
//   in: uncached input · out: output · w5: cache write, short TTL (Claude 5 min, OpenAI 30 min)
//   w1: cache write, long TTL (Claude 1 h, OpenAI 12 h) · r: cache read
//
// Claude: Anthropic's first-party rates (cache writes 1.25x input for 5 min, 2x for 1 h; reads per model).
// Haiku 5.5 is priced at its rate for prompts of 100K tokens or fewer.
// OpenAI: the standard tier, short context (272K input tokens or fewer). A model not listed has no price: its
// tokens are counted and its cost is unknown, never guessed.
const claude = (input, output, read) => ({ in: input, out: output, w5: input * 1.25, w1: input * 2, r: read });
const PRICES = {
  'claude-fable-5-2': claude(8, 40, 0.2),
  'claude-mythos-5-2': claude(8, 40, 0.2),
  'claude-fable-5-1': claude(10, 50, 0.25),
  'claude-mythos-5-1': claude(10, 50, 0.25),
  'claude-fable-5': claude(10, 50, 1),
  'claude-mythos-5': claude(10, 50, 1),
  'claude-opus-5-5': claude(4, 20, 0.2),
  'claude-opus-5': claude(5, 25, 0.5),
  'claude-opus-4-8': claude(5, 25, 0.5),
  'claude-opus-4-7': claude(5, 25, 0.5),
  'claude-opus-4-6': claude(5, 25, 0.5),
  'claude-sonnet-5-5': claude(2, 10, 0.1),
  'claude-sonnet-5': claude(2, 10, 0.2),
  'claude-sonnet-4-6': claude(3, 15, 0.3),
  'claude-haiku-5-5': claude(0.1, 0.5, 0.01),
  'claude-haiku-4-5': claude(1, 5, 0.1),
  'gpt-6.3-astra': { in: 8, out: 40, w5: 10, w1: 20, r: 0.4 },
  'gpt-6.2-astra': { in: 8, out: 40, w5: 10, w1: 20, r: 0.4 },
  'gpt-6-astra': { in: 10, out: 50, w5: 12.5, w1: 25, r: 1 },
  'gpt-6.2-sol': { in: 2, out: 10, w5: 2.5, w1: 5, r: 0.1 },
  'gpt-6-sol': { in: 2, out: 10, w5: 2.5, w1: 5, r: 0.2 },
  'gpt-6-luna': { in: 0.1, out: 0.5, w5: 0.125, w1: 0.25, r: 0.01 },
};
const KINDS = ['in', 'out', 'w5', 'w1', 'r'];

// "claude-opus-5-5[1m]", "claude-haiku-4-5-20251001", "openai/gpt-6-sol" → the table's key, or null.
function priceOf(model) {
  let m = String(model || '').toLowerCase().replace(/\[[^\]]*\]$/, '').replace(/^.*\//, '').trim();
  if (PRICES[m]) return PRICES[m];
  m = m.replace(/-\d{8}$/, '').replace(/@\d{8}$/, '');
  return PRICES[m] || null;
}

// tokens {in, out, w5, w1, r} → USD, or null when the model has no price.
function cost(model, tokens) {
  const p = priceOf(model);
  if (!p) return null;
  let usd = 0;
  for (const k of KINDS) usd += ((tokens && tokens[k]) || 0) * p[k];
  return usd / 1e6;
}

module.exports = { PRICES, KINDS, priceOf, cost };
