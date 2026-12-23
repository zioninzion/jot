// What "Try it yourself" in the tutorial works with. All of it is made up or public domain,
// and none of it is read from, or written to, your own notes.
import { setLoader } from './bible.js';

const KJV = `Gen. 1:1 In the beginning God created the heaven and the earth.
Gen. 1:3 And God said, Let there be light: and there was light.
Psa. 23:1 The LORD is my shepherd; I shall not want.
Psa. 119:105 Thy word is a lamp unto my feet, and a light unto my path.
Matt. 5:14 Ye are the light of the world. A city that is set on an hill cannot be hid.
John 1:1 In the beginning was the Word, and the Word was with God, and the Word was God.
John 1:4 In him was life; and the life was the light of men.
John 3:16 For God so loved the world, that he gave his only begotten Son, that whosoever believeth in him should not perish, but have everlasting life.
Rom. 10:17 So then faith cometh by hearing, and hearing by the word of God.
Rom. 12:5 So we, being many, are one body in Christ, and every one members one of another.
Eph. 1:7 In whom we have redemption through his blood, the forgiveness of sins, according to the riches of his grace;
Eph. 2:8 For by grace are ye saved through faith; and that not of yourselves: it is the gift of God:
Eph. 2:9 Not of works, lest any man should boast.
Eph. 4:4 There is one body, and one Spirit, even as ye are called in one hope of your calling;
Heb. 11:1 Now faith is the substance of things hoped for, the evidence of things not seen.
1 John 1:5 This then is the message which we have heard of him, and declare unto you, that God is light, and in him is no darkness at all.
1 John 1:7 But if we walk in the light, as he is in the light, we have fellowship one with another, and the blood of Jesus Christ his Son cleanseth us from all sin.`;

export const VERSES = KJV.split('\n').map((l) => /^(.*? \d+:\d+) /.exec(l)[1]);
const FOOTNOTES = {
  48: { // Ephesians, counting from 0
    '1:7': [['1', 'redemption', ['Practice footnote. In jot, your own footnotes appear here.']], ['2', 'riches', ['A second practice footnote, so that you can choose between them.']]],
    '2:8': [['1', 'grace', ['Practice footnote about this word.']]],
  },
};
setLoader(async (path) => {
  const notes = /^notes\/(\d+)\.json$/.exec(path);
  return notes ? { ok: true, json: async () => FOOTNOTES[notes[1]] || {} } : { ok: path === 'rcv.txt', text: async () => KJV };
});

export const HYMNS = [
  [313, 'Amazing grace! How sweet the sound', 'Amazing grace! How sweet the sound\nThat saved a wretch like me!\nI once was lost, but now am found,\nWas blind, but now I see.'],
  [499, 'Practice hymn of life', 'Practice words, first line\nPractice words, second line'],
  [1159, 'Practice hymn of grace', 'Practice words, first line\nPractice words, second line'],
];
export const SPEAKERS = ['Alex Lee', 'Sam Carter'];
export const QUOTES = [
  { who: 'nee', text: 'A practice excerpt about grace. Grace comes first, and our work follows.', cite: 'Practice book one, chapter 1' },
  { who: 'lee', text: 'A practice excerpt about the body. Many members share one life.', cite: 'Practice book two, chapter 3' },
  { who: 'ls', text: 'A practice excerpt about faith and grace. Hearing comes before faith.', cite: 'Practice study, message 4' },
];
export const COPIED = 'This is the paragraph you copied, for practice.';

export const NOTES = {
  'morning-meeting.md': '# Morning meeting\nI. Grace — Eph. 1:7\n    A. Saved by grace — Eph. 2:8\n        My own comment\nII. The Body — Eph. 4:4',
  'romans.md': '# Romans\nI. The gospel\n    A. Faith by hearing — Rom. 10:17\nII. One body — Rom. 12:5',
  'campus/light.md': '# Light\nI. God is light — 1 John 1:5\nII. We walk in the light — 1 John 1:7',
};

const pal = (bg, fg, accent, ref, quote, study, dim, faint, panel) => ({ background: bg, text: fg, 'main points': accent, verses: ref, quotes: quote, study, faded: dim, lines: faint, boxes: panel });
export const THEMES = {
  dark: pal('#0e1015', '#f1f2f6', '#ffcc56', '#91c4ff', '#a9b79a', '#6fb3a8', '#a3a7b1', '#33363e', '#262931'),
  black: pal('#000000', '#e8e4da', '#e0b062', '#8fb8d8', '#a9b79a', '#6fb3a8', '#a4a4aa', '#222222', '#0b0b0b'),
  light: pal('#f5f5f8', '#191a1f', '#975900', '#0066c5', '#4f6b3c', '#2c7d70', '#696a72', '#e1e1e6', '#ffffff'),
  sepia: pal('#f4ecd8', '#3b3226', '#8a4f12', '#31597d', '#5a6b3a', '#2c7d70', '#8f8169', '#e3d7bc', '#ece2c9'),
};
export const COLORS = { background: '--bg', text: '--fg', 'main points': '--accent', verses: '--ref', quotes: '--quote', study: '--study', faded: '--dim', lines: '--faint', boxes: '--panel' };
export const SIZES = { font: 'Iowan Old Style', size: '17', width: '70', margin: '20', spacing: '1.6' };

