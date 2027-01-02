// Short navigation labels. The text of the filing determines what happened.
const topics = new Map(Object.entries({
  '1.01': 'Material agreement',
  '1.02': 'End of material agreement',
  '1.03': 'Bankruptcy or receivership',
  '1.04': 'Mine safety',
  '1.05': 'Cybersecurity incident',
  '2.01': 'Completed acquisition or disposition of assets',
  '2.02': 'Operating results or financial condition',
  '2.03': 'New financial obligation',
  '2.04': 'Trigger affecting a financial obligation',
  '2.05': 'Exit or disposal costs',
  '2.06': 'Material impairment',
  '3.01': 'Listing or delisting notice',
  '3.02': 'Unregistered equity sale',
  '3.03': 'Change to security holder rights',
  '4.01': 'Change of accountant',
  '4.02': 'Non-reliance on prior financial reporting',
  '5.01': 'Change in control',
  '5.02': 'Director, officer or compensation matter',
  '5.03': 'Charter, bylaws or fiscal year change',
  '5.04': 'Trading suspension under employee benefit plans',
  '5.05': 'Code of ethics change or waiver',
  '5.06': 'Change in shell company status',
  '5.07': 'Shareholder vote',
  '5.08': 'Shareholder director nominations',
  '6.01': 'Asset-backed securities information',
  '6.02': 'Change of servicer or trustee',
  '6.03': 'Change in credit enhancement or support',
  '6.04': 'Missed required distribution',
  '6.05': 'Securities Act updating disclosure',
  '6.06': 'Static pool information',
  '7.01': 'Regulation FD disclosure',
  '8.01': 'Other events',
  '9.01': 'Financial statements or exhibits'
}))

// Filings before August 23, 2004 use other numbers. The SEC pairs each with today's item:
// https://www.sec.gov/submit-filings/filer-support-resources/how-do-i-guides/understand-automated-conformance-rules-edgar-data-fields
const renumbered = '2004-08-23'
const oldItems = new Map(Object.entries({
  1: ['5.01', 'Change in control'],
  2: ['2.01', 'Acquisition or disposition of assets'],
  3: ['1.03', 'Bankruptcy or receivership'],
  4: ['4.01', 'Change of accountant'],
  5: ['8.01', 'Other events'],
  6: ['5.02', 'Resignation of directors'],
  7: ['9.01', 'Financial statements or exhibits'],
  8: ['5.03', 'Change in fiscal year'],
  9: ['7.01', 'Regulation FD disclosure'],
  10: ['5.05', 'Code of ethics change or waiver'],
  11: ['5.04', 'Trading suspension under employee benefit plans'],
  12: ['2.02', 'Operating results or financial condition']
}))
function oldItem(code, filed) {
  if (filed >= renumbered) return []
  // Item 9 had another subject until Regulation FD took effect.
  if (code === '9' && filed < '2000-10-23') return [code, 'Equity sale under Regulation S']
  return oldItems.get(code) ?? []
}

export function day(s) {
  if (typeof s !== 'string' || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(s)) return false
  const time = Date.parse(s)
  return Number.isFinite(time) && new Date(time).toISOString().startsWith(s)
}

export function cik(value) {
  if (!['string', 'number'].includes(typeof value) || !/^\d{1,10}$/.test(value) || !Number(value))
    throw Error('Expected a positive SEC CIK of at most 10 digits.')
  return String(value).padStart(10, '0')
}

export function validItem(x) {
  return typeof x === 'string' && /^\d{1,2}(?:\.\d{2})?$/.test(x)
}

// "10k" and "DEF14A" mean 10-K and DEF 14A. Each form stands for its amendments, too.
export const plain = form => form.replace(/[ -]/g, '')
export function forms(value) {
  const list = value.toUpperCase().split(',').map(form => form.trim())
  if (list.length > 20 || !list.every(form => /^[A-Z0-9][A-Z0-9 /.-]{0,19}$/.test(form)))
    throw Error('Expected one or more forms such as 10-K,10-Q.')
  return list
}
export const isOne = (form, wanted) =>
  wanted.some(name => name === 'ALL' || [plain(name), plain(name) + '/A'].includes(plain(form)))

