import './styles.css';
import { getBridge } from './bridge';
import type { Book, Bookmark, InkStroke, Shelf } from './bridge';
import { Stage } from './scene/stage';
import { DEFAULT_ATMOSPHERE, parseAtmosphereSettings } from './scene/paper-presets';
import type { AtmosphereSettings } from './scene/paper-presets';
import { extractPdfMetadata } from './reader/pdf-meta';
import { openBookSource, type PageSource } from './reader/pdf-engine';
import { exportAnnotatedPdf } from './reader/export-pdf';
import { LibraryUI } from './ui/library-ui';
import type { SortMode } from './ui/library-ui';
import { ReaderUI } from './ui/reader-ui';
import { AtmosphereUI } from './ui/atmosphere-ui';
import { filterAndSortBooks } from './ui/library-filters';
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
  let readerBook: Book | null = null;
  let activeSource: PageSource | null = null;
  let marksByPage: Record<number, InkStroke[]> = {};
  let bookBookmarks: Bookmark[] = [];
  let openingBook = false;
  let pageSaveTimer: number | null = null;
  let pendingSavePage: { bookId: string; page: number } | null = null;
  let candleWasFinished = false;
  let runtimeLabel = '';

  const flushPendingPageSave = (): void => {
    if (pageSaveTimer !== null) {
      window.clearTimeout(pageSaveTimer);
      pageSaveTimer = null;
    }
    if (!pendingSavePage) return;
    const { bookId, page } = pendingSavePage;
    pendingSavePage = null;
    void bridge
      .updateBook(bookId, { currentPage: page })
      .then((updated) => {
        allBooks = allBooks.map((b) => (b.id === bookId ? updated : b));
        if (readerBook?.id === bookId) {
          readerBook = updated;
        }
      })
      .catch((err) => {
        console.warn('Failed to persist currentPage:', err);
      });
  };

  const schedulePageSave = (bookId: string, page: number): void => {
    pendingSavePage = { bookId, page };
    allBooks = allBooks.map((b) => (b.id === bookId ? { ...b, currentPage: page } : b));
    if (readerBook?.id === bookId) {
      readerBook = { ...readerBook, currentPage: page };
    }
    if (pageSaveTimer !== null) {
      window.clearTimeout(pageSaveTimer);
    }
    pageSaveTimer = window.setTimeout(() => {
      flushPendingPageSave();
    }, 350);
  };

  const getDefaultShelfId = (): string | null => {
    if (activeShelfId !== 'all') return activeShelfId;
    return shelves[0]?.id ?? null;
  };

  const getFilteredBooks = (): Book[] =>
    filterAndSortBooks(allBooks, {
      activeShelfId,
      searchQuery,
      sortMode,
    });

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
      void openBookInReader(book);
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

  const readerUI = new ReaderUI({
    onClose: () => closeReader(),
    onPrevSpread: () => {
      void stage.prevSpread();
    },
    onNextSpread: () => {
      void stage.nextSpread();
    },
    onGoToPage: (page) => {
      void stage.goToPage(page);
    },
    onZoomChange: (zoom) => {
      stage.setZoom(zoom);
    },
    onInkToolChange: (tool) => {
      stage.setInkTool(tool);
    },
    onUndoInk: () => {
      stage.undoInk();
    },
    onRedoInk: () => {
      stage.redoInk();
    },
    onLoupeToggle: (enabled) => {
      stage.setLoupeEnabled(enabled);
    },
    onSearch: async (query) => {
      if (!activeSource) return [];
      return activeSource.searchText(query);
    },
    onToggleBookmark: async (page) => {
      if (!readerBook) return;
      try {
        const existing = bookBookmarks.find((b) => b.page === page);
        if (existing) {
          await bridge.deleteBookmark(existing.id);
          bookBookmarks = bookBookmarks.filter((b) => b.id !== existing.id);
          readerUI.setBookmarks(bookBookmarks);
          ui.showToast(`Removed bookmark on Page ${page}`);
        } else {
          const created = await bridge.addBookmark(readerBook.id, page, `Page ${page}`);
          bookBookmarks = [...bookBookmarks, created];
          readerUI.setBookmarks(bookBookmarks);
          ui.showToast(`Bookmarked Page ${page}`);
        }
      } catch (err) {
        ui.showToast(`Bookmark error: ${err instanceof Error ? err.message : String(err)}`, 'error');
      }
    },
    onDeleteBookmark: async (id) => {
      try {
        await bridge.deleteBookmark(id);
        bookBookmarks = bookBookmarks.filter((b) => b.id !== id);
        readerUI.setBookmarks(bookBookmarks);
      } catch (err) {
        ui.showToast(`Could not delete bookmark: ${err instanceof Error ? err.message : String(err)}`, 'error');
      }
    },
    onExportPdf: async () => {
      if (!readerBook || !activeSource) return;
      readerUI.setExportBusy(true);
      try {
        const savedPath = await exportAnnotatedPdf(readerBook, activeSource, marksByPage, bridge);
        if (savedPath) {
          ui.showToast(`Exported annotated PDF: ${savedPath}`);
        }
      } catch (err) {
        ui.showToast(`Export failed: ${err instanceof Error ? err.message : String(err)}`, 'error');
      } finally {
        readerUI.setExportBusy(false);
      }
    },
  });

  const atmosphereUI = new AtmosphereUI({
    onChange: (next: AtmosphereSettings) => {
      stage.applyAtmosphere(next);
      void bridge.setSetting('atmosphere', JSON.stringify(next)).catch((err) => {
        console.warn('Failed to persist atmosphere settings:', err);
      });
    },
    onStartCandleTimer: (minutes) => {
      candleWasFinished = false;
      stage.startCandleTimer(minutes);
      ui.showToast(`Candle lit for ${minutes} minutes`);
    },
    onStopCandleTimer: () => {
      stage.stopCandleTimer();
      ui.showToast('Candle extinguished');
    },
  });

  const openBookInReader = async (book: Book): Promise<void> => {
    if (openingBook || readerBook?.id === book.id) return;
    openingBook = true;
    try {
      const latestBook = allBooks.find((b) => b.id === book.id) ?? book;
      readerBook = latestBook;
      selectedBookId = null;
      stage.selectBook(null);
      ui.setShelfModeVisible(false);
      readerUI.show(latestBook);

      const [source, loadedMarks, loadedBookmarks] = await Promise.all([
        openBookSource(latestBook, bridge),
        bridge.listBookMarks(latestBook.id),
        bridge.listBookmarks(latestBook.id),
      ]);
      activeSource = source;
      marksByPage = { ...loadedMarks };
      bookBookmarks = loadedBookmarks;
      readerUI.setBookmarks(bookBookmarks);

      await stage.openBook(latestBook, source);
      stage.loadBookMarks(marksByPage);

      const now = Date.now();
      void bridge
        .updateBook(latestBook.id, { lastOpenedAt: now })
        .then((updated) => {
          allBooks = allBooks.map((b) => (b.id === latestBook.id ? updated : b));
          if (readerBook?.id === latestBook.id) {
            readerBook = updated;
          }
        })
        .catch((err) => {
          console.warn('Failed to persist lastOpenedAt:', err);
        });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error('Failed to open book:', err);
      readerBook = null;
      stage.closeBook();
      readerUI.hide();
      ui.setShelfModeVisible(true);
      refreshView();
      ui.showToast(`Could not open "${book.title}": ${msg}`, 'error');
    } finally {
      openingBook = false;
    }
  };

  const closeReader = (): void => {
    if (!readerBook && !readerUI.isVisible()) return;
    flushPendingPageSave();
    stage.setInkTool('none');
    stage.setLoupeEnabled(false);
    stage.closeBook();
    stage.selectBook(null);
    selectedBookId = null;
    readerBook = null;
    activeSource = null;
    marksByPage = {};
    bookBookmarks = [];
    readerUI.hide();
    ui.setShelfModeVisible(true);
    refreshView();
  };

  stage.onBookHover((book) => {
    if (!readerBook) {
      ui.setHoveredBook(book);
    }
  });

  stage.onBookSelect((book) => {
    if (readerBook) return;
    selectedBookId = book?.id ?? null;
    ui.setInspectedBook(book);
  });

  stage.onPageChange(({ leftPage, rightPage, pageCount }) => {
    if (!readerBook) return;
    readerUI.setSpread(leftPage, rightPage, pageCount);
    schedulePageSave(readerBook.id, leftPage);
  });

  stage.onZoomChange((zoom) => {
    if (!readerBook) return;
    readerUI.setZoom(zoom);
  });

  stage.onMarksChange((bookId, page, strokes) => {
    if (strokes.length > 0) {
      marksByPage[page] = strokes;
    } else {
      delete marksByPage[page];
    }
    void bridge.savePageMarks(bookId, page, strokes).catch((err) => {
      console.warn('Failed to persist ink marks:', err);
    });
  });

  stage.onInkHistoryChange((state) => {
    readerUI.setInkHistory(state);
  });

  stage.onCandleTick((state) => {
    atmosphereUI.setCandleState(state);
    if (state.finished && !candleWasFinished) {
      candleWasFinished = true;
      const pageWord = state.pagesRead === 1 ? 'page' : 'pages';
      ui.showToast(`Candle burned down — ${state.pagesRead} ${pageWord} read this sitting`);
    } else if (!state.finished) {
      candleWasFinished = false;
    }
  });

  canvas.addEventListener('dblclick', () => {
    if (readerBook || !selectedBookId) return;
    const book = allBooks.find((b) => b.id === selectedBookId);
    if (book) {
      void openBookInReader(book);
    }
  });

  try {
    const [info, loadedShelves, loadedBooks, rawAtmosphere] = await Promise.all([
      bridge.getAppInfo(),
      bridge.listShelves(),
      bridge.listBooks(),
      bridge.getSetting('atmosphere'),
    ]);

    const atmosphere = parseAtmosphereSettings(rawAtmosphere);
    atmosphereUI.setSettings(atmosphere);
    stage.applyAtmosphere(atmosphere);

    shelves = loadedShelves;
    allBooks = loadedBooks;
    runtimeLabel =
      bridge.mode === 'tauri'
        ? `Desktop · ${info.platform}`
        : `Web Preview · v${info.version}`;

    refreshView();
  } catch (err) {
    atmosphereUI.setSettings(DEFAULT_ATMOSPHERE);
    stage.applyAtmosphere(DEFAULT_ATMOSPHERE);
    const msg = err instanceof Error ? err.message : String(err);
    ui.setStatus(`Bridge error: ${msg}`);
    ui.showToast(`Failed to load library: ${msg}`, 'error');
  }

  window.addEventListener('beforeunload', () => stage.dispose());
}

void bootstrap();
