import { createHash } from 'node:crypto'
import { open } from 'node:fs/promises'
import { setTimeout as wait } from 'node:timers/promises'
import { cik, mayMatch } from './timeline.js'

const limit = 16 * 1024 * 1024
export async function bytes(stream) {
  const chunks = []
  let total = 0
  for await (const chunk of stream) {
    total += chunk.length
    if (total > limit) throw Error('Input exceeds 16 MiB.')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

function decode(buffer, source) {
  const sha256 = createHash('sha256').update(buffer).digest('hex')
  const encoding = buffer[0] === 0xff && buffer[1] === 0xfe ? 'utf-16le' : 'utf-8'
  try {
    return { data: JSON.parse(new TextDecoder(encoding).decode(buffer)), source, sha256 }
  } catch {
    throw Error('Expected a JSON submissions file.')
  }
}

// One answer from the SEC. If its server has a problem, a second request often works.
export async function get(url, request = fetch, seconds = 15, tries = 2) {
  const agent = process.env.SEC_USER_AGENT
  if (!agent || !/^[ -~]{1,180}$/.test(agent) || !/\S+@\S+\.\S+/.test(agent))
    throw Error('Set SEC_USER_AGENT to your organization and public contact email.')
  const res = await request(url, {
    headers: { 'User-Agent': agent }, redirect: 'error', signal: AbortSignal.timeout(seconds * 1000)
  }).catch(error => {
    // Node.js only says "fetch failed". The reason is behind it, such as a proxy that blocks the site.
    while (error.cause) error = error.cause
    throw Error('Could not reach ' + new URL(url).host + ': ' + (error.message || error.code))
  })
  if (res.ok) return res.body
  await res.body?.cancel()
  if (res.status < 500) throw Error('SEC HTTP ' + res.status + '. Check the CIK or link and the access policy before retrying.')
  if (tries < 2) throw Error('SEC HTTP ' + res.status + '. Its server has a problem. Try again in a few minutes.')
  await wait(1000)
  return get(url, request, seconds, tries - 1)
}

export async function load(mode, arg, history, request = fetch, filters = {}) {
  const live = mode === 'sec'
  const id = live ? cik(arg) : null
  async function submissions(file) {
    const url = 'https://data.sec.gov/submissions/' + file
    return { ...decode(await bytes(await get(url, request)), url), fetchedAt: new Date().toISOString() }
  }
  async function local() {
    const demo = mode === 'demo'
    const path = demo ? new URL('../examples/demo.json', import.meta.url) : arg
    const handle = await open(path, 'r')
    try {
      if (!(await handle.stat()).isFile()) throw Error('Expected a regular file.')
      return decode(await bytes(handle.createReadStream({ autoClose: false })), demo ? 'examples/demo.json' : 'local')
    } finally {
      await handle.close()
    }
  }
  const first = live ? await submissions('CIK' + id + '.json') : await local()
  const root = first.data
  if (!root?.filings?.recent || !Array.isArray(root.filings.files))
    throw Error('Expected an SEC submissions object with filings.recent and filings.files.')
  if (live && cik(root.cik) !== id) throw Error('Response CIK differs from request.')
  const parts = [{ ...first, data: root.filings.recent }]
  if (history && live) {
    const files = root.filings.files.filter(file => mayMatch(file, filters))
    if (files.length > 12)
      throw Error('More than 12 archive files (' + files.length + '). Narrow the filing dates with --since or --through, or omit --history for recent filings only.')
    for (const file of files) {
      if (typeof file?.name !== 'string' || !file.name.startsWith('CIK' + id + '-') ||
        !/^CIK\d{10}-submissions-\d{3}\.json$/.test(file.name)) throw Error('Unexpected SEC archive name.')
      await wait(350)
      parts.push(await submissions(file.name))
    }
  }
  if (mode === 'file' && root.fictional === true) mode = 'demo'
  return { mode, root, parts }
}
