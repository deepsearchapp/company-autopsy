import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { load } from '../src/source.js'
import { build, cik, day } from '../src/timeline.js'

const demo = await load('demo')
function edit(change) {
  const input = structuredClone(demo)
  change(input.parts[0].data)
  return input
}
function run(...args) {
  return spawnSync(process.execPath, ['src/cli.js', ...args], {
    encoding: 'utf8', env: { ...process.env, SEC_USER_AGENT: '' }
  })
}
test('one entry per accession, skips quarterly form and keeps amendment', () => {
  const x = build(demo)
  assert.deepEqual(x.counts, { filings: 4, amendments: 1 })
  assert.deepEqual(x.entries.map(e => e.row), [4, 3, 1, 0])
  assert.deepEqual(x.entries.map(e => e.daysApart), [2, 0, 7, 23])
  assert.ok(x.entries.every(e => e.url === null))
})
test('filing window is inclusive and cannot leak a later amendment in report order', () => {
  const x = build(demo, { since: '2025-05-01', through: '2025-05-06', order: 'report' })
  assert.deepEqual(x.entries.map(e => e.row), [1, 3])
  assert.equal(x.counts.amendments, 0)
})
test('crossing includes report boundary and excludes filing boundary', () => {
  assert.deepEqual(build(demo, { crossing: '2025-04-29' }).entries.map(e => e.row), [1, 0])
  assert.deepEqual(build(demo, { crossing: '2025-05-06' }).entries.map(e => e.row), [0])
})
test('item selection retains companion items and ignores partial codes', () => {
  const x = build(demo, { item: '2.01' })
  assert.equal(x.counts.filings, 2)
  assert.deepEqual(x.entries[0].items.map(t => t.code), ['2.01','9.01'])
  assert.equal(build(demo, { item: '2' }).counts.filings, 0)
})
test('every item on the current form has a topic', () => {
  const last = { 1: 5, 2: 6, 3: 3, 4: 2, 5: 8, 6: 6, 7: 1, 8: 1, 9: 1 }
  const codes = Object.entries(last).flatMap(([section, n]) =>
    Array.from({ length: n }, (_, i) => section + '.0' + (i + 1)))
  const [entry] = build(edit(a => { a.items[4] = codes.join(',') })).entries
  assert.deepEqual(entry.items.filter(i => i.topic === 'Read filing for topic'), [])
})
test('legacy and unknown codes survive without invented meaning', () => {
  const x = build(edit(a => { a.items[4] = '1, 6.99,1' }))
  assert.deepEqual(x.entries[0].items.map(i => i.code), ['1','6.99'])
  assert.ok(x.entries[0].items.every(i => i.topic === 'Read filing for topic'))
})
const old = (filed, items) => edit(a => {
  a.filingDate[4] = a.reportDate[4] = filed
  a.items[4] = items
})
test('item numbers used before August 23, 2004 have their own topics', () => {
  const topics = (filed, items) => build(old(filed, items)).entries[0].items.map(i => i.topic)
  const all = Array.from({ length: 12 }, (_, i) => i + 1).join(',')
  assert.deepEqual(topics('2004-08-20', all), ['Change in control', 'Acquisition or disposition of assets',
    'Bankruptcy or receivership', 'Change of accountant', 'Other events', 'Resignation of directors',
    'Financial statements or exhibits', 'Change in fiscal year', 'Regulation FD disclosure',
    'Code of ethics change or waiver', 'Trading suspension under employee benefit plans',
    'Operating results or financial condition'])
  assert.deepEqual(topics('2004-08-23', '5'), ['Read filing for topic'])
  assert.deepEqual(topics('2004-08-20', '13'), ['Read filing for topic'])
  // Regulation FD took item 9 over from sales under Regulation S.
  assert.deepEqual(topics('2000-10-20', '9'), ['Equity sale under Regulation S'])
  assert.deepEqual(topics('2000-10-23', '9'), ['Regulation FD disclosure'])
})
test('an item search counts filings that use the other number for its subject', () => {
  const hint = (input, filters) => build(input, filters).warnings.filter(w => /Repeat with/.test(w))
  const early = old('2003-07-17', '2,7')
  assert.deepEqual(hint(early, { item: '2.01' }),
    ['1 filing(s) before August 23, 2004 have this subject under item 2. Repeat with --item 2.'])
  assert.deepEqual(hint(early, { item: '2' }),
    ['2 filing(s) since August 23, 2004 have this subject under item 2.01. Repeat with --item 2.01.'])
  assert.equal(build(early, { item: '2.01' }).counts.filings, 2)
  // Filings outside the dates, other subjects and the older use of item 9 need no hint.
  assert.deepEqual(hint(early, { item: '2.01', since: '2004-01-01' }), [])
  assert.deepEqual(hint(early, { item: '1.01' }), [])
  assert.deepEqual(hint(old('1998-06-24', '9'), { item: '7.01' }), [])
  assert.equal(hint(old('2001-06-24', '9'), { item: '7.01' }).length, 1)
})
test('a company that files Form 6-K instead is not shown as silent', () => {
  const foreign = edit(a => { a.form = ['6-K', '6-K/A', '20-F', '6-K', '6-K'] })
  const hint = filters => build(foreign, filters).warnings.filter(w => /6-K/.test(w)).join()
  assert.match(hint(), /^4 Form 6-K filing/)
  assert.match(hint({ since: '2025-05-01', through: '2025-05-06' }), /^2 Form 6-K/)
  assert.equal(hint({ since: '2026-01-01' }), '')
  assert.ok(!build(demo).warnings.some(w => /6-K/.test(w)))
})
test('other forms are listed on request, with their amendments and without items', () => {
  const input = edit(a => {
    a.form = ['10-K/A', 'DEF 14A', '10-Q', '8-K', '10-K']
    a.reportDate[1] = '2099-01-01'
    // Other forms use this column for codes of their own.
    a.items[0] = '06b'
  })
  const list = form => build(input, { form })
  assert.deepEqual(list('10-K').entries.map(e => e.form), ['10-K', '10-K/A'])
  assert.deepEqual(list('10-K').entries.map(e => e.items), [[], []])
  assert.deepEqual(list('10-K').counts, { filings: 2, amendments: 1 })
  assert.deepEqual(list('10-K/A').entries.map(e => e.form), ['10-K/A'])
  assert.equal(list('10k, 10q,def14a').counts.filings, 4)
  assert.deepEqual(list('10k, 10q').filters.form, ['10K', '10Q'])
  assert.deepEqual(build(input).entries.map(e => e.form), ['8-K'])
  // The report date of a proxy statement is the day of the meeting.
  assert.ok(!list('DEF 14A').warnings.some(w => /follows/.test(w)))
  assert.match(list('20-F').warnings.join(), /None of the filings is a Form 20-F\. The most frequent forms are 10-K, /)
  assert.ok(!list('10-K').warnings.some(w => /None of/.test(w)))
  const all = list('all')
  assert.deepEqual(all.counts, { filings: 5, amendments: 1 })
  assert.deepEqual(all.entries.filter(e => e.items.length).map(e => e.form), ['8-K'])
  assert.deepEqual(all.warnings, build(input).warnings)
})
test('the hint about Form 6-K ends when it is listed', () => {
  const foreign = edit(a => { a.form = ['6-K', '6-K/A', '20-F', '6-K', '6-K'] })
  assert.match(build(foreign).warnings.join(), /Add --form 6-K to list them/)
  assert.equal(build(foreign, { form: '6-K' }).counts.filings, 4)
  for (const form of ['6-K', '20-F', '8-K,6-K'])
    assert.ok(!build(foreign, { form }).warnings.some(w => /6-K/.test(w)))
})
test('missing report dates sort last and cannot match a crossing', () => {
  const input = edit(a => { a.reportDate[4] = '' })
  assert.equal(build(input, { order: 'report' }).entries.at(-1).daysApart, null)
  assert.equal(build(input, { crossing: '2025-02-04' }).counts.filings, 0)
})
test('negative date intervals are visible', () => {
  const x = build(edit(a => { a.reportDate[4] = '2025-02-06' }))
  assert.equal(x.entries[0].daysApart, -1)
  assert.match(x.warnings.join(), /follows/)
})
test('CIK normalization and leap years', () => {
  assert.equal(cik(123), '0000000123')
  for (const s of ['0', '', '12/', '1e3', '12345678901', ['1']]) assert.throws(() => cik(s))
  assert.ok(day('2024-02-29'))
  assert.ok(!day('2025-02-29'))
})
for (const [name, change] of [
  ['duplicate receipt', a => { a.accessionNumber[1] = a.accessionNumber[0] }],
  ['misaligned columns', a => a.items.pop()],
  ['malformed item', a => { a.items[0] = '9.01,\x1b[31m' }],
  ['malformed date', a => { a.filingDate[0] = '2026-02-30' }],
  ['unsafe accession', a => { a.accessionNumber[0] = '../' }]
]) test('rejects ' + name, () => assert.throws(() => build(edit(change))))

