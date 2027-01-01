#!/usr/bin/env node
import './proxy.js'
import { readFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { find, renderCompanies } from './company.js'
import { read, renderFiling } from './filing.js'
import { load } from './source.js'
import { build, day, forms, render, validItem } from './timeline.js'

const help = `company-autopsy — trace a company's SEC current reports

  company-autopsy demo
  company-autopsy file submissions.json
  company-autopsy find NAME              a company's number (CIK) by name or ticker
  company-autopsy sec CIK [--history]    its filings
  company-autopsy read LINK              the text of one filing

find, sec and read ask the SEC and require SEC_USER_AGENT.

  --since YYYY-MM-DD      first filing date, inclusive
  --through YYYY-MM-DD    last filing date, inclusive
  --crossing YYYY-MM-DD   report on/before this day, filed after it
  --order filed|report    sort oldest first (default filed)
  --item 2.01             require an exact item code
  --form 10-K,10-Q        list these forms instead of 8-K
  --history               include up to 12 older SEC files (sec only)
  --exhibit 99.1          show this exhibit instead of the form (read only)
  --json                  machine-readable output
  --version               print the version
  --help                  show this guide`

const filters = ['since', 'through', 'crossing', 'order', 'item', 'form']
const takes = { demo: filters, file: filters, find: [], sec: [...filters, 'history'], read: ['exhibit'] }

function args() {
  const options = Object.fromEntries([...filters, 'exhibit'].map(k => [k, { type: 'string' }]))
  for (const k of ['help', 'version', 'history', 'json']) options[k] = { type: 'boolean' }
  let parsed
  try {
    parsed = parseArgs({ options, allowPositionals: true, tokens: true })
  } catch {
    throw Error('Invalid arguments. See --help.')
  }
  const { positionals, values, tokens } = parsed
  const keys = tokens.filter(t => t.kind === 'option').map(t => t.name)
  if (new Set(keys).size !== keys.length) throw Error('Duplicate option.')
  if (values.help || !process.argv.slice(2).length) return
  if (values.version) return { mode: 'version' }
  const [mode, ...rest] = positionals
  const arg = mode === 'find' && rest.length ? rest.join(' ') : rest[0]
  if (!Object.hasOwn(takes, mode) || (mode === 'find' ? !rest.length : rest.length !== (mode === 'demo' ? 0 : 1)))
    throw Error('Choose demo, file PATH, find NAME, sec CIK or read LINK. See --help.')
  const other = keys.find(key => key !== 'json' && !takes[mode].includes(key))
  if (other) throw Error('--' + other + ' does not work with ' + mode + '. See --help.')
  for (const key of ['since', 'through', 'crossing'])
    if (key in values && !day(values[key])) throw Error('Expected a calendar date in YYYY-MM-DD.')
  if (values.since > values.through) throw Error('--since must not follow --through.')
  if ('order' in values && !['filed', 'report'].includes(values.order)) throw Error('Order by filed or report.')
  if ('item' in values && !validItem(values.item)) throw Error('Expected one item code such as 2.01.')
  if ('form' in values && !forms(values.form).some(form => /^8-?K/.test(form)) && 'item' in values)
    throw Error('--item works only with Form 8-K.')
  return { mode, arg, values }
}

let exit = 2
try {
  const command = args()
  if (!command) console.log(help)
  else if (command.mode === 'version')
    console.log(JSON.parse(readFileSync(new URL('../package.json', import.meta.url))).version)
  else {
    const { mode, arg, values } = command
    exit = 1
    const [result, show] = mode === 'find' ? [await find(arg), renderCompanies]
      : mode === 'read' ? [await read(arg, values.exhibit), renderFiling]
      : [build(await load(mode, arg, values.history, fetch, values), values), render]
    console.log(values.json ? JSON.stringify(result, null, 2) : show(result))
  }
} catch (e) {
  const message = typeof e.code === 'string' && e.code.startsWith('E') ? 'Cannot read input file.' : e.message
  console.error(process.argv.includes('--json') ? JSON.stringify({ error: message, exit }) : message)
  process.exitCode = exit
}
// A proxy can keep the connection of a request that timed out for minutes, and Node.js would wait for that.
process.stdout.write('', () => process.exit())
