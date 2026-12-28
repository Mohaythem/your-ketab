// Headless Chromium over its DevTools protocol, with what Node has: no packages. For scripts/regress.mjs.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const CHROMES = [process.env.CHROME, process.env.CHROMIUM, 'chromium', 'google-chrome', 'google-chrome-stable', 'chrome', 'chromium-browser'].filter(Boolean);
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

async function freePort() {
  return new Promise((done, no) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close((e) => (e ? no(e) : done(port)));
    });
  });
}

const until = async (read, what, ms = 15000) => {
  const end = Date.now() + ms;
  for (let v; Date.now() < end; ) {
    try {
      if ((v = await read()) !== undefined && v !== false && v !== null) return v;
    } catch {}
    await sleep(50);
  }
  throw new Error(`Timed out waiting for ${what}`);
};

/** One page in a headless Chromium. → { send, on, evaluate, goto, wait, key, click, shot, console, close } */
export async function launch({ width = 1280, height = 800, args = [], profile } = {}) {
  const dir = profile || fs.mkdtempSync(path.join(os.tmpdir(), 'yk-chrome-'));
  const base = ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${dir}`, `--window-size=${width},${height}`, '--no-first-run', '--no-default-browser-check', '--disable-dev-shm-usage', '--enable-unsafe-swiftshader', '--hide-scrollbars', '--force-device-scale-factor=1', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--mute-audio'];
  let proc = null;
  let portFile;
  // (a profile used before still holds the last Chromium's port file: read as this one's, it points nowhere)
  fs.rmSync(path.join(dir, 'DevToolsActivePort'), { force: true });
  for (const extra of [[], ['--no-sandbox']]) {
    proc = spawn(CHROMES[0], [...base, ...extra, ...args], { stdio: ['ignore', 'ignore', 'pipe'] });
    portFile = path.join(dir, 'DevToolsActivePort');
    try {
      await until(async () => (fs.existsSync(portFile) && fs.readFileSync(portFile, 'utf8').includes('\n') ? true : undefined), 'Chromium to start', 15000);
      break;
    } catch (e) {
      proc.kill();
      if (extra.length) throw new Error(`Chromium did not start: ${CHROMES[0]}`);
    }
  }
  let stderr = '';
  proc.stderr.on('data', (d) => (stderr += d));
  const port = Number(fs.readFileSync(portFile, 'utf8').split('\n')[0]);
  const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const page = list.find((t) => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((done, no) => {
    ws.onopen = done;
    ws.onerror = () => no(new Error('Could not reach Chromium over its protocol'));
  });
  let next = 1;
  const waiting = new Map();
  const listeners = new Map();
  const console_ = []; // { kind: 'error' | 'warning' | 'log', text, where }
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.id) {
      const w = waiting.get(m.id);
      if (!w) return;
      waiting.delete(m.id);
      m.error ? w.no(new Error(`${m.error.message} (${m.error.data || ''})`)) : w.done(m.result);
      return;
    }
    const where = (m.params.stackTrace?.callFrames?.[0]) || {};
    const text = (xs) => (xs || []).map((x) => (x.value !== undefined ? x.value : x.description || x.type)).join(' ');
    if (m.method === 'Runtime.consoleAPICalled') {
      const kind = m.params.type === 'error' ? 'error' : m.params.type === 'warning' ? 'warning' : 'log';
      console_.push({ kind, text: text(m.params.args), where: `${where.url || ''}:${where.lineNumber ?? ''}` });
    } else if (m.method === 'Runtime.exceptionThrown') console_.push({ kind: 'error', text: m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text, where: '' });
    else if (m.method === 'Log.entryAdded') {
      const e = m.params.entry;
      if (e.level === 'error' || e.level === 'warning') console_.push({ kind: e.level, text: e.text, where: e.url || '' });
    }
    for (const fn of listeners.get(m.method) || []) fn(m.params);
  };
  // (a command that is never answered is a page that stopped: said so after half a minute, not never)
  const send = (method, params = {}) =>
    new Promise((done, no) => {
      const id = next++;
      const timer = setTimeout(() => {
        waiting.delete(id);
        no(new Error(`Chromium did not answer ${method} in time`));
      }, 30000);
      waiting.set(id, {
        done: (r) => (clearTimeout(timer), done(r)),
        no: (e) => (clearTimeout(timer), no(e)),
      });
      ws.send(JSON.stringify({ id, method, params }));
    });
  const on = (event, fn) => {
    if (!listeners.has(event)) listeners.set(event, []);
    listeners.get(event).push(fn);
  };

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Log.enable');
  await send('DOM.enable');
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });

  const evaluate = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  const goto = async (url) => {
    const loaded = new Promise((done) => on('Page.loadEventFired', done));
    await send('Page.navigate', { url });
    await loaded;
  };
  /** Wait until `expression` holds in the page (polling): → its value. */
  const wait = (expression, ms = 15000) => until(() => evaluate(`(${expression})`), expression, ms);
  const app = `window.folio`;
  const ready = (ms = 30000) => wait(`${app} && ${app}.ready`, ms);
  const key = async (k, { code = '', key = k, text, modifiers = 0, type = 'keyDown' } = {}) => {
    const common = { key, code: code || undefined, modifiers, windowsVirtualKeyCode: key.length === 1 ? key.toUpperCase().charCodeAt(0) : undefined };
    await send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : type, ...common, text });
    if (type === 'keyDown') await send('Input.dispatchKeyEvent', { type: 'keyUp', ...common });
  };
  const click = async (x, y, { button = 'left', clickCount = 1 } = {}) => {
    for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x, y, button, clickCount });
  };
  const shot = async (file) => {
    const { data } = await send('Page.captureScreenshot', { format: 'png' });
    if (file) fs.writeFileSync(file, Buffer.from(data, 'base64'));
    return data;
  };
  const files = async (selector, paths) => {
    const { root } = await send('DOM.getDocument', { depth: 0 });
    const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector });
    await send('DOM.setFileInputFiles', { nodeId, files: paths });
  };
  const close = async () => {
    try {
      await send('Browser.close');
    } catch {}
    ws.close();
    proc.kill();
    // (Chromium goes on writing its profile for a moment after it is told to go: give it that moment, and if it is
    // still writing when that is up, leave the directory to the system rather than fail a test over a leftover)
    if (!profile) {
      try {
        fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 150 });
      } catch (e) {
        if (e.code !== 'ENOTEMPTY') throw e;
      }
    }
  };

  return { send, on, evaluate, goto, wait, ready, key, click, shot, files, close, console: console_, chromiumLog: () => stderr, dir, width, height };
}

export { sleep, until };
