import { spawnSync } from 'node:child_process'
import test from 'node:test'
import assert from 'node:assert/strict'
import { renderSearch, search } from '../src/search.js'

process.env.SEC_USER_AGENT = 'Example research contact@example.org'
const hit = (accession, filed, type, more = {}) => ({
  _id: accession + ':' + type.toLowerCase() + '.htm',
  _source: { form: '8-K', file_date: filed, period_ending: '2025-04-29', file_type: type, sequence: 2,
    display_names: ['PARENT CO  (CIK 0000000011)', 'SWITCHYARD LANTERN CO  (LAMP, LAMP-PA)  (CIK 0000000012)'], ...more }
})
const answers = (hits, seen = [], total = hits.length) => async url => {
  const query = new URL(url).searchParams
  seen.push(query)
  const from = Number(query.get('from'))
  return Response.json({ hits: { total: { value: total }, hits: hits.slice(from, from + 100) } })
}
const late = hit('0000000001-25-000009', '2025-05-22', '8-K/A', { form: '8-K/A' })
const early = hit('0000000001-25-000004', '2025-05-06', 'EX-99.1', { sequence: 3 })
const form = hit('0000000001-25-000004', '2025-05-06', '8-K', { sequence: 1 })

test('each filing is listed once, the oldest first, with the documents that have the words', async () => {
  const seen = []
  const result = await search('12', ' “substantial\n doubt” ', { through: '2025-12-31' }, answers([late, early, form], seen))
  const folder = 'https://www.sec.gov/Archives/edgar/data/12/000000000125000004/'
  assert.deepEqual(result.entity, { cik: '0000000012', name: 'SWITCHYARD LANTERN CO' })
  assert.deepEqual(result.counts, { filings: 2, documents: 3 })
  assert.deepEqual(result.filters, { since: '2001-01-01', through: '2025-12-31', form: null })
  assert.deepEqual(result.entries[0], { form: '8-K', accession: '0000000001-25-000004', filed: '2025-05-06', report: '2025-04-29',
    url: folder + '0000000001-25-000004-index.html',
    documents: [{ type: '8-K', url: folder + '8-k.htm' }, { type: 'EX-99.1', url: folder + 'ex-99.1.htm' }] })
  assert.equal(result.entries[1].form, '8-K/A')
  assert.equal(seen.length, 1)
  assert.equal(seen[0].get('q'), '"substantial doubt"')
  assert.equal(seen[0].get('ciks'), '0000000012')
  assert.match(renderSearch(result), /"substantial doubt" is in 3 documents of 2 filings[^]*Filed 2025-05-06 .*\n {2}in 8-K, EX-99\.1\n {2}https:/)
})
test('a sign is looked for in every way in which the index may have kept it', async () => {
  const asked = async words => {
    const seen = []
    await search(12, words, {}, answers([], seen))
    return seen[0].get('q').slice(1, -1).split('" OR "')
  }
  assert.deepEqual(await asked('plain words of U.S. law'), ['plain words of U.S. law'])
  for (const words of ["the Company's plan", 'the Company’s plan'])
    assert.deepEqual(await asked(words), ["the Company's plan", 'the Company’s plan', 'the Company s plan', 'the Company rsquo s plan'])
  assert.deepEqual(await asked('Crane & Hook'), ['Crane & Hook', 'Crane amp Hook'])
  for (const words of ['the “Plan” – 5®', 'the "Plan" – 5®'])
    assert.deepEqual(await asked(words), ['the Plan 5', 'the ldquo Plan rdquo ndash 5 reg'])
  assert.deepEqual(await asked('Café'), ['Café', 'Caf eacute'])
  assert.deepEqual(await asked(String.raw`a\'b`), ["a 'b", 'a ’b', 'a b', 'a rsquo b'])
})
test('a form can be written in a short way', async () => {
  const seen = []
  const other = hit('0000000001-25-000005', '2025-05-07', 'S-8', { form: 'S-8' })
  const { entries } = await search('12', 'doubt', { form: '8k,def14a' }, answers([late, other], seen))
  const asked = seen[0].get('forms').split(',')
  assert.ok(['8-K', 'DEF 14A'].every(name => asked.includes(name)))
  assert.deepEqual(entries.map(e => e.form), ['8-K/A'])
  await search('12', 'doubt', { form: 'all' }, answers([], seen))
  assert.equal(seen[1].has('forms'), false)
})
test('all pages are read, up to a limit, and a cut list says so', async () => {
  const many = n => Array.from({ length: n }, (_, i) => hit('0000000001-25-' + String(i).padStart(6, '0'), '2025-05-06', '8-K'))
  const seen = []
  const all = await search('12', 'doubt', {}, answers(many(230), seen))
  assert.equal(all.entries.length, 230)
  assert.deepEqual(seen.map(query => query.get('from')), ['0', '100', '200'])
  assert.deepEqual(all.warnings, [])
  const cut = await search('12', 'doubt', {}, answers(many(1000), [], 10000))
  assert.match(cut.warnings.join(), /Only 1000 of .*older ones can be missing/)
  // The last document of the first page comes again as the first of the second.
  const moved = await search('12', 'doubt', {}, answers([...many(100), many(100)[99]]))
  assert.deepEqual(moved.counts, { filings: 100, documents: 100 })
  assert.match(moved.warnings.join(), /Only 100 of at least 101/)
})
test('no match is no proof, and a wrong answer is never an empty result', async () => {
  const none = await search('12', 'doubt', { through: '1999-12-31' }, answers([]))
  assert.match(none.warnings.join(), /no proof.*begins with filings from 2001/)
  assert.equal(none.entity.name, null)
  await assert.rejects(search('12', 'doubt', {}, async () => Response.json({ message: 'x' })), /unexpected answer/)
  for (const words of ['', ' "" ', 'x'.repeat(201)]) await assert.rejects(search('12', words, {}, answers([])), /Expected some words/)
  await assert.rejects(search('Switchyard', 'doubt', {}, answers([])), /CIK/)
})
test('the command takes the words with or without quotes around them', () => {
  const mock = 'data:text/javascript,' + encodeURIComponent('globalThis.fetch=async url=>Response.json({hits:{total:{value:0},hits:[]},url})')
  const run = (...args) => spawnSync(process.execPath, ['--import', mock, 'src/cli.js', ...args], { encoding: 'utf8' })
  for (const words of [['substantial doubt'], ['substantial', 'doubt']])
    assert.equal(JSON.parse(run('search', '12', ...words, '--json').stdout).words, 'substantial doubt')
  for (const args of [['search', '12'], ['search', '12', 'doubt', '--item', '1.03'], ['sec', '12', '--find', 'doubt'], ['read', 'x', '--find', ' ']])
    assert.equal(run(...args).status, 2, args.join(' '))
})
