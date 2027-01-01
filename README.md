![Company Autopsy — an office tower with a filing drawer pulled out](art/cover.jpg)

# Company Autopsy

**Could you have cited that filing on May 1?** An 8-K has an April 29 report date. The company filed it on May 6. Sorting by report date alone puts it in your April research.

Company Autopsy builds a timeline of a company's SEC Form 8-K filings and amendments. It shows both dates, flags filings that cross a cutoff you choose and links each live result to the filing on EDGAR.

By [DeepSearch](https://deepsearch.app) · [Agent instructions](SKILL.md) · [MIT](LICENSE) · Node.js 22+ · No API key or dependencies

## Try it offline

```sh
git clone --depth 1 --branch v1.1.2 https://github.com/deepsearchapp/company-autopsy.git
cd company-autopsy
node src/cli.js demo --crossing 2025-05-01
```

The fictional Switchyard Lantern Co. has two filings that cross May 1.

| Report date | Filed | Form | Calendar days apart |
| --- | --- | --- | ---: |
| April 29 | May 6 | 8-K | 7 |
| April 29 | May 22 | 8-K/A | 23 |

Both list item 2.01, covering completed acquisitions or dispositions of assets. Counting rows as transactions would be a mistake. You need the filing text to establish what changed.

```sh
node src/cli.js demo --through 2025-05-01 --item 2.01 --json
node src/cli.js demo --through 2025-05-06 --item 2.01 --json
node src/cli.js demo --order report
```

The first query returns zero filings. On May 6 one qualifies. The last command sorts all four filings by report date, with each amendment still on its own line.

## Check a real company

Use the company's numeric Central Index Key (CIK) from [EDGAR](https://www.sec.gov/edgar/search/). Confirm the entity first. Replace the sample contact with your own public contact before running. The example CIKs are Apple's and JPMorgan's.

```sh
export SEC_USER_AGENT='Your Organization research@example.org'
node src/cli.js sec 320193 --since 2025-01-01 --item 2.02
node src/cli.js sec 320193 --history --crossing 2025-05-01 --json
node src/cli.js sec 19617 --history --since 2025-06-01
```

Only `sec` makes network requests. It sends the CIK and your user agent to data.sec.gov, through the proxy in `HTTPS_PROXY` if there is one. If a cloud session limits network access, allow that site first. The SEC can see your IP. No telemetry, account or paid service. Follow the [SEC access policy](https://www.sec.gov/os/accessing-edgar-data). Run queries sequentially. The CLI makes one request by default. With `--history` it adds one per archive that can hold filings in your dates, spaced at least 350 ms apart, and refuses more than 12 archives. Large banks have dozens, so give those a start date. Each response has a 15 second timeout and a 16 MiB limit. A failed request stops the run.

For a saved [submissions JSON file](https://www.sec.gov/search-filings/edgar-application-programming-interfaces), use `node src/cli.js file submissions.json --json`. Supply the full root object, up to 16 MiB, with `cik`, `name`, `filings.recent` and `filings.files`. See [the example](examples/demo.json). The local reader never opens linked archives. Set `fictional` to true for invented data to suppress EDGAR links.

## Read the results

| Option | Behavior |
| --- | --- |
| `--since DATE`, `--through DATE` | Inclusive filing date window. All dates use YYYY-MM-DD. |
| `--crossing DATE` | Keep rows where report date ≤ DATE < filing date. This deliberately looks forward. |
| `--order filed`, `--order report` | Earliest first. Missing report dates sort last. Ties use filing date then accession. |
| `--item CODE` | Exact match, retaining other items from the same filing. A warning counts filings that use the number from before or after August 23, 2004. |
| `--history` | Include older submissions files in live mode. With a date option, only those that can match. |
| `--json` | One JSON object on stdout. Errors go to stderr as JSON. |

Filters combine. Exit 0 includes empty results. Exit 1 means input or retrieval failed. Exit 2 means incorrect usage. Run `node src/cli.js --help` for syntax and `npm test` for offline tests.

JSON schema version 1 includes entity, mode, filters, counts, warnings, coverage and entries. Each entry has its accession, form, dates, signed calendar-day difference, items, filing index URL and zero-based source row. Match its source to `coverage.sources` for a SHA-256 of the input bytes and, for live data, retrieval time. In the root file, rows index `filings.recent`. In older files they index the top-level columns. A digest identifies the bytes you used. Save the source separately for replay.

## What the dates can tell you

- Only 8-K and 8-K/A metadata are included. The default loads recent submissions. Check `olderFilesOmitted` before interpreting a gap. It counts unread files that can hold filings in your dates. `olderFilesOutsideDates` counts the rest. Even a full run covers only what EDGAR supplies for this CIK.
- A [Form 8-K](https://www.sec.gov/files/form8-k.pdf) can cover several events. Its report date need not apply to each item. Missing dates stay unknown. Item labels are reading aids. Filings before August 23, 2004 use other numbers, such as 5 for today's 8.01. Their labels follow [the SEC's table](https://www.sec.gov/submit-filings/filer-support-resources/how-do-i-guides/understand-automated-conformance-rules-edgar-data-fields). Unrecognized codes stay visible.
- The filing date filter operates on today's metadata. It cannot reconstruct an earlier database, tell you the first time news broke or measure filing compliance. The displayed company name can also change.
- Each accession stays separate. Read the linked documents before connecting an amendment to an original, identifying a transaction or drawing conclusions about causes. Company Autopsy makes no assessment of business health.

The cover uses an AI-generated illustration. DeepSearch retains its name and marks. External filings remain with their respective owners.