// SEC lists the filing dates each older file covers. A listed end can be a day
// early, so allow a week.
export function mayMatch(file, { since, through, crossing }) {
  if (!day(file?.filingFrom) || !day(file.filingTo)) return true
  const end = new Date(Date.parse(file.filingTo) + 7 * 86400000).toISOString().slice(0, 10)
  return !((since && end < since) || (crossing && end <= crossing) || (through && file.filingFrom > through))
}

function parseItems(value, filed) {
  if (typeof value !== 'string') throw Error('Missing items field.')
  if (!value.trim()) return []
  const codes = [...new Set(value.split(',').map(s => s.trim()))]
  if (!codes.every(validItem)) throw Error('Unexpected item format. Inspect the source.')
  return codes.map(code =>
    ({ code, topic: oldItem(code, filed)[1] ?? topics.get(code) ?? 'Read filing for topic' }))
}

function rows({ data, source }, id, demo, wanted) {
  const fields = ['form', 'filingDate', 'reportDate', 'items', 'accessionNumber']
  if (!fields.every(k => Array.isArray(data?.[k]) && data[k].length === data.form.length))
    throw Error('Expected aligned SEC submission columns.')
  const results = []
  for (const [i, form] of data.form.entries()) {
    if (typeof form !== 'string' || !form.trim()) throw Error('Missing form type.')
    if (!isOne(form, wanted)) continue
    const filed = data.filingDate[i]
    const report = data.reportDate[i] === '' ? null : data.reportDate[i]
    const accession = data.accessionNumber[i]
    if (!day(filed) || (report !== null && !day(report))) throw Error('Invalid date of a Form ' + form + '.')
    if (typeof accession !== 'string' || !/^\d{10}-\d{2}-\d{6}$/.test(accession))
      throw Error('Invalid accession number.')
    const path = Number(id) + '/' + accession.replaceAll('-', '') + '/' + accession + '-index.html'
    results.push({
      form, accession, filed, report,
      daysApart: report ? (Date.parse(filed) - Date.parse(report)) / 86400000 : null,
      // Only current reports name their subjects by number.
      items: /^8-K/.test(form) ? parseItems(data.items[i], filed) : [],
      source, row: i, url: demo ? null : 'https://www.sec.gov/Archives/edgar/data/' + path
    })
  }
  return results
}

