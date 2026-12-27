// Shared line icons for browser controls. AppKit supplies the Mac toolbar symbols.
const paths = {
  find: 'M20.5 20.5 16 16 M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0Z',
  compose: 'M20 13v5a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3h5 M9 15l1-4 9-9 3 3-9 9-4 1Z M17 4l3 3',
  idea: 'M9 17c0-3-4-3.5-4-8a7 7 0 1 1 14 0c0 4.5-4 5-4 8Z M10 20h4 M11 22h2',
  help: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0Z M9 9a3 3 0 1 1 5 2.2c-1.2.9-2 1.3-2 2.8 M12 17h.01',
  back: 'm15 4-8 8 8 8',
  folder: 'M2 7V5a2 2 0 0 1 2-2h5l3 3h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2Z M2 9h20',
  addFolder: 'M2 7V5a2 2 0 0 1 2-2h5l3 3h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2Z M9 13h6 M12 10v6',
  lock: 'M6 11h12q2 0 2 2v6q0 2-2 2H6q-2 0-2-2v-6q0-2 2-2Z M8 11V7a4 4 0 0 1 8 0v4 M12 15v2',
  trash: 'M3 6h18 M9 6V3h6v3 M5 6l1 14q0 1 2 1h8q2 0 2-1l1-14 M10 10v7 M14 10v7',
  sort: 'M7 4v16 M3 16l4 4 4-4 M17 20V4 M13 8l4-4 4 4',
  clear: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0 M9 9l6 6 M15 9l-6 6',
  list: 'M8 5h13M8 12h13M8 19h13 M3 5h.5M3 12h.5M3 19h.5',
  pin: 'm15 3 6 6-2 1-5 4-1 5-8-8 5-1 4-5Z M9 15l-6 6',
  clock: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0 M12 6v6l4 2',
  note: 'M6 2h8l5 5v13q0 2-2 2H6q-2 0-2-2V4q0-2 2-2Z M13 2v6h6 M8 12h7 M8 16h5',
  book: 'M12 6Q7 2 2 5v14q5-3 10 1 5-4 10-1V5q-5-3-10 1v14',
  panel: 'M5 4h14q3 0 3 3v10q0 3-3 3H5q-3 0-3-3V7q0-3 3-3Z M9 4v16 M5 8h1 M5 11h1',
  settings: 'M3 6h7m4 0h7 M3 12h12m4 0h2 M3 18h2m4 0h12 M14 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0 M19 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0 M9 18a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
  undo: 'M10 5 3 11l7 6 M4 11h10q7 0 7 8',
  redo: 'm14 5 7 6-7 6 M20 11H10q-7 0-7 8',
  check: 'm4 12 5 5L20 6',
  eye: 'M2 12Q12-3 22 12 12 27 2 12Z M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  share: 'M12 15V2m-4 4 4-4 4 4 M7 9H4v12h16V9h-3',
  quote: 'M9 6H3v7h6q0 4-5 6 M21 6h-6v7h6q0 4-5 6',
  expand: 'M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5',
  chevron: 'm9 6 6 6-6 6',
};
export function icon(name) {
  return `<svg class="glyph" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[name]}"/></svg>`;
}

export function iconButton(id, name, label) {
  const b = document.getElementById(id);
  b.innerHTML = icon(name);
  b.setAttribute('aria-label', label);
  b.title = label;
}

// Move the reflection with the contact point. Never intercept a scroll or a text selection.
const still = matchMedia('(prefers-reduced-motion: reduce)');
document.addEventListener('pointerdown', e => {
  if (still.matches) return;
  const b = e.target.closest('button, .glass, .row, .pick, summary');
  if (!b) return;
  const rect = b.getBoundingClientRect();
  b.style.setProperty('--glint', (e.clientX - rect.left) + 'px');
}, { passive: true });
