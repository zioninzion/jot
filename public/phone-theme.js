// Runs before anything is drawn: iOS colors the status bar from the first thing it sees, and the
// saved settings (in IndexedDB) come too late for that. phone.js keeps this copy of the theme.
try {
  const kept = JSON.parse(localStorage.getItem('jot-theme'));
  if (kept) {
    const root = document.documentElement;
    const now = kept.device ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : kept.theme;
    root.dataset.theme = now;
    if (!kept.device) root.style.setProperty('--bg', kept.bg);
    document.querySelector('meta[name=theme-color]').content = kept.device ? { dark: '#0e1015', light: '#f5f5f8' }[now] : kept.bg;
  }
} catch { /* the page starts dark */ }