export function build({ root, parts, mode }, filters = {}) {
  const id = cik(root.cik)
  if (typeof root.name !== 'string' || !root.name.trim()) throw Error('Missing entity name.')
  const name = root.name.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').trim()
  const { since = null, through = null, crossing = null, item = null, order = 'filed', form = '8-K' } = filters
  const wanted = forms(form)
  const warnings = []
  const unread = root.filings.files.filter(f => !parts.some(p => p.source.endsWith('/' + f?.name)))
  const remaining = unread.filter(f => mayMatch(f, filters)).length
  if (remaining) warnings.push(remaining + ' older SEC file(s) omitted. Coverage is partial.')
  if (mode === 'demo') warnings.push('Fictional example. No real company or filing links.')
  if (mode === 'file') warnings.push('Local data. Verify the entity and accessions against EDGAR.')
  const seen = new Set()
  const entries = []
  const subject = oldItems.get(item)?.[0] ?? item
  const renamed = []
  for (const part of parts) {
    for (const row of rows(part, id, mode === 'demo', wanted)) {
      if (seen.has(row.accession)) throw Error('Duplicate accession. Check source overlap.')
      seen.add(row.accession)
      if ((since && row.filed < since) || (through && row.filed > through)) continue
      if (crossing && (!row.report || row.report > crossing || row.filed <= crossing)) continue
      if (item && !row.items.some(t => t.code === item)) {
        const same = row.items.find(t => (oldItem(t.code, row.filed)[0] ?? t.code) === subject)
        if (same) renamed.push(same.code)
        continue
      }
      entries.push(row)
    }
  }
  const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0
  entries.sort((a, b) => compare(a[order] ?? '~', b[order] ?? '~') ||
    compare(a.filed, b.filed) || compare(a.accession, b.accession))
  if (renamed.length)
    warnings.push(renamed.length + ' filing(s) ' + (oldItems.has(item) ? 'since' : 'before') +
      ' August 23, 2004 have this subject under item ' + renamed[0] + '. Repeat with --item ' + renamed[0] + '.')
  if (!entries.length) warnings.push('No matching filings in the loaded data. Events may still have occurred.')
  const others = new Map()
  for (const { data } of parts) {
    for (const [i, name] of data.form.entries()) {
      const date = data.filingDate[i], kind = name.replace(/\/A$/, '')
      if (!isOne(name, wanted) && !(since && date < since) && !(through && date > through))
        others.set(kind, (others.get(kind) ?? 0) + 1)
    }
  }
  if (others.has('6-K') && isOne('8-K', wanted))
    warnings.push(others.get('6-K') + ' Form 6-K filing(s) are not shown. ' +
      'Foreign companies report events on that form. Add --form 6-K to list them.')
  else if (others.size && !seen.size)
    warnings.push('None of the filings is a Form ' + wanted.join(' or ') + '. The most frequent forms are ' +
      [...others].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([kind]) => kind).join(', ') + '.')
  if (entries.some(e => !e.report)) warnings.push('Missing report dates sort last in report order.')
  // A proxy statement is filed before the meeting that its report date names.
  if (entries.some(e => e.daysApart < 0 && !/14[AC]/.test(e.form))) warnings.push('A report date follows its filing date. Inspect the filing.')
  return {
    schemaVersion: 1, mode, entity: { cik: id, name },
    filters: { since, through, crossing, item, order, form: wanted },
    coverage: {
      olderFilesOmitted: remaining, olderFilesOutsideDates: unread.length - remaining,
      sources: parts.map(({ data, ...meta }) => meta)
    },
    counts: { filings: entries.length, amendments: entries.filter(e => e.form.endsWith('/A')).length },
    warnings, entries
  }
}

export function render(result) {
  const { entity, counts, entries, warnings, filters } = result
  const plural = (n, word) => n + ' ' + word + (n === 1 ? '' : 's')
  const lines = [
    entity.name + '  ·  CIK ' + entity.cik,
    plural(counts.filings, 'filing') + ' including ' + plural(counts.amendments, 'amendment') +
      '  ·  sorted by ' + (filters.order === 'filed' ? 'filing date' : 'report date'),
    ...(filters.since || filters.through
      ? ['Filing window  ' + (filters.since ?? 'earliest loaded') + ' to ' + (filters.through ?? 'latest loaded')]
      : []),
    ...(filters.form.join() === '8-K' ? [] : [filters.form.includes('ALL') ? 'All forms' : 'Form ' + filters.form.join(', ')]),
    ...(filters.item ? ['Item ' + filters.item] : []),
    ...(filters.crossing ? ['Report on or before ' + filters.crossing + ', filed later'] : []),
    ...warnings.map(s => '! ' + s), ''
  ]
  for (const e of entries) {
    lines.push('Filed ' + e.filed + '    Report ' + (e.report ?? 'unknown') +
      (e.report ? '    ' + e.daysApart + 'd' : '') + '    ' + e.form)
    if (!e.items.length && /^8-K/.test(e.form)) lines.push('  No items listed')
    for (const t of e.items) lines.push('  ' + t.code + '  ' + t.topic)
    lines.push('  ' + (e.url ?? 'demo row ' + e.row), '')
  }
  lines.push('Report dates apply to filings. Check the text for individual events and amendment links.')
  return lines.join('\n')
}
