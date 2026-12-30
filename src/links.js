// Links in a note to what is not on the web: another note, "[name](Classes/Week%201.md)", written from the top
// of the notes folder; one in Apple Notes, "[name](applenotes:note/ID)"; and a file on the Mac,
// "[name](~/Documents/talk.pdf)". Spaces and brackets are written as %20, %28 and so on.
export const HERE = String.raw`applenotes:note\/[\w-]+|~\/[^\s)]+|(?![a-z][a-z\d+.-]*:|\/)[^\s)]+\.md`;
/** What a note can show, with ! before its link (pdf.js) */
export const SHOWN = /\.(pdf|jpe?g|png|gif|webp|hei[cf]|tiff?)$/i;
const ANY = new RegExp(String.raw`\[([^\]]+)\]\((https?:[^\s)]+|mailto:[^\s)]+|${HERE})\)`, 'gi');

/** The target of the link at a place in a line, or '' */
export function linkAt(line, at) {
  for (const m of line.matchAll(ANY)) if (at >= m.index && at <= m.index + m[0].length) return m[2];
  return '';
}

/** What a target is: {web}, {apple}, {file: from the home folder}, {note: its path in the notes folder}, or {} */
export function target(to) {
  if (/^(https?:|mailto:)/i.test(to)) return { web: to };
  if (!new RegExp(`^(?:${HERE})$`, 'i').test(to)) return {};
  if (/^applenotes:/i.test(to)) return { apple: to };
  let path;
  try { path = decodeURIComponent(to); } catch { return {}; }
  return path.startsWith('~/') ? { file: path.slice(2) } : { note: path };
}
