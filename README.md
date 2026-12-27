# Your Ketab

A lightweight **3D Desktop Bookshelf & Reader** for Windows and Linux, built with **Rust + Tauri v2** and a zero-bundler native ES-module Three.js frontend.

## Credits & Upstream Inspiration

The 3D bookshelf, tactile open-book shaders, lighting, and whisper-quiet UI are based on **[Folio](https://github.com/proclus381/folio)** by [`proclus381`](https://github.com/proclus381).

While Folio is built for the web / Electron, **Your Ketab** re-imagines it as a **lightweight native Rust (Tauri v2) desktop application** — using the OS WebView instead of shipping a bundled Chromium runtime — and extends it with desktop-first capabilities and full Arabic RTL support.

## Highlights

- **Lightweight Rust + Tauri v2 Shell**: Native Windows (`.exe` / `.msi`) and Linux (`.deb` / `.AppImage`) desktop builds without Electron's memory and bundle overhead.
- **~1 MB Binary Delta Auto-Updater**: Built-in Rust updater using `zstd` binary patches with SHA-256 verification, quiet startup update checks, and automatic full-binary fallback.
- **Native Arabic RTL 3D Reading**: True right-to-left 3D spread layout, logical `1..N` page numbering, offline `IBM Plex Sans Arabic` font, and layout-independent keyboard shortcuts (`e.code`).
- **Open With & Disk-Backed Reading**: Registers `.pdf` and `.epub` with Windows Open With automatically, opens external files directly from disk without duplicating them into IndexedDB, tracks `Recent` files, matches already-imported Library books automatically, and lets you save any file with one click (`Save to Library`).
- **Tactile 3D Shelf & Reader**: Procedural cloth/leather bindings, micro-fiber paper relief, room & desk/candle lighting, 3-zone tap-to-zoom, precision touchpad pinch/pan, ink & highlighter annotations, reading glass, offline EPUB/TXT/Markdown typesetter, and Backup/Restore.

## Download

Grab the latest Windows or Linux installer from **[GitHub Releases](https://github.com/Mohaythem/your-ketab/releases/latest)**.

Once installed, future updates download directly inside **Settings → Updates** as tiny delta patches.

## Development

```bash
# Install dependencies
pnpm install

# Run frontend dev server (http://localhost:1420)
pnpm dev

# Verify & build frontend (zero-bundler ES modules -> dist/)
pnpm build

# Run frontend tests
pnpm test

# Run Rust checks & tests
cd src-tauri && cargo check --all-targets && cargo test
```

## License

Licensed under the [GNU General Public License v3.0](LICENSE).
