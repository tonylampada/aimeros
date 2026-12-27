// The pairing page (pair.html): a code typed here, or carried after the # of the address, becomes this
// device's key. The server keeps the key in a cookie no script can read; this page only learns that it worked.
// Served at /pair, and in place of any page a device with no key asks for.
(() => {
  const $ = (id) => document.getElementById(id);
  const main = $('pair'), form = $('form'), input = $('code'), go = $('go'), said = $('said');
  const atPair = location.pathname === '/pair';
  let waitTimer = null;

  // Into the app. A navigation this page starts carries the cookie, where the one that brought the user here
  // may not have (a link on another site: the cookie is SameSite=Strict). `paired` in the address makes it a new
  // navigation; the app drops it.
  function enter() {
    if (atPair) return location.replace('/');
    const u = new URL(location.href);
    u.searchParams.set('paired', String(Date.now()));
    location.replace(u.href);
  }
  const say = (text, bad) => { said.textContent = text || ''; said.classList.toggle('bad', !!bad); };

  // Wrong codes make the server ask for a pause: the button waits it out.
  function pause(seconds) {
    clearInterval(waitTimer);
    const until = Date.now() + seconds * 1000;
    const tick = () => {
      const left = Math.ceil((until - Date.now()) / 1000);
      if (left <= 0) { clearInterval(waitTimer); go.disabled = false; go.textContent = 'Pair'; return say(''); }
      go.disabled = true;
      go.textContent = left > 90 ? `${Math.ceil(left / 60)} min` : `${left} s`;
    };
    tick();
    waitTimer = setInterval(tick, 500);
  }

  async function claim(code) {
    go.disabled = true;
    say('Pairing…');
    let r, data = {};
    try {
      r = await fetch('/api/auth/claim', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code }) });
      data = await r.json().catch(() => ({}));
    } catch { go.disabled = false; return say('AimerOS did not answer. Check the connection and try again.', true); }
    if (r.ok) { say('Paired. Opening AimerOS…'); return enter(); }
    go.disabled = false;
    say(data.error || `AimerOS answered ${r.status}.`, true);
    if (data.retry > 0) pause(data.retry);
    input.select();
  }

  const digits = () => input.value.replace(/\D/g, '').slice(0, 6);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (go.disabled) return;
    const code = digits();
    if (code.length !== 6) return say('The code has six digits.', true);
    claim(code);
  });
  // The sixth digit sends it: nothing more to press on a phone.
  input.addEventListener('input', () => {
    if (go.disabled) return;
    if (digits().length === 6) form.requestSubmit(); else if (said.classList.contains('bad')) say('');
  });

  $('copy').addEventListener('click', async () => {
    const text = $('cmd').textContent, b = $('copy');
    try { await navigator.clipboard.writeText(text); }
    catch {
      // No clipboard on plain http: select it, so one more gesture copies it.
      const range = document.createRange(); range.selectNodeContents($('cmd'));
      const sel = getSelection(); sel.removeAllRanges(); sel.addRange(range);
      try { document.execCommand('copy'); } catch {}
    }
    b.textContent = 'Copied';
    setTimeout(() => { b.textContent = 'Copy'; }, 1500);
  });

  (async () => {
    // A code that came with the link is used once and leaves the address bar.
    const carried = /^#(\d{6})$/.exec(location.hash);
    if (carried) history.replaceState(null, '', location.pathname + location.search);
    let me = null;
    try { me = await (await fetch('/api/auth/me', { cache: 'no-store' })).json(); } catch {}
    const bounced = new URL(location.href).searchParams.has('paired');
    // Paired already (or pairing is off): this page is not for this device. Unless it was just sent on and
    // came back here, which means the browser is not keeping the cookie.
    if (me && (me.paired || me.auth === 'off') && (atPair || !bounced)) return enter();
    main.hidden = false;
    if (me && me.paired && bounced) say('This browser is not keeping AimerOS\'s cookie, so it cannot stay paired. Allow cookies for this address and load the page again.', true);
    if (carried) { input.value = carried[1]; claim(carried[1]); } else input.focus();
  })();
})();
