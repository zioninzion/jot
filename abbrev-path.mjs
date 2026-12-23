import { homedir } from 'node:os';
import { join } from 'node:path';
export const ABBREV = process.env.JOT_ABBREV || join(homedir(), '.abbrev.vim');
