import test from 'node:test'
import assert from 'node:assert/strict'
import { load } from '../src/source.js'
import { build } from '../src/timeline.js'

process.env.SEC_USER_AGENT = 'Example research contact@example.org'
const fixture = (await load('demo')).root
const file = 'CIK0000000001-submissions-001.json'
function mockRoot(name = file) {
  return { ...fixture, filings: { ...fixture.filings, files: [{ name }] } }
}
test('fixed SEC host, no redirects, contact excluded from output, explicit partial scope', async () => {
  const x = build(await load('sec', '1', false, async (url, init) => {
    assert.equal(url, 'https://data.sec.gov/submissions/CIK0000000001.json')
    assert.equal(init.redirect, 'error')
    assert.equal(init.headers['User-Agent'], process.env.SEC_USER_AGENT)
    return Response.json(mockRoot())
  }))
  assert.equal(x.coverage.olderFilesOmitted, 1)
  assert.match(x.warnings[0], /partial/)
  assert.ok(!JSON.stringify(x).includes('contact@example'))
  assert.equal(x.entries[0].url, 'https://www.sec.gov/Archives/edgar/data/1/000000000125000001/0000000001-25-000001-index.html')
})
test('archive file contributes additional rows with provenance', async () => {
  const x = build(await load('sec', '1', true, async url => url.endsWith(file)
    ? Response.json({ form: ['8-K'], reportDate: [''], filingDate: ['2001-01-01'],
      accessionNumber: ['0000000001-01-000002'], items: [''] })
    : Response.json(mockRoot())))
  assert.equal(x.coverage.olderFilesOmitted, 0)
  assert.equal(x.entries.length, 5)
  assert.ok(x.entries[0].source.endsWith(file))
  assert.deepEqual(x.entries[0].items, [])
})
test('reject other identities, redirects in archive names and large archive lists', async () => {
  for (const obj of [{ ...fixture, cik: '2' }, mockRoot('../malicious'),
    mockRoot('CIK0000000002-submissions-001.json'),
    { ...fixture, filings: { ...fixture.filings, files: Array(13).fill({ name: file }) } }]) {
    await assert.rejects(load('sec', '1', true, async () => Response.json(obj)))
  }
})
test('archive failure does not yield a partial timeline', async () => {
  await assert.rejects(load('sec', '1', true, async url => url.endsWith(file)
    ? new Response(null, { status: 429 }) : Response.json(mockRoot())), /429/)
})
test('invalid JSON and oversize responses fail explicitly', async () => {
  await assert.rejects(load('sec', '1', false, async () => new Response('oops')), /JSON/)
  await assert.rejects(load('sec', '1', false, async () => new Response(new Uint8Array(16777217))), /16 MiB/)
})
