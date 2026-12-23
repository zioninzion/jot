#!/usr/bin/env osascript -l JavaScript
// The Mac's own color wheel or font list, for a theme file in Vim.
//   pick.js color '#rrggbb'   prints the color chosen
//   pick.js font 'Georgia'    prints the font family chosen
ObjC.import('AppKit');
function run([what, now]) {
  const app = Application.currentApplication();
  app.includeStandardAdditions = true;
  app.activate();
  try {
    if (what === 'font') {
      const all = ObjC.deepUnwrap($.NSFontManager.sharedFontManager.availableFontFamilies).filter((f) => f[0] !== '.').sort();
      const got = app.chooseFromList(all, { withPrompt: 'Font for the preview', defaultItems: all.includes(now) ? [now] : [] });
      return got ? got[0] : '';
    }
    const rgb = [1, 3, 5].map((i) => parseInt(now.slice(i, i + 2), 16) / 255);
    return '#' + app.chooseColor({ defaultColor: rgb }).map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('');
  } catch (e) {
    if (e.errorNumber === -128) return ''; // Cancel
    throw e;
  }
}
