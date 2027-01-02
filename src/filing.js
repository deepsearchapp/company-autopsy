import { get } from './source.js'

const limit = 16 * 1024 * 1024
const windows = new TextDecoder('windows-1252')
export const named = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ensp: ' ', emsp: ' ', thinsp: ' ', shy: '',
  lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', ndash: '–', mdash: '—', hellip: '…', bull: '•', middot: '·',
  sect: '§', para: '¶', dagger: '†', Dagger: '‡', deg: '°', copy: '©', reg: '®', trade: '™', cent: '¢', pound: '£',
  yen: '¥', euro: '€', plusmn: '±', times: '×', ge: '≥', le: '≤', frac14: '¼', frac12: '½', frac34: '¾', sup1: '¹', sup2: '²', sup3: '³',
  grave: '\u0300', acute: '\u0301', circ: '\u0302', tilde: '\u0303', uml: '\u0308', ring: '\u030a', cedil: '\u0327'
}

function character(all, decimal, hex, name) {
  if (name) return named[name] ?? (named[name.slice(1)] ? (name[0] + named[name.slice(1)]).normalize() : all)
  const code = decimal ? Number(decimal) : parseInt(hex, 16)
  // In HTML the numbers from 128 to 159 are the characters of Windows-1252, as in &#146; for an apostrophe.
  if (code > 127 && code < 160) return windows.decode(new Uint8Array([code]))
  return code > 0 && code < 0x110000 ? String.fromCodePoint(code) : ''
}

const unseen = new Set(['head', 'style', 'script', 'ix:header'])
const single = new Set(['br', 'hr', 'img', 'input', 'meta', 'link'])
const breaks = new Set(['p', 'div', 'br', 'hr', 'li', 'ul', 'ol', 'dl', 'dt', 'dd', 'dir', 'center', 'blockquote',
  'pre', 'page', 'caption', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6'])

// The words a browser shows, with a line for each paragraph and table row and two spaces between cells.
export function visible(html) {
  const source = html.split('<!--').map((part, i) => i ? part.slice((part + '-->').indexOf('-->') + 3) : part).join('')
  const pieces = []
  let hidden
  for (const part of source.split(/(<[^<>]*>)/)) {
    const tag = /^<(\/?)([a-z][\w:]*)/i.exec(part)
    if (!tag) {
      if (!/^<[!?]/.test(part)) pieces.push(part.replace(/\s+/g, ' '))
      continue
    }
    const isEnd = tag[1] !== ''
    const name = tag[2].toLowerCase()
    // A hidden part is taken out at its end. Without an end, browsers differ, so its text stays.
    if (hidden?.name === name) {
      hidden.depth += isEnd ? -1 : 1
      if (!hidden.depth) {
        pieces.length = hidden.start
        hidden = undefined
      }
    } else if (!hidden && !isEnd && !single.has(name) && !part.endsWith('/>') &&
      (unseen.has(name) || /display:\s*none/i.test(part))) hidden = { name, depth: 1, start: pieces.length }
    if (name === 'td' || name === 'th') pieces.push('\t')
    else if (name === 'tr' || name === 'table') pieces.push('\v')
    else if (breaks.has(name)) pieces.push('\n')
  }
  return pieces.join('').replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|([a-z]{2,6}\d{0,2}));?/gi, character)
    .replace(/[\u00a0\u2002\u2003\u2009]/g, ' ').replace(/(?![\t\n\v])[\p{Cc}\p{Cf}]/gu, '')
    // A cell's own line breaks stay, the ones around it don't. The signs of an amount often have cells of their own.
    .replace(/ {2,}/g, '  ').replace(/ *\n[ \n]*/g, '\n').replace(/[ \n]*\t[ \n\t]*/g, '  ').replace(/ {2,}/g, '  ')
    .replace(/\$ +(?=[\d(.])/g, '$').replace(/(?<=\d) +(?=[)%])/g, '')
    .replace(/ *[\n\v][ \n\v]*/g, '\n').trim()
}

// Filings before about 2001 are typewriter pages. The marks for their pages and table columns are left out.
const typed = text => text.replace(/<\/?(?:page|table|caption|s|c|fn)>/gi, '').replace(/(?![\t\n])[\p{Cc}\p{Cf}]/gu, '')
  .split('\n').map(line => line.trimEnd()).join('\n').replace(/\n{3,}/g, '\n\n').replace(/^\n+/, '').trimEnd()

const day = digits => digits?.replace(/^(\d{4})(\d\d)(\d\d)$/, '$1-$2-$3') ?? null
const clean = text => text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').trim()

// The paragraphs with some words. Capital letters, line breaks and the form of quotes and dashes don't matter.
function paragraphs(text, words) {
  const pattern = words.trim().replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&').replace(/['‘’]/g, "['‘’]").replace(/["“”]/g, '["“”]')
    .replace(/[-‐-―]/g, '[-‐-―]').replace(/\s+/g, '\\s+')
  // Typewriter pages have several lines in a paragraph and an empty one after it.
  const gap = text.includes('\n\n') ? '\n\n' : '\n'
  const places = []
  let end = -1
  for (const { 0: found, index } of text.matchAll(new RegExp(pattern, 'giu'))) {
    if (index < end) continue
    const before = text.lastIndexOf(gap, index)
    const after = text.indexOf(gap, index + found.length)
    end = after < 0 ? text.length : after
    places.push(text.slice(before < 0 ? 0 : before + gap.length, end))
  }
  return places
}

