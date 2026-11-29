'use strict';
const { spawn, execFile } = require('node:child_process');

function run(cmd, args, { timeoutMs = 45000, env = process.env, cwd } = {}) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(cmd, args, { shell: process.platform === 'win32', windowsHide: true, env, cwd });
    } catch (e) { return resolve({ ok: false, error: e.message, stdout: '', stderr: '' }); }
    let out = '', err = '', done = false;
    const finish = (payload) => { if (done) return; done = true; clearTimeout(timer); resolve(payload); };
    const timer = setTimeout(() => { try { child.kill(); } catch {} finish({ ok: false, timedOut: true, stdout: out, stderr: err }); }, timeoutMs);
    child.stdout.on('data', (d) => { out += d.toString(); });
    child.stderr.on('data', (d) => { err += d.toString(); });
    child.on('error', (e) => finish({ ok: false, error: e.message, stdout: out, stderr: err }));
    child.on('close', (code) => finish({ ok: code === 0, code, stdout: out, stderr: err }));
  });
}

function runRegQuery(key, name, timeoutMs = 4000) {
  return new Promise((resolve) => {
    execFile('reg', ['query', key, '/v', name], { windowsHide: true, timeout: timeoutMs }, (err, stdout) => {
      if (err) return resolve('');
      const m = String(stdout).match(new RegExp(name + '\\s+REG_[A-Z_]+\\s+(.+)', 'i'));
      resolve(m ? m[1].trim() : '');
    });
  });
}

module.exports = { run, runRegQuery };
