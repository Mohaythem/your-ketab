// The render queue: what is no longer waited for is stopped where it is, and the lane goes to what is.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RenderQueue } from '../web/js/renderqueue.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const queue = () => {
  const q = new RenderQueue();
  q.lanes = 1;
  return q;
};

test('a render at work that is no longer wanted is stopped, and its lane goes to the page in view', async () => {
  const q = queue();
  let stopped = 0;
  const pSlow = q.push({
    key: 'b:5:1600:',
    page: 5,
    priority: 1,
    run: async (lane, job) => {
      job.stop = () => stopped++;
      await sleep(60);
      return 'slow';
    },
  });
  const pQuick = q.push({ key: 'b:6:1600:', page: 6, priority: 0, run: async () => 'quick' });
  await sleep(10);
  assert.equal(q.running.size, 1);
  q.cancelWhere((j) => j.page === 5);
  await assert.rejects(pSlow, /cancelled/);
  assert.equal(stopped, 1, 'the one at work was told to stop');
  // (not left to the queue behind it: the lane is given up as soon as the stopped one lets go)
  assert.equal(await pQuick, 'quick');
  // and asked for again, the page is made anew: the stopped one is not handed over
  let ran = 0;
  const again = await q.push({ key: 'b:5:1600:', page: 5, priority: 1, run: async () => (ran++, 'again') });
  assert.equal(again, 'again');
  assert.equal(ran, 1);
  await sleep(80);
  assert.equal(q.running.size, 0);
});

test('a render at work that is still wanted is left alone', async () => {
  const q = queue();
  let stopped = 0;
  const p = q.push({
    key: 'b:7:1600:',
    page: 7,
    priority: 1,
    run: async (lane, job) => {
      job.stop = () => stopped++;
      await sleep(30);
      return 'kept';
    },
  });
  await sleep(5);
  q.cancelWhere((j) => j.page !== 7);
  assert.equal(await p, 'kept');
  assert.equal(stopped, 0);
});

test('one that never started is dropped without being run', async () => {
  const q = queue();
  const pFirst = q.push({ key: 'b:8:1600:', page: 8, priority: 0, run: async () => (await sleep(30), 'first') });
  let ran = 0;
  const pDropped = q.push({ key: 'b:9:1600:', page: 9, priority: 1, run: async () => (ran++, 'dropped') });
  q.cancelWhere((j) => j.page === 9);
  await assert.rejects(pDropped, /cancelled/);
  assert.equal(await pFirst, 'first');
  await sleep(10);
  assert.equal(ran, 0);
});

test('asked for again while it is at work, a render is not made twice', async () => {
  const q = queue();
  let runs = 0;
  const job = () => ({ key: 'b:10:1600:', page: 10, priority: 1, run: async () => (runs++, await sleep(30), 'once') });
  const a = q.push(job());
  const b = q.push(job());
  assert.equal(a, b, 'the same promise');
  assert.deepEqual([await a, await b], ['once', 'once']);
  assert.equal(runs, 1);
});

test('a running readAhead job promoted by a real page request is not cancelled as ahead', async () => {
  const q = queue();
  let stopped = 0;
  const pAhead = q.push({
    key: 'b:11:1600:',
    page: 11,
    priority: 10,
    ahead: true,
    run: async (lane, job) => {
      job.stop = () => stopped++;
      await sleep(30);
      return 'page-11';
    },
  });
  await sleep(5);
  // Real foreground request attaches to the already-running readAhead job
  const pReal = q.push({ key: 'b:11:1600:', page: 11, priority: 1, ahead: false, run: async () => 'duplicate' });
  assert.equal(pReal, pAhead);
  // Next spread turn cancels all ahead jobs — must NOT cancel promoted page 11
  q.cancelWhere((j) => j.ahead);
  assert.equal(await pReal, 'page-11');
  assert.equal(stopped, 0);
});

test('pages.js self-heals a visible leaf if its render is cancelled while still on screen', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const src = fs.readFileSync(path.join(root, 'web/js/pages.js'), 'utf8');
  assert.match(
    src,
    /if\s*\(e\s*&&\s*e\.message\s*===\s*'cancelled'\)\s*\{[\s\S]*this\.leafOf\.has\(this\.leafWith\(n\)\)\)\s*this\.requestPage\(n,\s*0,\s*height\)/,
    'pages.js must re-request a cancelled page if it is currently on an active visible leaf',
  );
  assert.match(src, /pageTexture\(n\)\s*\{[\s\S]*this\.requestPage\(n,\s*0\);/, 'visible leaf pageTexture must request missing pages at top priority 0');
  assert.match(src, /const\s+lT\s*=\s*this\.sTarget\s*!=\s*null[\s\S]*keepLo\s*=\s*Math\.min\(lo,\s*lT\s*-\s*2\)[\s\S]*keepHi\s*=\s*Math\.max\(hi,\s*lT\s*\+\s*3\)/, 'evictPages must protect sTarget spread during opening/jumping for both LTR and RTL');
});

test('painter-worker runs pdf.js without nested Worker, painter.js has timeout, and reader.js never blocks openBookPdf on Painter.hire', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const workerSrc = fs.readFileSync(path.join(root, 'web/js/painter-worker.js'), 'utf8');
  const painterSrc = fs.readFileSync(path.join(root, 'web/js/painter.js'), 'utf8');
  const readerSrc = fs.readFileSync(path.join(root, 'web/js/reader.js'), 'utf8');

  assert.doesNotMatch(workerSrc, /ownWorker\s*\(/, 'painter-worker.js must not spawn a nested module Worker (stalls on WebView2 custom schemes)');
  assert.match(painterSrc, /setTimeout\([\s\S]*painter timeout/, 'painter.js ask() must guard against hung worker requests');
  assert.doesNotMatch(readerSrc, /Promise\.all\(\[[^\]]*Painter\.hire/, 'reader.js bringDoc() must not block openBookPdf on Painter.hire');
});
