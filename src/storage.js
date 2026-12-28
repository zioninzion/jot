// The room the notes take, as the settings show it (storage.mjs counts it)

/** 38900000 -> "38.9 MB", in thousands as macOS and iOS count */
export function size(n) {
  if (n < 1000) return `${n} bytes`;
  const i = n < 999500 ? 0 : n < 999.5e6 ? 1 : 2, v = n / 1000 ** (i + 1);
  return `${v < 100 && i ? +v.toFixed(1) : Math.round(v)} ${['KB', 'MB', 'GB'][i]}`;
}

/** [[label, size], ...], the total first */
export const storageRows = (s) => [['All of jot’s notes', size(s.total)], [`${s.count.toLocaleString('en-US')} note${s.count === 1 ? '' : 's'}`, size(s.notes)], ['Earlier versions', size(s.history)], ['Trash', size(s.trash)], ['Other data', size(s.other)], ...(s.copy === null ? [] : [['Copy in iCloud Drive', size(s.copy)]])];
export const storageHtml = (s) => `<dl class="storage">${storageRows(s).map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>`;
