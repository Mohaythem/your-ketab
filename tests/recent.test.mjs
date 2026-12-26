import assert from 'node:assert/strict';
import test from 'node:test';

import {
  RECENT_KEY,
  RECENT_MAX,
  basenameOf,
  findRecentByPath,
  folderHintOf,
  loadRecent,
  matchLibraryBook,
  normalizePath,
  recordRecent,
  removeRecent,
  saveRecent,
  updateRecentProgress,
} from '../web/js/recent.js';

function makeMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem(k) {
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      map.set(k, String(v));
    },
    removeItem(k) {
      map.delete(k);
    },
    clear() {
      map.clear();
    },
  };
}

test('basenameOf and folderHintOf handle POSIX and Windows paths', () => {
  assert.equal(basenameOf('/home/user/Lectures/week1.pdf'), 'week1.pdf');
  assert.equal(basenameOf('C:\\Users\\Reader\\Documents\\Novel.epub'), 'Novel.epub');
  assert.equal(basenameOf('standalone.pdf'), 'standalone.pdf');
  assert.equal(basenameOf('/trailing/slash/'), 'slash');
  assert.equal(basenameOf(''), '');

  assert.equal(folderHintOf('/home/user/Lectures/week1.pdf'), 'user/Lectures');
  assert.equal(folderHintOf('C:\\Users\\Reader\\Documents\\Novel.epub'), 'Reader/Documents');
  assert.equal(folderHintOf('/Books/guide.pdf'), 'Books');
  assert.equal(folderHintOf('standalone.pdf'), '');
});

test('normalizePath normalizes slashes, trailing separators, and Windows drive paths', () => {
  assert.equal(normalizePath('C:\\Docs\\Paper.pdf'), 'c:/docs/paper.pdf');
  assert.equal(normalizePath('c:/docs/paper.pdf/'), 'c:/docs/paper.pdf');
  assert.equal(normalizePath('/Users/a/Book.pdf'), '/Users/a/Book.pdf');
  assert.equal(normalizePath('  /Users/a/Book.pdf  '), '/Users/a/Book.pdf');
});

test('loadRecent and saveRecent persist lightweight metadata in localStorage', () => {
  const storage = makeMemoryStorage();
  assert.equal(RECENT_KEY, 'sparrr.recentFiles');
  assert.equal(RECENT_MAX, 20);
  assert.deepEqual(loadRecent(storage), []);

  const saved = saveRecent(
    [
      {
        path: '/docs/first.pdf',
        name: 'first.pdf',
        title: 'First Paper',
        author: 'A. Author',
        pages: 42,
        spread: 5,
        rtl: false,
        openedAt: 1000,
      },
      {
        path: '/docs/second.pdf',
        name: 'second.pdf',
        title: 'Second Book',
        author: '',
        pages: 120,
        spread: 12,
        rtl: true,
        openedAt: 2000,
      },
    ],
    storage,
  );

  // Newest first
  assert.equal(saved.length, 2);
  assert.equal(saved[0].path, '/docs/second.pdf');
  assert.equal(saved[1].path, '/docs/first.pdf');
  assert.deepEqual(loadRecent(storage), saved);

  // Ensure no binary/blob properties leak into stored JSON
  const rawJson = JSON.parse(storage.getItem(RECENT_KEY));
  for (const item of rawJson) {
    assert.deepEqual(
      Object.keys(item).sort(),
      ['author', 'name', 'openedAt', 'pages', 'path', 'rtl', 'spread', 'title'],
    );
  }
});

test('recordRecent upserts newest first, preserves prior spread, and caps at 20 entries', () => {
  const storage = makeMemoryStorage();

  for (let i = 1; i <= 25; i++) {
    recordRecent(
      {
        path: `/books/doc-${i}.pdf`,
        title: `Doc ${i}`,
        pages: i * 10,
        spread: i,
        openedAt: i * 100,
      },
      storage,
    );
  }

  const list = loadRecent(storage);
  assert.equal(list.length, RECENT_MAX);
  assert.equal(list[0].path, '/books/doc-25.pdf');
  assert.equal(list[RECENT_MAX - 1].path, '/books/doc-6.pdf');

  // Re-opening doc-10 without specifying spread preserves its previous spread (10) and moves it to top
  const reordered = recordRecent(
    {
      path: '/books/doc-10.pdf',
      title: 'Doc 10 Updated',
      openedAt: 99999,
    },
    storage,
  );
  assert.equal(reordered.length, RECENT_MAX);
  assert.equal(reordered[0].path, '/books/doc-10.pdf');
  assert.equal(reordered[0].title, 'Doc 10 Updated');
  assert.equal(reordered[0].spread, 10);
});

