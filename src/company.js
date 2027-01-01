import { bytes, get } from './source.js'

// The legal form at the end of a name and EDGAR's own suffixes, as in ENRON CORP/OR/ and WELLS FARGO & COMPANY/MN.
const ending = /(?:[\s,.&]+(?:incorporated|inc|corporation|corp|company|co|limited|ltd|llc|lp|plc|nv|sa|ag|se)\b\.?|\s*[/\\]+(?:[a-z]{2,3}[/\\]*)?)+$/i
const core = name => name.trim().replace(/^the\s+/i, '').replace(ending, '')
const letters = name => name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')
const words = name => name.toLowerCase().replace(/['’]/g, '').split(/[^\p{L}\p{N}]+/u).filter(Boolean)

const signs = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
const unescape = text => text.replace(/&(?:(amp|lt|gt|quot|apos)|#(\d{1,6}));/g, (all, name, code) =>
  name ? signs[name] : String.fromCodePoint(Number(code)))
const clean = text => unescape(text).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').trim()

// EDGAR's search writes a single company in another way than several.
function registered(xml) {
  return xml.split('<company-info>').slice(1).map(part => {
    const [info] = part.split('</company-info>')
    const [former = ''] = info.match(/<formerly-names[^]*?<\/formerly-names>/) ?? []
    const field = name => clean(info.replace(former, '').match('<' + name + '>([^<]*)<')?.[1] ?? '') || null
    const name = field('conformed-name') ?? field('name')
    return {
      cik: field('cik'),
      name,
      state: field('state-location') ?? field('state'),
      // Industry 6189 means a trust behind loans or credit cards. Some banks and car makers have hundreds of them.
      isTrust: (field('assigned-sic') ?? field('sic')) === '6189',
      formerNames: [...unescape(former).matchAll(
        /<date>([^<]*)<\/date>\s*<name>([^<]*)<|<name>([^<]*)<\/name><last_date>([^<(]*)/g
      )].map(([, day, name, sameName, lastDay]) =>
        ({ name: clean(name ?? sameName), until: day ?? (Date.parse(lastDay) ? new Date(lastDay).toISOString().slice(0, 10) : null) }))
        .sort((a, b) => (a.until ?? '') < (b.until ?? '') ? 1 : -1)
        // EDGAR also counts a change from Peloton Interactive, Inc. to PELOTON INTERACTIVE, INC. as a new name.
        .filter((old, i, all) => letters(old.name) !== letters(all[i - 1]?.name ?? name ?? ''))
    }
  })
}

// Only the SEC's search knows failed companies and former names. But it leaves out some companies, among
// them Pfizer and Airbnb, which are in its list of tickers.
export async function find(query, request = fetch) {
  // EDGAR has no accents and always writes "and" as &. Its older names have no other punctuation, as in
  // J C PENNEY CO INC, and the newer ones do.
  const name = core(query.normalize('NFD').replace(/\p{M}/gu, '')).replace(/\band\b/gi, '&')
  if (!letters(name) || query.length > 100) throw Error('Expected a company name or ticker of up to 100 characters.')
  const simple = name.replace(/['’]/g, '').replace(/[^\p{L}\p{N}&]+/gu, ' ').trim()
  const search = 'https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&type=8-K&count=100&output=atom&company='
  const [list, ...answers] = await Promise.all([
    get('https://www.sec.gov/files/company_tickers.json', request).then(bytes),
    ...[...new Set([name, simple])].map(spelling => get(search + encodeURIComponent(spelling), request, 30).then(bytes))
  ])
  const found = new Map()
  for (const answer of answers) {
    const xml = new TextDecoder('latin1').decode(answer)
    if (!xml.includes('<feed')) throw Error('The company search of EDGAR gave an unexpected answer. Try again later.')
    for (const company of registered(xml)) found.set(company.cik, company)
  }
  const listed = new Map()
  for (const { cik_str, ticker, title } of Object.values(JSON.parse(new TextDecoder().decode(list)))) {
    const cik = String(cik_str).padStart(10, '0')
    if (!listed.has(cik)) listed.set(cik, { cik, name: clean(title), tickers: [], state: null, formerNames: null })
    listed.get(cik).tickers.push(ticker)
  }
  const ticker = query.trim().toUpperCase()
  const fits = company => found.has(company.cik) || company.tickers.includes(ticker) ||
    letters(company.name).startsWith(letters(name)) ||
    words(name).every(word => words(company.name).some(other => other.startsWith(word)))
  const distance = ({ name: own, formerNames, tickers, isTrust }) => {
    const names = [own, ...(formerNames ?? []).map(former => former.name)]
    if (isTrust) return 3
    if (tickers.includes(ticker) || names.some(n => letters(core(n)) === letters(name))) return 0
    return names.some(n => letters(n).startsWith(letters(name))) ? 1 : 2
  }
  // The list of tickers begins with the largest companies.
  const companies = [
    ...[...listed.values()].filter(fits).map(company => ({ ...company, ...found.get(company.cik) })),
    ...[...found.values()].filter(company => !listed.has(company.cik)).map(company => ({ ...company, tickers: [] }))
  ].sort((a, b) => distance(a) - distance(b))

  const warnings = []
  if (!companies.length)
    warnings.push('No company found. Try fewer words, other spaces such as J C Penney for JCPenney, or a former name. ' +
      'EDGAR full-text search at https://www.sec.gov/edgar/search/ knows some companies that this search leaves out.')
  const more = Math.max(companies.length - 20, 0)
  if (found.size >= 100) warnings.push('EDGAR returns no more than 100 companies. Add a word of the name if the right one is missing.')
  else if (more) warnings.push(more + ' more companies fit. Add a word of the name if the right one is missing.')
  return {
    schemaVersion: 1, mode: 'find', query, warnings, more,
    companies: companies.slice(0, 20).map(({ cik, name, tickers, state, formerNames }) =>
      ({ cik, name, tickers, state, formerNames }))
  }
}

export function renderCompanies({ query, companies, warnings }) {
  const lines = ['Companies for ' + clean(query), ...warnings.map(text => '! ' + text), '']
  for (const { cik, name, tickers, state, formerNames } of companies) {
    lines.push([cik, name, tickers.slice(0, 3).join(', '), state].filter(Boolean).join('  '))
    for (const former of formerNames ?? []) lines.push('            until ' + (former.until ?? 'unknown') + '  ' + former.name)
  }
  if (companies.length) lines.push('', 'Check that it is the company you mean, then use its number, as in: sec ' + Number(companies[0].cik))
  return lines.join('\n')
}
