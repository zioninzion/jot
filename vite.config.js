import { readFile } from 'node:fs/promises';
import { ABBREV } from './abbrev-path.mjs';
import { rcvFiles } from './rcv.mjs';
import { hymnFiles } from './hymns.mjs';

// Serves ~/.abbrev.vim at /abbrev.vim during development (serve.mjs does it in production).
const abbrev = {
  name: 'abbrev',
  configureServer(s) {
    s.middlewares.use('/abbrev.vim', async (req, res) => {
      try { res.setHeader('Content-Type', 'text/plain; charset=utf-8'); res.end(await readFile(ABBREV)); }
      catch { res.statusCode = 404; res.end(); }
    });
  },
};
const rcv = {
  name: 'rcv',
  configureServer(s) {
    const files = rcvFiles(console.warn);
    s.middlewares.use(async (req, res, next) => {
      const body = (await files)[req.url.split('?')[0].slice(1)];
      if (body) res.end(body); else next();
    });
  },
  async generateBundle() {
    for (const [fileName, source] of Object.entries({ ...await rcvFiles((m) => this.warn(m)), ...await hymnFiles((m) => this.warn(m)) })) this.emitFile({ type: 'asset', fileName, source });
  },
};
export default { base: './', plugins: [abbrev, rcv], build: { target: 'es2022', modulePreload: false, rolldownOptions: { input: ['index.html', 'live.html', 'phone.html', 'term.html', 'tutorial.html'] } } };
