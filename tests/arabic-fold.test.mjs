import assert from 'node:assert/strict';
import test from 'node:test';

import { BookText, fold, foldQuery } from '../web/js/text.js';

// Arabic is written one way and said another: a reader looking for a word types what they hear. The search folds both
// sides through text.js, so these prove a query typed plainly finds the word as it stands in the book.

const same = (typed, written) => assert.equal(foldQuery(typed), foldQuery(written), `"${typed}" should be found as "${written}"`);

test('Arabic is folded as it is said: ة/ه, ى/ي, the hamzas, the Persian letters, the tatweel and the diacritics', () => {
  same('مدرسه', 'مدرسة'); // ة as ه
  same('مدرسه', 'مُدَرِّسَة'); // tashkeel taken off
  same('مدرسه', 'مــدرسة'); // tatweel taken out
  same('ايمان', 'إيمان'); // hamza below
  same('ايمان', 'آيمان'); // madda
  same('ايمان', 'ٱيمان'); // alef wasla
  same('مسوول', 'مسؤول'); // hamza on waw
  same('مسيول', 'مسئول'); // hamza on yeh
  same('كيميا', 'کيميا'); // Persian kaf
  same('يمين', 'یمین'); // Persian yeh
  same('علي', 'على'); // alef maksura
  assert.equal(foldQuery('الحيوانات'), 'الحيوانات', 'a plain Arabic word is left as it is');
  assert.equal(foldQuery('مدرسه'), foldQuery('مدرسة'));
});

test('a folded letter still knows where it stands, so a find can be marked on the page', () => {
  const page = 'م' + 'ـ'.repeat(3) + 'درسة';
  const { f, at } = fold(page);
  assert.equal(f, 'مدرسه');
  assert.deepEqual(at, [0, 4, 5, 6, 7], 'each folded letter points at its own letter in the page');
  for (const i of at) assert.ok(i >= 0 && i < page.length);
});

test('English, Greek and Latin folding is unchanged by the Arabic map', () => {
  assert.equal(foldQuery('Straße'), foldQuery('strasse'));
  assert.equal(foldQuery('ς'), foldQuery('σ'));
  assert.equal(foldQuery('v'), foldQuery('u'));
  assert.equal(foldQuery('j'), foldQuery('i'));
  assert.equal(foldQuery('  Book  '), 'book');
  assert.notEqual(foldQuery('book'), foldQuery('look'));
  assert.equal(foldQuery('école'), foldQuery('ecole'));
});

test('a search in a book finds the Arabic word however the reader types it, and marks the whole word', () => {
  const book = new BookText({ id: 'arabic-fold-test', pages: 2, rtl: true });
  const first = 'مقدمة في تاريخ الكتاب';
  const second = 'ازدهرت صناعة الورق والتجليد في المكتبات الكبرى';
  book.pages = [first, second];
  book.done = 2;

  const written = book.find('المكتبات');
  assert.equal(written.length, 1, 'a word typed as written is found');
  assert.equal(written[0].n, 2);
  assert.equal(second.slice(written[0].a, written[0].b), 'المكتبات');

  const heard = book.find('المكتبات');
  assert.deepEqual(heard, written);

  // the book writes ة and the hamzas; the reader types neither
  const page2 = 'ذهبت إلى المدرسة باكرًا وأنا مسؤول عن المكتبة';
  const typed = new BookText({ id: 'arabic-fold-typed', pages: 1, rtl: true });
  typed.pages = [page2];
  typed.done = 1;
  const school = typed.find('المدرسه');
  assert.equal(school.length, 1, 'a word typed with ه for the book\'s ة is found');
  assert.equal(page2.slice(school[0].a, school[0].b), 'المدرسة');
  const duty = typed.find('مسوول');
  assert.equal(page2.slice(duty[0].a, duty[0].b), 'مسؤول', 'a word typed with و for the book\'s ؤ is found');
  const lib = typed.find('المكتبه');
  assert.equal(page2.slice(lib[0].a, lib[0].b), 'المكتبة');

  const withTatweel = new BookText({ id: 'arabic-fold-tatweel', pages: 1, rtl: true });
  const page = 'ذهب الأولاد إلى المــدرسة باكرًا';
  withTatweel.pages = [page];
  withTatweel.done = 1;
  const hit = withTatweel.find('مدرسه');
  assert.equal(hit.length, 1, 'a word typed without ة or the tatweel is found in the book');
  assert.equal(page.slice(hit[0].a, hit[0].b), 'مــدرسة', 'the mark covers the whole word as it stands, tatweels and all');

  assert.equal(withTatweel.find('سيارة').length, 0, 'a word that is not there is not found');
});