test('findRecentByPath, updateRecentProgress, and removeRecent work across path styles', () => {
  const storage = makeMemoryStorage();
  recordRecent(
    {
      path: 'C:\\Users\\Me\\Lectures\\ch1.pdf',
      title: 'Chapter 1',
      pages: 80,
      spread: 0,
      rtl: false,
      openedAt: 5000,
    },
    storage,
  );

  // Lookup works via storage or list and with normalized Windows separators
  const foundFromStorage = findRecentByPath('c:/users/me/lectures/ch1.pdf', storage);
  assert.ok(foundFromStorage);
  assert.equal(foundFromStorage.title, 'Chapter 1');

  const foundFromList = findRecentByPath('C:\\Users\\Me\\Lectures\\ch1.pdf', loadRecent(storage));
  assert.ok(foundFromList);
  assert.equal(foundFromList.pages, 80);

  // Update progress
  const updated = updateRecentProgress(
    'c:/users/me/lectures/ch1.pdf',
    { spread: 14, rtl: true, openedAt: 6000 },
    storage,
  );
  assert.equal(updated.length, 1);
  assert.equal(updated[0].spread, 14);
  assert.equal(updated[0].rtl, true);
  assert.equal(updated[0].openedAt, 6000);

  // Remove
  const afterRemove = removeRecent('c:/users/me/lectures/ch1.pdf', storage);
  assert.deepEqual(afterRemove, []);
  assert.equal(findRecentByPath('C:\\Users\\Me\\Lectures\\ch1.pdf', storage), null);
});

test('loadRecent gracefully handles corrupt JSON or invalid entries', () => {
  const storage = makeMemoryStorage({ [RECENT_KEY]: '{not-valid-json' });
  assert.deepEqual(loadRecent(storage), []);

  storage.setItem(
    RECENT_KEY,
    JSON.stringify([null, 42, { path: '' }, { path: '/valid/book.pdf', openedAt: 100 }]),
  );
  const loaded = loadRecent(storage);
  assert.equal(loaded.length, 1);
  assert.equal(loaded[0].path, '/valid/book.pdf');
  assert.equal(loaded[0].name, 'book.pdf');
  assert.equal(loaded[0].title, 'book');
});

test('matchLibraryBook matches by normalized externalPath first, then case-insensitive fileName + exact size', () => {
  const metas = [
    {
      id: 'b-1',
      title: 'Linear Algebra',
      fileName: 'Linear_Algebra.PDF',
      size: 543210,
      externalPath: 'C:\\Books\\Math\\Linear_Algebra.PDF',
      spread: 12,
    },
    {
      id: 'b-2',
      title: 'Slides Deck',
      fileName: 'Lecture01.pdf',
      size: 98765,
      spread: 4,
    },
  ];

  // 1) Exact path match (cross-platform normalized Windows path)
  const byPath = matchLibraryBook(metas, { filePath: 'c:/books/math/linear_algebra.pdf' });
  assert.ok(byPath);
  assert.equal(byPath.matchedBy, 'path');
  assert.equal(byPath.meta.id, 'b-1');

  // 2) Fallback case-insensitive fileName + exact size match when externalPath not yet stored
  const byNameSize = matchLibraryBook(metas, {
    filePath: '/home/user/Downloads/LECTURE01.PDF',
    fileName: 'LECTURE01.PDF',
    size: 98765,
  });
  assert.ok(byNameSize);
  assert.equal(byNameSize.matchedBy, 'fileNameSize');
  assert.equal(byNameSize.meta.id, 'b-2');

  // Persist externalPath & remove from Recent -> next open matches immediately by path
  const storage = makeMemoryStorage();
  recordRecent({ path: '/home/user/Downloads/LECTURE01.PDF', title: 'Lecture 01', openedAt: 1000 }, storage);
  byNameSize.meta.externalPath = '/home/user/Downloads/LECTURE01.PDF';
  removeRecent('/home/user/Downloads/LECTURE01.PDF', storage);
  assert.deepEqual(loadRecent(storage), []);

  const secondOpen = matchLibraryBook(metas, { filePath: '/home/user/Downloads/LECTURE01.PDF' });
  assert.ok(secondOpen);
  assert.equal(secondOpen.matchedBy, 'path');
  assert.equal(secondOpen.meta.id, 'b-2');

  // 3) Same fileName with different size must NOT match
  const wrongSize = matchLibraryBook(metas, { fileName: 'lecture01.pdf', size: 11111 });
  assert.equal(wrongSize, null);

  // 4) Unrelated file must NOT match
  assert.equal(matchLibraryBook(metas, { filePath: '/tmp/other.pdf', fileName: 'other.pdf', size: 98765 }), null);
});
