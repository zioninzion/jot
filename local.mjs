// Where the texts that are not part of jot are on this computer: local.json, which is gitignored
// (local.example.json shows the names). An environment variable wins over it.
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';

const file = new URL('local.json', import.meta.url);
const paths = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};

/** The path for a name in local.json, or '' when it is not set */
export const local = (name, env) => (process.env[env] || paths[name] || '').replace(/^~(?=\/)/, homedir());
