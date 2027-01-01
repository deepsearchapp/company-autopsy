import { spawnSync } from 'node:child_process'
import test from 'node:test'
import assert from 'node:assert/strict'
import { find, renderCompanies } from '../src/company.js'

process.env.SEC_USER_AGENT = 'Example research contact@example.org'
const listed = [['LAMP', 7, 'Switchyard Lantern Holdings'], ['LAMP-PA', 7, 'Switchyard Lantern Holdings'],
  ['HOOK', 8, 'Crane & Hook Inc.'], ['CO', 9, 'Old Switchyard Lantern Museum']]
const tickers = JSON.stringify(Object.fromEntries(listed.map(([ticker, cik_str, title], i) => [i, { cik_str, ticker, title }])))
const feed = (...companies) => '<?xml version="1.0"?>\n<feed><author><name>Webmaster</name></author>' + companies.join('') + '</feed>'
const company = (cik, name, sic = '5331', former = '') => '<entry><content><company-info><cik>000000000' + cik + '</cik>' +
  (former && '<formerly-names>' + former + '</formerly-names>') + '<name>' + name + '</name><sic>' + sic + '</sic><state>TX</state></company-info></content></entry>'
const answers = (xml, seen = []) => async url => {
  seen.push(url)
  return new Response(url.endsWith('/company_tickers.json') ? tickers : xml)
}
const names = result => result.companies.map(c => c.name)

