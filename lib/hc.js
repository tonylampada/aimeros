// Minimal JSON-RPC client over `hc connect` (line mode).
const { spawn } = require('child_process');
const readline = require('readline');

class Hc {
  constructor({ onNotify } = {}) {
    this.onNotify = onNotify;
    this.pending = new Map();
    this.id = 0;
    this.start();
  }
  start() {
    this.proc = spawn('hc', ['connect'], { stdio: ['pipe', 'pipe', 'inherit'] });
    this.proc.on('error', (e) => {
      if (e.code !== 'ENOENT') throw e;
      console.error('AimerOS: `hc` is not on your PATH. Install herdr-core:\n  curl -fsSL https://releases.herdr.dev/core/install.sh | sh');
      process.exit(1);
    });
    this.proc.on('exit', () => {
      for (const { reject } of this.pending.values()) reject(new Error('hc connect exited'));
      this.pending.clear();
      this.ready = null;
      setTimeout(() => this.start(), 1000);
      this.onRestart && this.onRestart();
    });
    readline.createInterface({ input: this.proc.stdout }).on('line', (line) => {
      let m;
      try { m = JSON.parse(line); } catch { return; }
      if (m.id != null && this.pending.has(m.id)) {
        const p = this.pending.get(m.id);
        this.pending.delete(m.id);
        m.error ? p.reject(Object.assign(new Error(m.error.message), { data: m.error.data })) : p.resolve(m.result);
      } else if (m.method && this.onNotify) this.onNotify(m.method, m.params);
    });
    this.ready = this._call('hello', { generation: 1 });
  }
  _call(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });
  }
  async call(method, params) {
    await this.ready;
    return this._call(method, params);
  }
}

module.exports = { Hc };
