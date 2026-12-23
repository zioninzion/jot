import { getCM } from '@replit/codemirror-vim';

/** Show another note. Vim's jump list outlives the note, and its marks would point into the
 *  new one: past the end of a shorter note, gg or G failed and the key was typed instead. */
export function showState(view, state) {
  for (const mark of Object.values(getCM(view)?.marks || {})) mark.offset = null;
  view.setState(state);
}
