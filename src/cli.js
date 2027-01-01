#!/usr/bin/env node
import './proxy.js'
import { readFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { load } from './source.js'
import { build, day, render, validItem } from './timeline.js'

const help = `company-autopsy — trace a company's SEC current reports

  company-autopsy demo
  company-autopsy file submissions.json
  company-autopsy sec CIK [--history]    requires SEC_USER_AGENT

  --since YYYY-MM-DD      first filing date, inclusive
  --through YYYY-MM-DD    last filing date, inclusive
  --crossing YYYY-MM-DD   report on/before this day, filed after it
  --order filed|report    sort oldest first (default filed)
  --item 2.01             require an exact item code
  --history               include up to 12 older SEC files (sec only)
  --json                  machine-readable output
  --version               print the version
  --help                  show this guide`

function args() {
  const options = Object.fromEntries(['since', 'through', 'crossing', 'order', 'item'].map(k => [k, { type: 'string' }]))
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
  const [mode, arg] = positionals
  if (!['demo', 'file', 'sec'].includes(mode) || positionals.length !== (mode === 'demo' ? 1 : 2))
    throw Error('Choose demo, file PATH or sec CIK. See --help.')
  if (values.history && mode !== 'sec') throw Error('--history requires sec.')
  for (const key of ['since', 'through', 'crossing'])
    if (key in values && !day(values[key])) throw Error('Expected a calendar date in YYYY-MM-DD.')
  if (values.since > values.through) throw Error('--since must not follow --through.')
  if ('order' in values && !['filed', 'report'].includes(values.order)) throw Error('Order by filed or report.')
  if ('item' in values && !validItem(values.item)) throw Error('Expected one item code such as 2.01.')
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
    const result = build(await load(mode, arg, values.history, fetch, values), values)
    console.log(values.json ? JSON.stringify(result, null, 2) : render(result))
  }
} catch (e) {
  const message = typeof e.code === 'string' && e.code.startsWith('E') ? 'Cannot read input file.' : e.message
  console.error(process.argv.includes('--json') ? JSON.stringify({ error: message, exit }) : message)
  process.exitCode = exit
}
// A proxy can keep the connection of a request that timed out for minutes, and Node.js would wait for that.
process.stdout.write('', () => process.exit())
