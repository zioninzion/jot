import test from 'node:test'
import assert from 'node:assert/strict'
import {bookToQuotes,formatQuote} from './quotes.js'

test('source, chapter and page breaks survive quote import',()=>{
  const [q,next]=bookToQuotes('---\njot: 2\ntitle: "Book"\nauthor: "Watchman Nee"\nvolume: "CWWN, vol. 1"\n---\n\n# Book\n\n## Chapter 1\n\n<!-- page 7 -->\n\n### Title\n\nA *word* <!-- page 8 -->here.\n\nNext.','file')
  assert.equal(formatQuote(q,'inline'),'"A *word* here." (Watchman Nee, CWWN, vol. 1, Book, Chapter 1, pp. 7–8)')
  assert.equal(next.loc,'Chapter 1, p. 8')
})
