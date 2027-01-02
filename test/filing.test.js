import { spawnSync } from 'node:child_process'
import test from 'node:test'
import assert from 'node:assert/strict'
import { read, renderFiling, visible } from '../src/filing.js'

process.env.SEC_USER_AGENT = 'Example research contact@example.org'
const link = 'https://www.sec.gov/Archives/edgar/data/12/000000000125000004/0000000001-25-000004-index.html'
const folder = link.replace(/[^/]*$/, '')
const header = '<SEC-DOCUMENT>0000000001-25-000004.txt : 20250506\n<SEC-HEADER>\nACCESSION NUMBER:\t\t0000000001-25-000004\nCONFORMED SUBMISSION TYPE:\t8-K\n' +
  'CONFORMED PERIOD OF REPORT:\t20250429\nFILED AS OF DATE:\t\t20250506\n' + [['PARENT CO', 11], ['SWITCHYARD LANTERN CO', 12]].map(([name, cik]) =>
    '\nFILER:\n\n\tCOMPANY DATA:\t\n\t\tCOMPANY CONFORMED NAME:\t\t\t' + name + '\n\t\tCENTRAL INDEX KEY:\t\t\t00000000' + cik + '\n').join('') + '</SEC-HEADER>\n'
const part = (type, text, name = type.toLowerCase() + '.htm') => '<DOCUMENT>\n<TYPE>' + type + '\n<SEQUENCE>1\n' + (name && '<FILENAME>' + name + '\n') +
  '<DESCRIPTION>About ' + type + '\n<TEXT>\n' + text + '\n</TEXT>\n</DOCUMENT>\n'
const filing = header + part('8-K', '<XBRL><html><head><title>x</title></head><body><p>Item 2.01 Completed.</p></body></html></XBRL>') +
  part('EX-10.1', '<PDF>\nbegin 644 a.pdf\nM)5!$1BTQ\nend\n</PDF>', 'a.pdf') + part('EX-99.1', '<html><p>Press release</p></html>') +
  part('GRAPHIC', 'begin 644 a.jpg\nM_]C_X\nend') + part('EX-99.10', '<p>Slides</p>') + part('EX-101.SCH', '<XBRL>schema</XBRL>')
const answer = (body = filing) => async url => {
  assert.equal(url, folder + '0000000001-25-000004.txt')
  return new Response(body)
}

