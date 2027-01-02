import { setTimeout as wait } from 'node:timers/promises'
import { named } from './filing.js'
import { bytes, get } from './source.js'
import { cik, day, forms, isOne, plain } from './timeline.js'

const first = '2001-01-01'
const perPage = 100
const maxPages = 10

// EDGAR's index keeps some signs the way HTML writes them. "The company’s plan" can be in there with ', with ’, with a space
// or as "company rsquo s plan", and every other filing has AT&T as "AT amp T". A search finds only the same spelling.
const entities = new Map(Object.entries(named).map(([name, sign]) => [sign, name]))
function entity(sign) {
  const [letter, accent] = sign.normalize('NFD')
  const name = accent ? entities.has(accent) && letter + entities.get(accent) : entities.get(sign)
  return name ? ' ' + name + ' ' : sign
}
function spellings(words) {
  const turned = words.replace(/'/g, '’').replace(/"/g, (_, at) => /\S/.test(words[at - 1] ?? ' ') ? '”' : '“')
  const kept = ["'", '’', ' '].map(sign => turned.replace(/’/g, sign))
  const all = [...kept, ...kept.map(text => text.replace(/&/g, ' amp ')), turned.normalize('NFC').replace(/[^\w\s]/gu, entity)]
  // Other signs, such as ® or a dash, separate words like a space.
  return [...new Set(all.map(text => text.replace(/[^\x21-\x7e\p{L}\p{M}\p{N}’]+/gu, ' ').trim()))]
}

// It knows only the exact name of a form, so "10k" has to become 10-K and "DEF14A" DEF 14A.
function names(form) {
  const [start, ...parts] = plain(form).split(/(?<=\d)(?=[A-Z])|(?<=[A-Z])(?=\d)/)
  return [form, ...parts.reduce((all, part) => all.flatMap(name => [name + part, name + '-' + part, name + ' ' + part]), [start])]
}

// EDGAR's full-text search looks through the filings since 2001 and their exhibits.
export async function search(company, phrase, { since = null, through = null, form = null } = {}, request = fetch) {
  const id = cik(company)
  const words = phrase.replace(/[\s\\]+/g, ' ').replace(/^[\s"“”]+|[\s"“”]+$/g, '')
  if (!/[\p{L}\p{N}]/u.test(words) || words.length > 200) throw Error('Expected some words of up to 200 characters.')
  const wanted = form && forms(form)
  const query = new URLSearchParams({
    q: spellings(words).map(text => '"' + text + '"').join(' OR '), ciks: id,
    dateRange: 'custom', startdt: since ?? first, enddt: through ?? new Date().toISOString().slice(0, 10)
  })
  if (wanted && !wanted.includes('ALL')) query.set('forms', wanted.flatMap(names).join(','))
  // Documents can move to the next page between two requests, so the same one can come twice.
  const hits = new Map()
  let total
  for (let page = 0; page < maxPages && hits.size < (total ?? 1); page++) {
    if (page) await wait(350)
    query.set('from', page * perPage)
    const answer = await bytes(await get('https://efts.sec.gov/LATEST/search-index?' + query, request, 30, 4))
    const found = JSON.parse(new TextDecoder().decode(answer))?.hits
    if (!Array.isArray(found?.hits) || !Number.isInteger(found.total?.value))
      throw Error('The full-text search of EDGAR gave an unexpected answer. Try again later.')
    total = found.total.value
    for (const hit of found.hits) hits.set(hit._id, hit)
    if (!found.hits.length) break
  }

  const filings = new Map()
  let name = null
  for (const { _id, _source: source } of hits.values()) {
    const [accession, file] = _id.split(':')
    if (!/^\d{10}-\d{2}-\d{6}$/.test(accession) || !day(source.file_date) || typeof source.form !== 'string')
      throw Error('The full-text search of EDGAR gave an unexpected answer. Try again later.')
    if (wanted && !isOne(source.form, wanted)) continue
    name ??= source.display_names?.find(text => text.includes('CIK ' + id))?.replace(/ {2}\(.*$/, '').trim() || null
    const folder = 'https://www.sec.gov/Archives/edgar/data/' + Number(id) + '/' + accession.replaceAll('-', '') + '/'
    if (!filings.has(accession))
      filings.set(accession, {
        form: source.form, accession, filed: source.file_date, report: day(source.period_ending) ? source.period_ending : null,
        url: folder + accession + '-index.html', documents: []
      })
    filings.get(accession).documents.push({ type: source.file_type ?? source.form, url: folder + file, order: source.sequence })
  }
  const entries = [...filings.values()].sort((a, b) => a.filed < b.filed || (a.filed === b.filed && a.accession < b.accession) ? -1 : 1)
  for (const entry of entries)
    entry.documents = entry.documents.sort((a, b) => a.order - b.order).map(({ type, url }) => ({ type, url }))

  const warnings = []
  if (!entries.length)
    warnings.push('No document has these words in this order. That is no proof that the company never said it. Try fewer or other words.')
  if (total > hits.size)
    warnings.push('Only ' + hits.size + ' of at least ' + total + ' documents were read, and older ones can be missing. ' +
      'Narrow the search with --since, --through or --form.')
  if (since < first || through < first) warnings.push('The search of EDGAR begins with filings from 2001.')
  return {
    schemaVersion: 1, mode: 'search', entity: { cik: id, name }, words,
    filters: { since: query.get('startdt'), through: query.get('enddt'), form: wanted },
    counts: { filings: entries.length, documents: entries.reduce((sum, entry) => sum + entry.documents.length, 0) },
    warnings, entries
  }
}

export function renderSearch({ entity, words, filters, counts, warnings, entries }) {
  const plural = (n, word) => n + ' ' + word + (n === 1 ? '' : 's')
  const lines = [
    (entity.name ? entity.name + '  ·  ' : '') + 'CIK ' + entity.cik,
    '"' + words + '" is in ' + plural(counts.documents, 'document') + ' of ' + plural(counts.filings, 'filing') + '  ·  oldest first',
    'Filing window  ' + filters.since + ' to ' + filters.through,
    ...(filters.form && !filters.form.includes('ALL') ? ['Form ' + filters.form.join(', ')] : []),
    ...warnings.map(text => '! ' + text), ''
  ]
  for (const { form, filed, report, url, documents } of entries)
    lines.push('Filed ' + filed + '    Report ' + (report ?? 'unknown') + '    ' + form,
      '  in ' + documents.map(({ type }) => type).join(', '), '  ' + url, '')
  if (entries.length) lines.push('To see the words in their place, use for example: read ' + entries[0].url + ' --find "' + words + '"')
  return lines.join('\n').trimEnd()
}
