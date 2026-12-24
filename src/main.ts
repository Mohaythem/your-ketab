import './styles.css';
import { getBridge } from './bridge';
import type { Book, Shelf } from './bridge';
import { Stage } from './scene/stage';
import { extractPdfMetadata } from './reader/pdf-meta';
import { LibraryUI } from './ui/library-ui';
import type { SortMode } from './ui/library-ui';
import { SAMPLE_BOOKS } from './ui/sample-books';

async function bootstrap(): Promise<void> {
  const canvas = document.getElementById('stage') as HTMLCanvasElement | null;
  if (!canvas) throw new Error('Missing #stage canvas element');

  const stage = new Stage(canvas);
  const bridge = getBridge();

  let shelves: Shelf[] = [];
  let allBooks: Book[] = [];
  let activeShelfId = 'all';
  let sortMode: SortMode = 'recent';
  let searchQuery = '';
  let selectedBookId: string | null = null;
  let runtimeLabel = '';

  const getDefaultShelfId = (): string | null => {
    if (activeShelfId !== 'all') return activeShelfId;
    return shelves[0]?.id ?? null;
  };

  const getFilteredBooks = (): Book[] => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = allBooks.filter((book) => {
      if (activeShelfId !== 'all' && book.shelfId !== activeShelfId) {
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
      switch (sortMode) {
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
  };

  const refreshView = (): void => {
    const visible = getFilteredBooks();
    const hasFilter = activeShelfId !== 'all' || searchQuery.trim().length > 0;
    ui.setShelves(shelves, activeShelfId);
    ui.setBookCounts(allBooks.length, visible.length, hasFilter);
    stage.setBooks(visible);

    if (selectedBookId) {
      const stillVisible = visible.find((b) => b.id === selectedBookId) ?? null;
      if (!stillVisible) {
        selectedBookId = null;
        stage.selectBook(null);
        ui.setInspectedBook(null);
      } else {
        ui.setInspectedBook(stillVisible);
      }
    }

    const shelfWord = shelves.length === 1 ? 'shelf' : 'shelves';
    const bookWord = allBooks.length === 1 ? 'book' : 'books';
    ui.setStatus(`${runtimeLabel} · ${allBooks.length} ${bookWord} across ${shelves.length} ${shelfWord}`);
  };

  const importPdfPaths = async (paths: string[]): Promise<void> => {
    if (paths.length === 0) return;
    ui.setBusy(true, `Importing ${paths.length} PDF${paths.length === 1 ? '' : 's'}…`);
    const targetShelfId = getDefaultShelfId();
    const existingPaths = new Set(allBooks.map((b) => b.filePath));
    let added = 0;
    let failed = 0;

    for (const filePath of paths) {
      if (existingPaths.has(filePath)) continue;
      try {
        const bytes = await bridge.readFileBytes(filePath);
        const meta = await extractPdfMetadata(bytes, filePath);
        const created = await bridge.addBook({
          title: meta.title,
          author: meta.author,
          filePath,
          format: 'pdf',
          pageCount: meta.pageCount,
          aspect: meta.aspect,
          spineColor: meta.spineColor,
          shelfId: targetShelfId,
          coverData: meta.coverData,
        });
        allBooks.push(created);
        existingPaths.add(filePath);
        added++;
      } catch (err) {
        failed++;
        console.error('Failed to import PDF:', filePath, err);
      }
    }

    ui.setBusy(false);
    refreshView();

    if (added > 0) {
      ui.showToast(`Added ${added} ${added === 1 ? 'book' : 'books'} to your shelf`);
    } else if (failed > 0) {
      ui.showToast(`Could not import ${failed} PDF${failed === 1 ? '' : 's'}`, 'error');
    } else {
      ui.showToast('Selected PDFs are already in your library');
    }
  };

  const importWebFiles = async (files: FileList): Promise<void> => {
    const fileArray = Array.from(files).filter((f) => f.name.toLowerCase().endsWith('.pdf'));
    if (fileArray.length === 0) {
      ui.showToast('Please select one or more PDF files', 'error');
      return;
    }

    ui.setBusy(true, `Importing ${fileArray.length} PDF${fileArray.length === 1 ? '' : 's'}…`);
    const targetShelfId = getDefaultShelfId();
    let added = 0;
    let failed = 0;

    for (const file of fileArray) {
      try {
        const buffer = await file.arrayBuffer();
        const meta = await extractPdfMetadata(buffer, file.name);
        const created = await bridge.addBook({
          title: meta.title,
          author: meta.author,
          filePath: `web://${file.name}`,
          format: 'pdf',
          pageCount: meta.pageCount,
          aspect: meta.aspect,
          spineColor: meta.spineColor,
          shelfId: targetShelfId,
          coverData: meta.coverData,
        });
        allBooks.push(created);
        added++;
      } catch (err) {
        failed++;
        console.error('Failed to import web PDF:', file.name, err);
      }
    }

    ui.setBusy(false);
    refreshView();

    if (added > 0) {
      ui.showToast(`Added ${added} ${added === 1 ? 'book' : 'books'} to your shelf`);
    }
    if (failed > 0) {
      ui.showToast(`Could not read ${failed} PDF${failed === 1 ? '' : 's'}`, 'error');
    }
  };

  const ui = new LibraryUI({
    onAddPdfs: () => {
      if (bridge.mode === 'web') {
        ui.openWebFilePicker();
        return;
      }
      void (async () => {
        try {
          const paths = await bridge.pickPdfFiles();
          await importPdfPaths(paths);
        } catch (err) {
          ui.showToast(`Could not open file picker: ${err instanceof Error ? err.message : String(err)}`, 'error');
        }
      })();
    },

    onAddFolder: () => {
      void (async () => {
        try {
          const folder = await bridge.pickFolder();
          if (!folder) return;
          ui.setBusy(true, 'Scanning folder for PDFs…');
          const paths = await bridge.scanPdfFolder(folder);
          if (paths.length === 0) {
            ui.setBusy(false);
            refreshView();
            ui.showToast('No PDF files found in that folder');
            return;
          }
          await importPdfPaths(paths);
        } catch (err) {
          ui.setBusy(false);
          refreshView();
          ui.showToast(`Folder scan failed: ${err instanceof Error ? err.message : String(err)}`, 'error');
        }
      })();
    },

    onWebFilesSelected: (files) => {
      void importWebFiles(files);
    },

    onLoadSampleBooks: () => {
      void (async () => {
        ui.setBusy(true, 'Shelving sample collection…');
        try {
          const targetShelfId = getDefaultShelfId();
          for (const seed of SAMPLE_BOOKS) {
            const created = await bridge.addBook({
              ...seed,
              shelfId: targetShelfId,
            });
            allBooks.push(created);
          }
          ui.showToast(`Loaded ${SAMPLE_BOOKS.length} sample books onto your shelf`);
        } catch (err) {
          ui.showToast(`Failed to load sample books: ${err instanceof Error ? err.message : String(err)}`, 'error');
        } finally {
          ui.setBusy(false);
          refreshView();
        }
      })();
    },

    onSelectShelf: (shelfId) => {
      activeShelfId = shelfId;
      refreshView();
    },

    onCreateShelf: async (name) => {
      try {
        const created = await bridge.createShelf(name);
        shelves.push(created);
        activeShelfId = created.id;
        refreshView();
        ui.showToast(`Created shelf "${created.name}"`);
      } catch (err) {
        ui.showToast(`Could not create shelf: ${err instanceof Error ? err.message : String(err)}`, 'error');
      }
    },

    onSortChange: (sort) => {
      sortMode = sort;
      refreshView();
    },

    onSearchChange: (query) => {
      searchQuery = query;
      refreshView();
    },

    onMoveBookToShelf: async (bookId, shelfId) => {
      try {
        const updated = await bridge.updateBook(bookId, { shelfId });
        allBooks = allBooks.map((b) => (b.id === bookId ? updated : b));
        refreshView();
        const shelfName = shelves.find((s) => s.id === shelfId)?.name ?? 'Unassigned';
        ui.showToast(`Moved to ${shelfName}`);
      } catch (err) {
        ui.showToast(`Could not update shelf: ${err instanceof Error ? err.message : String(err)}`, 'error');
      }
    },

    onDeleteBook: async (bookId) => {
      try {
        const removed = allBooks.find((b) => b.id === bookId);
        await bridge.deleteBook(bookId);
        allBooks = allBooks.filter((b) => b.id !== bookId);
        if (selectedBookId === bookId) {
          selectedBookId = null;
          stage.selectBook(null);
          ui.setInspectedBook(null);
        }
        refreshView();
        ui.showToast(removed ? `Removed "${removed.title}"` : 'Removed book from library');
      } catch (err) {
        ui.showToast(`Could not delete book: ${err instanceof Error ? err.message : String(err)}`, 'error');
      }
    },

    onOpenBook: (book) => {
      ui.showToast(`"${book.title}" — 3D Book Reader is coming in Wave 2`);
    },

    onCloseInspector: () => {
      selectedBookId = null;
      stage.selectBook(null);
      ui.setInspectedBook(null);
    },

    onClearFilters: () => {
      activeShelfId = 'all';
      searchQuery = '';
      ui.resetFilterControls();
      refreshView();
    },
  });

  stage.onBookHover((book) => {
    ui.setHoveredBook(book);
  });

  stage.onBookSelect((book) => {
    selectedBookId = book?.id ?? null;
    ui.setInspectedBook(book);
  });

  try {
    const [info, loadedShelves, loadedBooks] = await Promise.all([
      bridge.getAppInfo(),
      bridge.listShelves(),
      bridge.listBooks(),
    ]);

    shelves = loadedShelves;
    allBooks = loadedBooks;
    runtimeLabel =
      bridge.mode === 'tauri'
        ? `Desktop · ${info.platform}`
        : `Web Preview · v${info.version}`;

    refreshView();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    ui.setStatus(`Bridge error: ${msg}`);
    ui.showToast(`Failed to load library: ${msg}`, 'error');
  }

  window.addEventListener('beforeunload', () => stage.dispose());
}

void bootstrap();