/** For each lesson, the note it starts with and some shortcuts worth combining */
export const PLAY = {
  start: ['', 'i, write a title, Enter, I. Faith, Esc. Then o for a line below, or A to add to this one'],
  edit: ['Faith comes by hearing\nHope does not fail\nLove never ends\nJoy in the morning\nPeace like a river', 'dd then p moves a line · 2dd then u · ciw, a new word, Esc, then w and . · /ho, Enter, n'],
  outline: ['# Faith\nI. Faith', 'A, Enter, Tab, some words, Enter, Tab · Enter twice for a paragraph, then Ctrl-J for the next point'],
  notes: ['I. Faith\n    A. Hearing the word\n        A comment of mine', 'gn on two different words · A then Ctrl-D · Ctrl-F, a note, Ctrl-F back'],
  read: ['# Hope\nI. Faith — Rom. 10:17\n    A. Hearing\n        My notes\n    B. Believing\nII. Hope\n    A. It does not fail', 'zc then j · zM then za · gb then gO, and gO again'],
  verses: ['I. Grace — Eph. 1:7\n    A. By faith — 2:8\nII. Faith — Rom. 10:17', 'gb, j, gb, then gB twice · gr on a verse · o, write John 3:16, Esc, gb'],
  insert: ['I. Grace — Eph. 1:7\nEph. 2:8-9\nII. Faith — Rom. 10:17', 'K, 1, 2, Enter · j to the bare reference, K, Enter · :Verse John 1:1'],
  phrase: ['I. Creation', ':Verse in the beginning, Space, j, Space, Enter · :Verse light · gl then /'],
  meeting: ['# Morning meeting\nI. Grace\nII. Faith', 'gd, gs, gh in any order · gs with sc, then again with + and a name · gS on point II · K on a hymn'],
  quotes: ['I. The Body\nII. Grace', 'Q grace, Space, j, Space, Enter · Q lee body, then l, then gf · gQ on the Find line'],
  study: ['I. The Body\n    A. One life\n    B. Many members\nII. The Spirit', 'ga, a question, Enter, an answer, Ctrl-J · Esc, go, j, ga · gA for a study note · gy then h'],
  files: ['# Morning meeting\nI. Grace — Eph. 1:7', 'gl, n for a new note · gl, r or m · gl, Space, Space, d, then t and Enter'],
  share: ['# Grace\nI. Grace — Eph. 1:7\n    A personal comment\nII. Faith — Rom. 10:17', 'gy then h, p, v and o, and compare them · change the note, then gy again'],
  theme: ['# Morning meeting\nI. Grace — Eph. 1:7\n    A comment\nII. Faith', ':theme, j, j, Enter · :theme, n, a name, change a color, :q · :theme sepia · Aa'],
  mac: ['# Morning meeting\nI. Grace\nII. Faith', 'Click the controls in any order, and type in the note between them'],
  tools: ['# Morning meeting\nI. Grace', 'jot ls · jot ls grace · jot romans · jot idea call Sam · jot import talk.docx campus · jot trash'],
};

/** What to look for before ticking a label of the shortcut guide, or '' for one that is not a key */
export function keyOf(label) {
  if (/^\d–\d$/.test(label)) return '1';
  if (/^:\S/.test(label)) return label.split(' ')[0];
  if (/^[/?]word$/.test(label)) return label[0];
  if (/^jot\b/.test(label)) return label.split(' ').slice(0, 2).join(' ').replace(/^jot phone off$/, 'jot phone');
  if (label === '5G' || label === '^1' || label === 'Enter twice' || label === 'Aa' || label === 'Show / Hide study') return label;
  if (/^(Ctrl-.|Shift-Tab|Cmd-\S+|Enter|Esc|Tab|Space|↓|↑|g[ly] then .)$/.test(label)) return label;
  return /^(?:[a-zA-Z0^$.]|\]\]|\[\[|[gyzd][a-zA-Z?gdyw]|ciw)$/.test(label) ? label : '';
}