test('a filing comes with its dates, its company and a list of exhibits', async () => {
  const { documents, ...rest } = await read(link, undefined, answer())
  assert.deepEqual(rest, { schemaVersion: 1, mode: 'read', entity: { cik: '0000000012', name: 'SWITCHYARD LANTERN CO' }, form: '8-K',
    accession: '0000000001-25-000004', filed: '2025-05-06', report: '2025-04-29', url: link, warnings: [] })
  assert.deepEqual(documents[0], { type: '8-K', description: 'About 8-K', characters: 20, url: folder + '8-k.htm', text: 'Item 2.01 Completed.' })
  assert.deepEqual(documents.map(d => d.type), ['8-K', 'EX-10.1', 'EX-99.1', 'EX-99.10'])
  assert.ok(documents.slice(1).every(d => !('text' in d)))
})
test('an exhibit is chosen by its number', async () => {
  const chosen = async exhibit => (await read(link, exhibit, answer())).documents.filter(d => 'text' in d).map(d => d.type)
  assert.deepEqual(await chosen('99.1'), ['EX-99.1'])
  assert.deepEqual(await chosen('ex-99'), ['EX-99.1', 'EX-99.10'])
  await assert.rejects(read(link, '9', answer()), /No exhibit 9 in this filing\. It has EX-10\.1, EX-99\.1, EX-99\.10\./)
  assert.match(renderFiling(await read(link, '10.1', answer())), /--- EX-10\.1 ---\nThis document has no text, only pictures or a PDF\. Open .*\/a\.pdf$/)
})
test('the link of an exhibit shows this exhibit', async () => {
  const chosen = async (url, exhibit, words) => (await read(url, exhibit, answer(), words)).documents.filter(d => 'text' in d || d.places).map(d => d.type)
  assert.deepEqual(await chosen(folder + 'ex-99.1.htm'), ['EX-99.1'])
  assert.deepEqual(await chosen('https://www.sec.gov/ix?doc=' + new URL(folder).pathname + 'ex-99.10.htm#part'), ['EX-99.10'])
  assert.deepEqual(await chosen(folder + 'ex-99.1.htm', '99.10'), ['EX-99.10'])
  assert.deepEqual(await chosen(folder + 'ex-99.1.htm', undefined, 'press release'), ['EX-99.1'])
  await assert.rejects(chosen(folder + 'ex-99.1.htm', undefined, 'slides'), /No text with "slides" in EX-99\.1 of 0000000001-25-000004\./)
  // The link of the form stands for the whole filing.
  assert.deepEqual(await chosen(folder + '8-k.htm'), ['8-K'])
  assert.deepEqual(await chosen(folder + '8-k.htm', undefined, 'press release'), ['8-K', 'EX-10.1', 'EX-99.1', 'EX-99.10'])
})
test('the text is what a browser shows', () => {
  for (const [html, text] of [
    ['<p>Company&#146;s &ldquo;plan&rdquo;&nbsp;&mdash; caf&eacute; &amp; &#8364;5 &#x2022; &unknown;</p>', 'Company’s “plan” — café & €5 • &unknown;'],
    ['<div style="display:none"><ix:header><div>0000000012</div></ix:header></div><div>Seen</div>', 'Seen'],
    ['<P STYLE="DISPLAY: none">open <p>Paragraph</p>', 'open\nParagraph'],
    ['<!-- a > b --><style>p { color: red }</style>A<br>\n  long\n  line<!-- never closed <p>', 'A\nlong line'],
    ['<table><tr><td>Net loss</td><td></td><td>$</td><td>(1,250</td><td>)</td><td>12.5</td><td>%</td></tr><tr><td><p>Cash</p></td><td><p>$ 7</p></td></tr></table>After',
      'Net loss  $(1,250)  12.5%\nCash  $7\nAfter'],
    ['<p>Bell&#7;and &#27;[31mred&#x200b;</p>', 'Belland [31mred']
  ]) assert.equal(visible(html), text)
})
test('filings from before 2001 keep their layout', async () => {
  const body = header + part('8-K', '\n\n                FORM 8-K   \n\n\n\n<TABLE>\n<CAPTION>\n<S>          <C>\nRevenue      1,250\n</TABLE>\n<PAGE>\nItem 5. Other', '')
  const [document] = (await read(link, undefined, answer(body))).documents
  assert.equal(document.text, '                FORM 8-K\n\nRevenue      1,250\n\nItem 5. Other')
  assert.equal(document.url, folder + '0000000001-25-000004.txt')
})
test('a very large filing is read in part, with a warning', async () => {
  const large = header + part('8-K', '<p>Item 8.01</p>') + part('GRAPHIC', 'M'.repeat(17 * 1024 * 1024)) + part('EX-99.1', '<p>Lost</p>')
  const { documents, warnings } = await read(link, undefined, answer(large))
  assert.deepEqual(documents.map(d => d.type), ['8-K'])
  assert.match(warnings.join(), /first 16 MiB.*missing from the list\./)
  assert.match((await read(link, undefined, answer(large), 'item')).warnings.join(), /first 16 MiB.*were not searched\./)
  await assert.rejects(read(link, undefined, answer(large), 'lost'), /Only the first 16 MiB of this filing were searched\./)
})
test('other links and answers are refused', async () => {
  const none = async () => assert.fail('no request expected')
  for (const other of ['https://example.org/', 'https://www.sec.gov/edgar/search/', '320193', '']) await assert.rejects(read(other, undefined, none), /Expected the link/)
  await assert.rejects(read(link, undefined, answer('<html>Not found</html>')), /Expected an EDGAR submission/)
  // The address is always built anew, so a link can't lead to another site.
  assert.equal((await read('https://evil.example/edgar/data/12/0000000001-25-000004.txt', undefined, answer())).url, link)
})
test('read shows the form and names its exhibits', () => {
  const mock = 'data:text/javascript,' + encodeURIComponent('globalThis.fetch=async()=>new Response(' + JSON.stringify(filing) + ')')
  const { stdout, status } = spawnSync(process.execPath, ['--import', mock, 'src/cli.js', 'read', link], { encoding: 'utf8' })
  assert.equal(status, 0)
  assert.equal(stdout, ['SWITCHYARD LANTERN CO  ·  CIK 0000000012', '8-K  ·  filed 2025-05-06  ·  report 2025-04-29  ·  0000000001-25-000004', link, '',
    '8-K  20 characters  About 8-K', 'EX-10.1  0 characters  About EX-10.1', 'EX-99.1  13 characters  About EX-99.1', 'EX-99.10  6 characters  About EX-99.10',
    'To read an exhibit, add for example --exhibit 99.1', '', '--- 8-K ---', 'Item 2.01 Completed.', ''].join('\n'))
})
test('a search shows the paragraphs with the words, in the form and its exhibits', async () => {
  const body = header + part('8-K', '<p>Item 8.01</p><p>There is substantial doubt about the Company&#8217;s plan.</p><p>Signature</p>') +
    part('EX-99.1', '<p>Substantial\n doubt &#8212; twice, substantial doubt.</p><p>About us</p><p>No substantial doubt remains.</p>') + part('EX-99.2', '<p>Slides</p>')
  const found = async (words, exhibit) => (await read(link, exhibit, answer(body), words)).documents.map(({ type, places, text }) => {
    assert.equal(text, undefined)
    return [type, places]
  })
  const [first, ...others] = ['There is substantial doubt about the Company’s plan.', 'Substantial doubt — twice, substantial doubt.', 'No substantial doubt remains.']
  assert.deepEqual(await found('SUBSTANTIAL  doubt'), [['8-K', [first]], ['EX-99.1', others], ['EX-99.2', []]])
  assert.deepEqual(await found("the company's plan"), [['8-K', [first]], ['EX-99.1', []], ['EX-99.2', []]])
  assert.deepEqual(await found('doubt - twice', '99.1'), [['8-K', undefined], ['EX-99.1', [others[0]]], ['EX-99.2', undefined]])
  await assert.rejects(found('.*'), /No text with "\.\*" in 8-K, EX-99\.1, EX-99\.2 of 0000000001-25-000004\./)
  await assert.rejects(found('doubt', '99.2'), /No text with "doubt" in EX-99\.2 of /)
  const shown = renderFiling(await read(link, undefined, answer(body), 'substantial doubt'))
  assert.match(shown, new RegExp('--- 8-K ---\n' + first + '\n\n--- EX-99\\.1 ---\n' + others.join('\n…\n') + '$'))
  assert.doesNotMatch(shown, /To read an exhibit/)
})
test('a paragraph of a typewriter page has several lines', async () => {
  const body = header + part('8-K', '\nItem 5. Other\n\n  There is substantial\n  doubt about the plan.\n\nSignature\n', '')
  assert.deepEqual((await read(link, undefined, answer(body), 'substantial doubt')).documents[0].places, ['  There is substantial\n  doubt about the plan.'])
})
