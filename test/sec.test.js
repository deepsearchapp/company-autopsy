import { execFile, spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:http'
import test from 'node:test'
import assert from 'node:assert/strict'
import { promisify } from 'node:util'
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
const older = [['001', '2016-01-01', '2019-12-30'], ['002', '2001-01-01', '2015-12-31']]
  .map(([n, filingFrom, filingTo]) => ({ name: 'CIK0000000001-submissions-' + n + '.json', filingFrom, filingTo }))
const withFiles = files => ({ ...fixture, filings: { ...fixture.filings, files } })
test('only older files that can hold filings in the requested dates count as omitted', async () => {
  const recent = await load('sec', '1', false, async () => Response.json(withFiles(older)))
  for (const [filters, omitted] of [
    [{}, 2],
    [{ since: '2025-01-01' }, 0],
    [{ since: '2019-12-31' }, 1],
    [{ through: '2015-06-01' }, 1],
    [{ since: '2010-01-01', through: '2017-01-01' }, 2],
    [{ crossing: '2018-05-01' }, 1],
    [{ crossing: '2025-05-01' }, 0]
  ]) {
    const { coverage, warnings } = build(recent, filters)
    assert.equal(coverage.olderFilesOmitted, omitted, JSON.stringify(filters))
    assert.equal(coverage.olderFilesOutsideDates, 2 - omitted)
    assert.equal(warnings.some(w => /partial/.test(w)), omitted > 0)
  }
})
test('dates limit which older files are downloaded, also past the usual maximum', async () => {
  const urls = []
  const many = [...older, ...Array(20).fill({ ...older[0], filingFrom: '1994-01-01', filingTo: '1999-12-31' })]
  const request = async url => {
    urls.push(url)
    return Response.json(url.includes('-submissions-')
      ? { form: ['8-K'], reportDate: [''], filingDate: ['2016-02-01'], accessionNumber: ['0000000001-16-000001'], items: [''] }
      : withFiles(many))
  }
  const filters = { since: '2016-01-15', through: '2016-12-31' }
  const x = build(await load('sec', '1', true, request, filters), filters)
  assert.deepEqual(urls.map(u => u.split('/').at(-1)), ['CIK0000000001.json', older[0].name])
  assert.deepEqual(x.entries.map(e => e.filed), ['2016-02-01'])
  assert.equal(x.coverage.olderFilesOmitted, 0)
  await assert.rejects(load('sec', '1', true, request), /22.*--since/)
})
test('archive failure does not yield a partial timeline', async () => {
  await assert.rejects(load('sec', '1', true, async url => url.endsWith(file)
    ? new Response(null, { status: 429 }) : Response.json(mockRoot())), /429/)
})
test('invalid JSON and oversize responses fail explicitly', async () => {
  await assert.rejects(load('sec', '1', false, async () => new Response('oops')), /JSON/)
  await assert.rejects(load('sec', '1', false, async () => new Response(new Uint8Array(16777217))), /16 MiB/)
})

const needsProxySupport = !process.allowedNodeEnvironmentFlags.has('--use-env-proxy') && 'needs Node.js 22.21'
test('the proxy from the environment is used, and a blocked site is named', {skip: needsProxySupport}, async () => {
  const asked = []
  const proxy = createServer().on('connect', (request, socket) => {
    asked.push(request.url)
    socket.end('HTTP/1.1 403 Forbidden\r\n\r\n')
  })
  await new Promise(resolve => proxy.listen(0, '127.0.0.1', resolve))
  const address = '127.0.0.1:' + proxy.address().port
  const env = {...process.env, https_proxy: address, HTTPS_PROXY: address, no_proxy: '', NO_PROXY: '', NODE_USE_ENV_PROXY: ''}
  const run = promisify(execFile)(process.execPath, ['src/cli.js', 'sec', '320193'], {env})
  const {code, stderr} = await run.catch(error => error)
  proxy.close()
  assert.deepEqual(asked, ['data.sec.gov:443'])
  assert.equal(code, 1)
  assert.match(stderr, /^Could not reach data\.sec\.gov: .*403/)
})

const blocked = 'data:text/javascript,globalThis.fetch=async()=>new Response("",{status:403,headers:{"x-deny-reason":"host_not_allowed"}})'
test('a proxy that answers in place of the site is recognized', () => {
  const {status, stderr} = spawnSync(process.execPath, ['--import', blocked, 'src/cli.js', 'sec', '320193'], {encoding: 'utf8'})
  assert.equal(status, 1)
  assert.match(stderr, /^Could not reach data\.sec\.gov: a proxy blocked the request/)
})

test('a command ends with its answer or when it is stopped, even if the proxy never answers', {skip: needsProxySupport}, async t => {
  const proxy = createServer().on('connect', (request, socket) => {
    socket.on('error', () => {})
    t.after(() => socket.destroy())
  })
  await new Promise(resolve => proxy.listen(0, '127.0.0.1', resolve))
  t.after(() => proxy.close())
  const address = '127.0.0.1:' + proxy.address().port
  const env = {...process.env, https_proxy: address, HTTPS_PROXY: address, no_proxy: '', NO_PROXY: '', NODE_USE_ENV_PROXY: ''}
  const args = ['src/cli.js', 'sec', '320193']
  const soon = 'data:text/javascript,const{timeout}=AbortSignal;AbortSignal.timeout=()=>timeout.call(AbortSignal,500)'
  const run = promisify(execFile)(process.execPath, ['--import', soon, ...args], {env, timeout: 10000})
  const {code, stderr} = await run.catch(error => error)
  assert.equal(code, 1)
  assert.match(stderr, /due to timeout/)

  // Windows can't replace one process with another, so there the second one goes on for a while.
  if (process.platform === 'win32') return
  const child = spawn(process.execPath, args, {env})
  await once(proxy, 'connect')
  child.kill('SIGKILL')
  // The output stays open as long as any process can write to it.
  await once(child, 'close', {signal: AbortSignal.timeout(5000)})
})