// One filing with its exhibits. EDGAR keeps them together in a text file that exists for every year.
export async function read(link, exhibit, request = fetch, words) {
  const [, cik, first, year, last, file] =
    /\/edgar\/data\/(\d{1,10})\/(\d{10})-?(\d\d)-?(\d{6})(?:\/([^/?#&]+))?/.exec(link) ?? []
  if (!cik) throw Error('Expected the link of a filing as the timeline shows it, starting with https://www.sec.gov/Archives/edgar/data/')
  const accession = first + '-' + year + '-' + last
  const folder = 'https://www.sec.gov/Archives/edgar/data/' + Number(cik) + '/' + first + year + last + '/'
  const chunks = []
  let size = 0
  for await (const chunk of await get(folder + accession + '.txt', request, 60)) {
    chunks.push(chunk)
    size += chunk.length
    if (size > limit) break
  }
  const [header, ...parts] = windows.decode(Buffer.concat(chunks).subarray(0, limit)).replace(/\r\n?/g, '\n').split('<DOCUMENT>')
  const field = (text, label) => clean(text.match(label + ':[ \\t]*(.*)')?.[1] ?? '') || null
  const owners = header.split('COMPANY DATA:').slice(1)
  const owner = owners.find(text => Number(field(text, 'CENTRAL INDEX KEY')) === Number(cik)) ?? owners[0] ?? ''
  const form = field(header, 'CONFORMED SUBMISSION TYPE')
  if (!form) throw Error('Expected an EDGAR submission. Check the link.')
  const documents = parts.filter(part => part.includes('</DOCUMENT>')).map(part => {
    const [head] = part.split('<TEXT>')
    const mark = name => clean(head.match('<' + name + '>(.*)')?.[1] ?? '') || null
    const content = part.slice(head.length + 6).split('</TEXT>')[0]
    const isFile = /^\s*(?:<PDF>|begin \d+ )/.test(content)
    const text = isFile ? '' : /<\/(?:html|body|p|div|td|font)>|<br\b/i.test(content) ? visible(content) : typed(content)
    return { type: mark('TYPE') ?? 'unknown', description: mark('DESCRIPTION'), characters: text.length,
      url: folder + (mark('FILENAME') ?? accession + '.txt'), text }
  }).filter(({ type }) => !/^(?:GRAPHIC|ZIP|EXCEL|JSON|XML|EX-101.*)$/.test(type))
  const isExhibit = ({ type }) => type.startsWith('EX-')
  const number = exhibit?.toUpperCase().replace(/^EX-/, '')
  // The link of an exhibit, as a search gives it, shows this one.
  const linked = documents.filter(document => isExhibit(document) && document.url === folder + file)
  const shown = number
    ? documents.filter(({ type }) => type.startsWith('EX-' + number) && !/^\w/.test(type.slice(number.length + 3)))
    : linked.length ? linked : documents.filter(document => words || !isExhibit(document))
  if (!shown.length) throw Error(number
    ? 'No exhibit ' + number + ' in this filing. It has ' + (documents.filter(isExhibit).map(d => d.type).join(', ') || 'none') + '.'
    : 'No readable document in this filing. Open ' + folder + accession + '-index.html')
  const isCut = size > limit
  const places = new Map(words ? shown.map(document => [document, paragraphs(document.text, words)]) : [])
  if (words && ![...places.values()].flat().length)
    throw Error('No text with "' + words + '" in ' + shown.map(({ type }) => type).join(', ') + ' of ' + accession + '.' +
      (isCut ? ' Only the first 16 MiB of this filing were searched.' : ''))
  return {
    schemaVersion: 1, mode: 'read',
    entity: { cik: cik.padStart(10, '0'), name: field(owner, 'COMPANY CONFORMED NAME') },
    form, accession, filed: day(field(header, 'FILED AS OF DATE')), report: day(field(header, 'CONFORMED PERIOD OF REPORT')),
    url: folder + accession + '-index.html',
    warnings: isCut
      ? ['Only the first 16 MiB of this filing were read. What you see is complete, but exhibits after that are missing from the list' +
          (words ? ' and were not searched.' : '.')] : [],
    documents: documents.map((document) => {
      const { text, ...rest } = document
      if (!shown.includes(document)) return rest
      return words ? { ...rest, places: places.get(document) } : { ...rest, text }
    })
  }
}

export function renderFiling({ entity, form, accession, filed, report, url, warnings, documents }) {
  const lines = [
    entity.name + '  ·  CIK ' + entity.cik,
    form + '  ·  filed ' + filed + '  ·  report ' + (report ?? 'unknown') + '  ·  ' + accession,
    url,
    ...warnings.map(text => '! ' + text), ''
  ]
  for (const { type, characters, description } of documents)
    lines.push(type + '  ' + characters + ' characters' + (description && description !== type ? '  ' + description : ''))
  const others = documents.filter(({ type, text, places }) => type.startsWith('EX-') && text === undefined && !places)
  // Press releases have the number 99.
  const exhibit = others.find(({ type }) => type.startsWith('EX-99')) ?? others[0]
  if (exhibit) lines.push('To read an exhibit, add for example --exhibit ' + exhibit.type.slice(3))
  lines.push('')
  for (const { type, text, places, url: link } of documents) {
    if (text !== undefined) lines.push('--- ' + type + ' ---', text || 'This document has no text, only pictures or a PDF. Open ' + link, '')
    if (places?.length) lines.push('--- ' + type + ' ---', places.join('\n…\n'), '')
  }
  return lines.join('\n').trimEnd()
}
