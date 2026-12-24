import type { Book } from '../bridge';
import type { SortMode } from './library-ui';

export interface LibraryFilterOptions {
  activeShelfId: string;
  searchQuery: string;
  sortMode: SortMode;
}

export function filterAndSortBooks(books: readonly Book[], options: LibraryFilterOptions): Book[] {
  const q = options.searchQuery.trim().toLowerCase();
  const filtered = books.filter((book) => {
    if (options.activeShelfId !== 'all' && book.shelfId !== options.activeShelfId) {
      return false;
    }
    if (q) {
      const inTitle = book.title.toLowerCase().includes(q);
      const inAuthor = book.author.toLowerCase().includes(q);
      if (!inTitle && !inAuthor) return false;
    }
    return true;
  });

  return [...filtered].sort((a, b) => {
    switch (options.sortMode) {
      case 'title':
        return a.title.localeCompare(b.title);
      case 'author':
        return (a.author || 'zzz').localeCompare(b.author || 'zzz') || a.title.localeCompare(b.title);
      case 'pages':
        return b.pageCount - a.pageCount;
      case 'recent':
      default:
        return b.addedAt - a.addedAt;
    }
  });
}