test('the closest names come first, trusts last, and former names have dates', async () => {
  const urls = []
  const former = '&lt;name&gt;SWITCHYARD LANTERN &amp;amp; CO&lt;/name&gt;&lt;last_date&gt;Tue May 24 2005 00:00:00 GMT+0000 (Coordinated Universal Time)&lt;/last_date&gt;' +
    '&lt;name&gt;HARBOR LAMPS INC&lt;/name&gt;&lt;last_date&gt;Fri Apr 23 2010 00:00:00 GMT+0000 (Coordinated Universal Time)&lt;/last_date&gt;'
  const result = await find(' The Switchyard Lantern Co. ', answers(feed(
    company(1, 'SWITCHYARD LANTERN AUTO TRUST 2001-A', '6189'), company(2, 'SWITCHYARD LANTERN CREDIT CORP'), company(3, 'MNSN &amp; SONS', '', former)), urls))
  assert.deepEqual(names(result), ['MNSN & SONS', 'Switchyard Lantern Holdings', 'SWITCHYARD LANTERN CREDIT CORP',
    'Old Switchyard Lantern Museum', 'SWITCHYARD LANTERN AUTO TRUST 2001-A'])
  assert.deepEqual(result.companies[0], { cik: '0000000003', name: 'MNSN & SONS', tickers: [], state: 'TX', formerNames: [
    { name: 'HARBOR LAMPS INC', until: '2010-04-23' }, { name: 'SWITCHYARD LANTERN & CO', until: '2005-05-24' }] })
  assert.deepEqual(result.companies[1], { cik: '0000000007', name: 'Switchyard Lantern Holdings', tickers: ['LAMP', 'LAMP-PA'], state: null, formerNames: null })
  assert.deepEqual(result.warnings, [])
  assert.ok(urls.every(url => url.startsWith('https://www.sec.gov/')))
  assert.equal(new URL(urls.find(url => url.includes('company='))).searchParams.get('company'), 'Switchyard Lantern')
  assert.match(renderCompanies(result), /^0000000003 {2}MNSN & SONS {2}TX\n {12}until 2010-04-23 {2}HARBOR LAMPS INC\n.*\n0000000007 {2}Switchyard Lantern Holdings {2}LAMP, LAMP-PA$/m)
})
test('a single company has another form in the answer, and its ticker is added', async () => {
  const xml = feed('<company-info><assigned-sic>5063</assigned-sic><cik>0000000008</cik><conformed-name>CRANE &amp; HOOK INC</conformed-name>' +
    '<formerly-names count="1"><names><date>2019-08-05</date><name>PULLEY &amp;amp; ROPE CO</name></names></formerly-names><state-location>OR</state-location></company-info>')
  const { companies } = await find('pulley & rope', answers(xml))
  assert.deepEqual(companies, [{ cik: '0000000008', name: 'CRANE & HOOK INC', tickers: ['HOOK'], state: 'OR', formerNames: [{ name: 'PULLEY & ROPE CO', until: '2019-08-05' }] }])
})
test('a former name that differs only in capitals or punctuation is left out', async () => {
  const names = ['2026-11-30 Crane & Hook, Inc.', '2020-01-02 PULLEY.COM, INC', '2006-02-02 PULLEY COM INC', '2001-01-02 CRANE & HOOK INC']
  const xml = feed('<company-info><cik>0000000008</cik><conformed-name>CRANE &amp; HOOK, INC.</conformed-name><formerly-names count="4"><names>' +
    names.map(name => '<date>' + name.slice(0, 10) + '</date><name>' + name.slice(11).replace('&', '&amp;amp;') + '</name>').join('') +
    '</names></formerly-names></company-info>')
  const { companies } = await find('hook', answers(xml))
  assert.deepEqual(companies[0].formerNames.map(({ name }) => name), ['PULLEY.COM, INC', 'CRANE & HOOK INC'])
})
test('spelling, word order and tickers', async () => {
  const found = async query => names(await find(query, answers(feed())))
  for (const query of ['hook', 'HOOK', 'Crane', 'crane&hook', 'Crane and Hook', 'Cräne & Hook', 'CRANE & HOOK INC /DE/']) assert.deepEqual(await found(query), ['Crane & Hook Inc.'], query)
  assert.deepEqual(await found('lamp-pa'), ['Switchyard Lantern Holdings'])
  assert.deepEqual(await found('Lantern Museum'), ['Old Switchyard Lantern Museum'])
  // EDGAR's search compares the letters and signs of a name, so it is asked for both ways in which it may write this one.
  const urls = []
  await find("J.C. Crane's and Hook, Inc.", answers(feed(), urls))
  assert.deepEqual(urls.filter(url => url.includes('company=')).map(url => new URL(url).searchParams.get('company')), ["J.C. Crane's & Hook", 'J C Cranes & Hook'])
})
test('a long list is cut and says so, and no match is no proof', async () => {
  const many = n => feed(...Array.from({ length: n }, (_, i) => company(1 + i % 9 + '' + String(i).padStart(3, '0'), 'HARBOR ' + i)))
  const some = await find('Harbor', answers(many(23)))
  assert.equal(some.companies.length, 20)
  assert.equal(some.more, 3)
  assert.match(some.warnings.join(), /^3 more companies/)
  assert.match((await find('Harbor', answers(many(100)))).warnings.join(), /no more than 100/)
  const none = await find('Nothing Like It', answers(feed()))
  assert.deepEqual(none.companies, [])
  assert.match(none.warnings.join(), /No company found/)
})
test('a problem of the SEC is tried twice and never looks like an empty result', async () => {
  let asked = 0
  const flaky = failures => async url => url.endsWith('.json') ? new Response(tickers)
    : ++asked <= failures ? new Response('', { status: 504 }) : new Response(feed(company(4, 'HARBOR CO')))
  assert.deepEqual(names(await find('Harbor', flaky(1))), ['HARBOR CO'])
  asked = 0
  await assert.rejects(find('Harbor', flaky(9)), /SEC HTTP 504/)
  assert.equal(asked, 2)
  await assert.rejects(find('Harbor', answers('<html>Undergoing maintenance</html>')), /unexpected answer/)
  for (const query of ['', ' , ', 'x'.repeat(101)]) await assert.rejects(find(query, answers(feed())), /Expected a company name/)
})
test('find takes a name without quotation marks', () => {
  const mock = 'data:text/javascript,' + encodeURIComponent('globalThis.fetch=async url=>new Response(url.endsWith("json")?' +
    JSON.stringify(tickers) + ':' + JSON.stringify(feed()) + ')')
  const run = (...args) => spawnSync(process.execPath, ['--import', mock, 'src/cli.js', ...args], { encoding: 'utf8' })
  const { stdout, status } = run('find', 'Switchyard', 'Lantern', '--json')
  assert.equal(status, 0)
  assert.equal(JSON.parse(stdout).query, 'Switchyard Lantern')
  assert.match(run('find', 'hook').stdout, /^Companies for hook\n\n0000000008 {2}Crane & Hook Inc\. {2}HOOK$/m)
  for (const args of [['find'], ['find', 'hook', '--item', '2.01'], ['read'], ['read', 'a', 'b'], ['sec', '1', '--exhibit', '99.1']]) assert.equal(run(...args).status, 2, args.join(' '))
})
