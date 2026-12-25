// A small client of the Chrome DevTools Protocol: one WebSocket to the browser's endpoint, and "flat" sessions
// (a message for a tab carries that tab's sessionId). Node's own WebSocket; nothing to install.
const { EventEmitter } = require('events');

const fail = (message, extra) => Object.assign(new Error(message), extra);

class Cdp extends EventEmitter {
  constructor(url) {
    super();
    this.setMaxListeners(0);
    this.url = url;
    this.seq = 0;
    this.waiting = new Map(); // id -> { ok, no, method }
    this.open = false;
    this.closed = false;
  }

  connect(timeout = 8000) {
    return new Promise((ok, no) => {
      let done = false;
      const end = (fn, v) => { if (!done) { done = true; clearTimeout(timer); fn(v); } };
      const timer = setTimeout(() => { end(no, fail('the browser did not answer on its debugging socket')); this.close(); }, timeout);
      let ws;
      try { ws = this.ws = new WebSocket(this.url); } catch (e) { return end(no, e); }
      ws.addEventListener('open', () => { this.open = true; end(ok, this); });
      ws.addEventListener('message', (e) => this.take(e.data));
      ws.addEventListener('error', () => end(no, fail('could not reach the browser on its debugging socket')));
      ws.addEventListener('close', () => {
        const was = this.open;
        this.open = false; this.closed = true;
        for (const w of this.waiting.values()) w.no(fail('the browser went away', { gone: true }));
        this.waiting.clear();
        end(no, fail('the browser closed its debugging socket'));
        if (was) this.emit('close');
      });
    });
  }

  take(data) {
    let m = null;
    try { m = JSON.parse(typeof data === 'string' ? data : Buffer.from(data).toString('utf8')); } catch { return; }
    if (m.id != null) {
      const w = this.waiting.get(m.id);
      if (!w) return;
      this.waiting.delete(m.id);
      // The protocol's own words say which call failed and never what a page holds.
      if (m.error) w.no(fail(`${w.method}: ${m.error.message || 'refused'}`, { code: m.error.code }));
      else w.ok(m.result || {});
      return;
    }
    if (m.method) this.emit('event', m.method, m.params || {}, m.sessionId || null);
  }

  // send('Page.navigate', { url }, sessionId) → the result. Rejects when the browser refuses or is gone.
  send(method, params = {}, sessionId = null) {
    if (!this.open) return Promise.reject(fail('the browser is not connected', { gone: true }));
    return new Promise((ok, no) => {
      const id = ++this.seq;
      this.waiting.set(id, { ok, no, method });
      try { this.ws.send(JSON.stringify(sessionId ? { id, method, params, sessionId } : { id, method, params })); }
      catch (e) { this.waiting.delete(id); no(fail(e.message, { gone: true })); }
    });
  }

  close() {
    this.closed = true;
    try { if (this.ws) this.ws.close(); } catch {}
  }
}

module.exports = { Cdp };
