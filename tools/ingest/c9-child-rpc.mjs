import { fork } from 'node:child_process';

const tail = (current, chunk) => (current + chunk.toString()).slice(-8000);

/** IPC wrapper that preserves child diagnostics even when an HTTP failure wins
 * the race against Node's exit event. Child output is always drained. */
export class ChildRpc {
  constructor(script, mode, options) {
    this.mode = mode; this.next = 1; this.pending = new Map(); this.unexpectedExit = null;
    this.child = fork(script, [`--child=${mode}`, `--options=${Buffer.from(JSON.stringify(options)).toString('base64url')}`],
      { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
        execArgv: mode === 'ingest' ? ['--max-old-space-size=32768'] : ['--max-old-space-size=8192'] });
    this.stdout = ''; this.stderr = '';
    this.child.stdout.on('data', chunk => { this.stdout = tail(this.stdout, chunk); });
    this.child.stderr.on('data', chunk => {
      this.stderr = tail(this.stderr, chunk);
      process.stderr.write(`[${mode} child stderr] ${chunk}`);
    });
    let rejectReady;
    this.ready = new Promise((accept, reject) => {
      rejectReady = reject;
      const onMessage = message => {
        if (message?.ready) { this.child.off('message', onMessage); this.child.off('error', reject); accept(); }
      };
      this.child.on('message', onMessage); this.child.once('error', reject);
    });
    this.exited = new Promise(accept => this.child.once('exit', (code, signal) => {
      if (!this.killed) {
        this.unexpectedExit = { code, signal };
        const detail = this.diagnostic();
        process.stderr.write(`${detail}\n`); rejectReady(new Error(detail));
        for (const pending of this.pending.values()) pending.reject(new Error(detail));
        this.pending.clear();
      }
      accept({ code, signal });
    }));
    this.child.on('message', message => {
      const pending = this.pending.get(message?.replyTo); if (!pending) return;
      this.pending.delete(message.replyTo); message.ok ? pending.accept(message.value) : pending.reject(new Error(message.error));
    });
  }

  async call(command, fields = {}) {
    await this.ready; const id = this.next++;
    if (this.unexpectedExit) throw new Error(this.diagnostic());
    return await new Promise((accept, reject) => {
      this.pending.set(id, { accept, reject }); this.child.send({ id, command, ...fields });
    });
  }

  async terminate() {
    this.killed = true; this.child.kill('SIGKILL'); await this.exited;
    for (const pending of this.pending.values()) pending.reject(new Error('child terminated'));
    this.pending.clear();
  }

  async close() {
    if (this.child.exitCode == null) { await this.call('close'); this.killed = true; }
    if (this.child.exitCode == null) await this.exited;
  }

  diagnostic() {
    const stderr = this.stderr.trim(), stdout = this.stdout.trim();
    return `${this.mode} child exited code=${this.child.exitCode ?? this.unexpectedExit?.code ?? 'running'} `
      + `signal=${this.child.signalCode ?? this.unexpectedExit?.signal ?? 'none'}`
      + `${stderr ? ` stderr=${stderr}` : ''}${stdout ? ` stdout=${stdout}` : ''}`;
  }
}