test('offline CLI, JSON and local fictional input', () => {
  assert.match(run('demo').stdout, /Switchyard/)
  const x = run('file', 'examples/demo.json', '--json', '--crossing', '2025-05-01')
  assert.equal(x.status, 0)
  const result = JSON.parse(x.stdout)
  assert.equal(result.counts.filings, 2)
  assert.ok(result.entries.every(e => !e.url))
  assert.match(result.coverage.sources[0].sha256, /^[0-9a-f]{64}$/)
})
test('a file that Windows PowerShell saved is read', t => {
  const dir = mkdtempSync(join(tmpdir(), 'company-autopsy-'))
  t.after(() => rmSync(dir, { recursive: true }))
  const file = join(dir, 'submissions.json')
  for (const encoding of ['utf8', 'utf16le']) {
    writeFileSync(file, '\ufeff' + readFileSync('examples/demo.json', 'utf8'), encoding)
    assert.match(run('file', file).stdout, /Switchyard/)
  }
})
test('usage errors keep stdout empty', () => {
  for (const args of [['--order','date'], ['--since','2023-02-29'], ['--item','1.1'],
    ['--through','2023-01-01','--since','2024-01-01'], ['--history'], ['--unknown'], ['--json'],
    ['--form','8-K,'], ['--form','10-K;'], ['--form','10-K','--item','2.01']]) {
    const x = run('demo', ...args, '--json')
    assert.equal(x.status, 2)
    assert.equal(x.stdout, '')
    assert.equal(JSON.parse(x.stderr).exit, 2)
  }
})
test('unreadable file and absent contact fail before output', () => {
  for (const args of [['file','missing-file'], ['sec','1']]) {
    const x = run(...args, '--json')
    assert.equal(x.status, 1)
    assert.equal(x.stdout, '')
    assert.equal(JSON.parse(x.stderr).exit, 1)
  }
})
test('empty result is a successful query with scope warning', () => {
  const x = run('demo', '--through', '2025-01-01')
  assert.equal(x.status, 0)
  assert.match(x.stdout, /No matching/)
})

test('--version matches package.json', () => {
  const { version } = JSON.parse(readFileSync('package.json', 'utf8'))
  const result = spawnSync(process.execPath, ['src/cli.js', '--version'], { encoding: 'utf8' })
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stdout.trim(), version)
})
