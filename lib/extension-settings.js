// The browser extension's settings that every connected browser shares (extension/README.md, "Settings"): which
// sites get the AimerOS button and their own capture, and the domains unlocked for the browser pane. Global only,
// under `settings.extension`. Until a browser brought its own up (`migrate`) or something was set, there is no value
// and `global()` answers the defaults with `set: false`.
const { cleanDomain } = require('../extension/lib/shared');

const SITES = ['slack', 'whatsapp', 'github'];
const fail = (message) => Object.assign(new Error(message), { status: 400 });
const defaults = () => ({ sites: Object.fromEntries(SITES.map((s) => [s, true])), unlocked: [] });

// A list of domains as typed → clean host names, sorted, each once. One that is not a domain is refused.
function domains(list) {
  if (!Array.isArray(list)) throw fail('extension.unlocked is a list of domains');
  return [...new Set(list.map((d) => {
    const c = typeof d === 'string' ? cleanDomain(d) : null;
    if (!c) throw fail(`not a domain: ${String(d).slice(0, 80)}`);
    return c;
  }))].sort();
}

const global = (settings) => {
  const e = settings && settings.extension;
  const d = defaults();
  return { sites: { ...d.sites, ...(e && e.sites) }, unlocked: e && Array.isArray(e.unlocked) ? [...e.unlocked] : [], set: !!e };
};
// What is stored: the same without `set`.
const stored = (settings) => { const { set: _, ...value } = global(settings); return value; };

// `patch`: {sites: {slack: false}} changes the sites named; {unlocked: [...]} replaces the list.
function merge(base, patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw fail('expected object for extension');
  const next = { sites: { ...base.sites }, unlocked: [...base.unlocked] };
  for (const [key, value] of Object.entries(patch)) {
    if (key === 'unlocked') next.unlocked = domains(value);
    else if (key === 'sites') {
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw fail('expected object for extension.sites');
      for (const [site, on] of Object.entries(value)) {
        if (!SITES.includes(site)) throw fail('unknown setting extension.sites.' + site);
        if (typeof on !== 'boolean') throw fail('invalid extension.sites.' + site);
        next.sites[site] = on;
      }
    } else throw fail('unknown setting extension.' + key);
  }
  return next;
}

// What a browser had of its own before the settings moved here. Anything it does not know is left out, not refused:
// an old profile must not fail to connect over one odd entry.
function fromLocal({ sites, unlocked } = {}) {
  const next = defaults();
  for (const s of SITES) if (sites && sites[s] === false) next.sites[s] = false;
  next.unlocked = [...new Set((Array.isArray(unlocked) ? unlocked : []).map((d) => (typeof d === 'string' ? cleanDomain(d) : null)).filter(Boolean))].sort();
  return next;
}

module.exports = { SITES, defaults, domains, global, stored, merge, fromLocal, cleanDomain };
