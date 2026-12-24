export type IconName =
  | 'plus'
  | 'filePlus'
  | 'folder'
  | 'arrange'
  | 'shelfBack'
  | 'chevronLeft'
  | 'chevronRight'
  | 'search'
  | 'bookmark'
  | 'export'
  | 'atmosphere'
  | 'zoomOut'
  | 'zoomIn'
  | 'pen'
  | 'pencil'
  | 'highlighter'
  | 'eraser'
  | 'undo'
  | 'redo'
  | 'loupe';

const ICON_PATHS: Record<IconName, string> = {
  plus: '<path d="M8 3.2v9.6M3.2 8h9.6"/>',
  filePlus: '<path d="M4 2.5h5.2L12.5 5.8V13a1 1 0 0 1-1 1h-7.5a1 1 0 0 1-1-1V3.5a1 1 0 0 1 1-1z"/><path d="M9 2.5V6h3.5"/><path d="M8 8v3.5M6.25 9.75h3.5"/>',
  folder: '<path d="M2.5 4.5a1 1 0 0 1 1-1h3.2l1.3 1.5h4.5a1 1 0 0 1 1 1v6.2a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1V4.5z"/>',
  arrange: '<path d="M3 4.5h10M3 8h10M3 11.5h10"/><circle cx="6" cy="4.5" r="1.4" fill="currentColor" stroke="none"/><circle cx="10.5" cy="8" r="1.4" fill="currentColor" stroke="none"/><circle cx="7.2" cy="11.5" r="1.4" fill="currentColor" stroke="none"/>',
  shelfBack: '<path d="M10.5 3.8L5.5 8l5 4.2"/><path d="M5.8 8h7.4"/>',
  chevronLeft: '<path d="M9.8 3.8L5.6 8l4.2 4.2"/>',
  chevronRight: '<path d="M6.2 3.8L10.4 8l-4.2 4.2"/>',
  search: '<circle cx="7.2" cy="7.2" r="4.4"/><path d="M10.5 10.5L14 14"/>',
  bookmark: '<path d="M4.5 2.5h7a1 1 0 0 1 1 1v10.5l-4.5-3-4.5 3V3.5a1 1 0 0 1 1-1z"/>',
  export: '<path d="M8 2.5v7.5"/><path d="M5.2 5.3L8 2.5l2.8 2.8"/><path d="M3 10.5v2a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1v-2"/>',
  atmosphere: '<circle cx="8" cy="8" r="3"/><path d="M8 1.8v1.4M8 12.8v1.4M1.8 8h1.4M12.8 8h1.4M3.6 3.6l1 1M11.4 11.4l1 1M12.4 3.6l-1 1M4.6 11.4l-1 1"/>',
  zoomOut: '<path d="M3.5 8h9"/>',
  zoomIn: '<path d="M8 3.5v9M3.5 8h9"/>',
  pen: '<path d="M11.8 2.6l1.6 1.6-7.2 7.2-2.6.8.8-2.6 7.4-7z"/><path d="M10.2 4.2l1.6 1.6"/>',
  pencil: '<path d="M3.2 12.8l2.5-.6 7.1-7.1a1.1 1.1 0 0 0-1.6-1.6L4.1 10.6l-.9 2.2z"/><path d="M9.8 4.6l1.6 1.6"/>',
  highlighter: '<path d="M9.5 2.8l3.7 3.7-5.7 5.7-3.2.5-.8-.8.5-3.2 5.5-5.9z"/><path d="M3 13.5h5.5"/>',
  eraser: '<path d="M6.4 13.2h6.1"/><path d="M3.2 9.4l5.2-5.2a1.4 1.4 0 0 1 2 0l2.4 2.4a1.4 1.4 0 0 1 0 2l-4.2 4.2H5.6L3.2 10.4a.7.7 0 0 1 0-1z"/>',
  undo: '<path d="M4 6.5H10a3.2 3.2 0 1 1 0 6.4H7"/><path d="M6.3 4.2L4 6.5l2.3 2.3"/>',
  redo: '<path d="M12 6.5H6a3.2 3.2 0 1 0 0 6.4h3"/><path d="M9.7 4.2L12 6.5 9.7 8.8"/>',
  loupe: '<circle cx="7" cy="7" r="4.5"/><path d="M10.4 10.4L14 14"/><path d="M7 5v4M5 7h4"/>',
};

export function renderIconSvg(name: IconName, size = 15): string {
  const inner = ICON_PATHS[name];
  return `<svg width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
}

export function hydrateIcons(root: ParentNode = document): void {
  const nodes = root.querySelectorAll<HTMLElement>('[data-icon]');
  for (const node of nodes) {
    const name = node.dataset.icon as IconName | undefined;
    if (!name || !(name in ICON_PATHS)) continue;
    const size = Number(node.dataset.iconSize) || 15;
    node.innerHTML = renderIconSvg(name, size);
  }
}
