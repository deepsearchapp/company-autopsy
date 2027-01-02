![Company Autopsy — an office tower with a filing drawer pulled out](art/cover.jpg)

# Company Autopsy

**Could you have cited that filing on May 1?** An 8-K has an April 29 report date. The company filed it on May 6. Sorting by report date alone puts it in your April research.

Company Autopsy builds a timeline of a company's SEC Form 8-K filings and amendments. It shows both dates, flags filings that cross a cutoff you choose and links each live result to the filing on EDGAR. It also finds the filing in which a company first said something.

By [DeepSearch](https://deepsearch.app) · [Agent instructions](SKILL.md) · [MIT](LICENSE) · Node.js 22+ · No API key or dependencies

## Try it offline

```sh
git clone --depth 1 --branch v1.3.0 https://github.com/deepsearchapp/company-autopsy.git
cd company-autopsy
node src/cli.js demo --crossing 2025-05-01
```

To give it to your agent as a skill, run `npx skills add deepsearchapp/company-autopsy` in your project.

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

Two companies have been called Bed Bath & Beyond. Find the one you mean, look at its filings and read the one about its bankruptcy. Replace the sample contact with your own public contact before running.

```sh
export SEC_USER_AGENT='Your Organization research@example.org'
node src/cli.js find Bed Bath and Beyond
node src/cli.js sec 886158 --item 1.03
node src/cli.js read https://www.sec.gov/Archives/edgar/data/886158/000119312523111754/0001193125-23-111754-index.html
```

```text
0001130713  NEIGHBORHOOD INTELLIGENCE, INC.  NXH  TN
            until 2026-08-14  BED BATH & BEYOND, INC.
            until 2025-08-22  BEYOND, INC.
            until 2023-11-03  OVERSTOCK.COM, INC
0000886158  20230930-DK-Butterfly-1, Inc.  NJ
            until 2023-09-20  BED BATH & BEYOND INC
```

- **`find`** gives the number the SEC uses for a company, its Central Index Key (CIK). It knows tickers, current names and the names companies had before, also of companies that no longer exist. Check the names and dates before you go on. The SEC's own search leaves out some companies. If yours is missing, look at [EDGAR](https://www.sec.gov/edgar/search/).
- **`sec`** lists the 8-K filings. Large companies need `--history` or a start date for older ones, as in `sec 19617 --history --since 2025-06-01` for JPMorgan. Add `--form 10-K,10-Q` for annual and quarterly reports instead, or `--form 6-K` for a foreign company, as in `sec 1639920 --form 6-K` for Spotify.
- **`read`** shows the text of one filing of any form and lists its exhibits. The news is often in a press release, so read that too, with `--exhibit 99.1` or its own link. The filing says which number it has. Pictures and PDFs have no text. Open those in a browser.

**When did a company first say it?** `search` lists its filings with the exact words you give, oldest first, and names the exhibit that has them. `read --find` shows only the paragraphs with these words, in the form and all exhibits.

```sh
node src/cli.js search 886158 "substantial doubt" --since 2022-01-01
node src/cli.js read https://www.sec.gov/Archives/edgar/data/886158/000119312523002004/0001193125-23-002004-index.html --find "substantial doubt"
```

```text
Filed 2022-09-30    Report 2022-08-27    10-Q
  in 10-Q
Filed 2023-01-05    Report 2022-11-26    NT 10-Q
  in NT 10-Q
Filed 2023-01-05    Report 2023-01-04    8-K
  in EX-99.1
```

Read the passage before you call it a warning. In September 2022 the company only described how it checks for such doubt. On January 5, 2023 it had concluded "that there is substantial doubt about the Company’s ability to continue as a going concern". `search` uses the SEC's [full-text search](https://www.sec.gov/edgar/search/), which begins in 2001. It finds only these words in this order, so try several phrases. On the SEC's website, a phrase with an apostrophe or an "&" misses many filings, because the index has those signs in several spellings. `search` looks for all of them at once.

These four ask the SEC and nobody else. `find` and `read` use www.sec.gov, `sec` uses data.sec.gov, and `search` uses efts.sec.gov. They send the name, number, words or link you give and your user agent, through the proxy in `HTTPS_PROXY` if there is one. If a cloud session limits network access, allow these sites first. The SEC can see your IP. No telemetry, account or paid service. Follow the [SEC access policy](https://www.sec.gov/os/accessing-edgar-data). Run queries sequentially.

`read` and `sec` make one request and `find` two or three. With `--history`, `sec` adds one per archive that can hold filings in your dates, spaced at least 350 ms apart, and refuses more than 12 archives. Large banks have dozens, so give those a start date. `search` makes one request per 100 documents, up to 10, with the same space between them, and says if there are more. Each response has a 15 second timeout, or 30 for a company's name and a search and 60 for a filing. If the SEC's server has a problem, the tool tries once more, and up to three times for a search, where that happens often. Then a failed request stops the run. The limit for a response is 16 MiB. Of a larger filing, `read` shows what is in the first 16 MiB and says so.

For a saved [submissions JSON file](https://www.sec.gov/search-filings/edgar-application-programming-interfaces), use `node src/cli.js file submissions.json --json`. Supply the full root object, up to 16 MiB, with `cik`, `name`, `filings.recent` and `filings.files`. See [the example](examples/demo.json). The local reader never opens linked archives. Set `fictional` to true for invented data to suppress EDGAR links.

## Read the results

| Option | Behavior |
| --- | --- |
| `--since DATE`, `--through DATE` | Inclusive filing date window. All dates use YYYY-MM-DD. |
| `--crossing DATE` | Keep rows where report date ≤ DATE < filing date. This deliberately looks forward. |
| `--order filed`, `--order report` | Earliest first. Missing report dates sort last. Ties use filing date then accession. |
| `--item CODE` | Exact match, retaining other items from the same filing. A warning counts filings that use the number from before or after August 23, 2004. |
| `--form 10-K,10-Q` | List these forms instead of 8-K, each with its amendments. `10k` works, too, and `all` lists every form. Only 8-K filings have items. `search` looks through all forms unless you name some. |
| `--history` | Include older submissions files in live mode. With a date option, only those that can match. |
| `--exhibit 99.1` | For `read`. Show this exhibit instead of the form. `--exhibit 99` shows all whose number starts with 99. |
| `--find WORDS` | For `read`. Show only the paragraphs with these words, in the form and its exhibits. Capital letters, line breaks and the form of quotes don't matter. If there are none, the command fails. |
| `--json` | One JSON object on stdout. Errors go to stderr as JSON. |

Filters combine. Exit 0 includes empty results. Exit 1 means input or retrieval failed. Exit 2 means incorrect usage. Run `node src/cli.js --help` for syntax and `npm test` for offline tests.

JSON schema version 1 of a timeline includes entity, mode, filters, counts, warnings, coverage and entries. Each entry has its accession, form, dates, signed calendar-day difference, items, filing index URL and zero-based source row. `items` is empty for other forms than 8-K. Match its source to `coverage.sources` for a SHA-256 of the input bytes and, for live data, retrieval time. In the root file, rows index `filings.recent`. In older files they index the top-level columns. A digest identifies the bytes you used. Save the source separately for replay.

`find` returns up to 20 `companies` with `cik`, `name`, `tickers`, `state` (EDGAR's code for the state or country) and `formerNames`, each with the day `until` which it was used. `more` counts the companies that were left out. If only the list of tickers has the company, `state` and `formerNames` are null, which means unknown. `read` returns entity, form, accession, filed, report, url and `documents`. Each document has its type, description, url and number of characters. Those you asked for also have their `text`, or with `--find` the `places`, a list of paragraphs. `search` returns the `words` it looked for, filters, counts, warnings and `entries`. Each entry is one filing with its form, accession, filed, report and url, and the `documents` with the words.

## What the dates can tell you

- Without `--form`, only Forms 8-K and 8-K/A are listed. Most foreign companies report events on Form 6-K instead. A warning counts those. The report date of an annual or quarterly report is the end of its period, and that of a proxy statement is the day of the meeting. The default loads recent submissions. Check `olderFilesOmitted` before interpreting a gap. It counts unread files that can hold filings in your dates. `olderFilesOutsideDates` counts the rest. Even a full run covers only what EDGAR supplies for this CIK.
- A [Form 8-K](https://www.sec.gov/files/form8-k.pdf) can cover several events. Its report date need not apply to each item. Missing dates stay unknown. Item labels are reading aids. Filings before August 23, 2004 use other numbers, such as 5 for today's 8.01. Their labels follow [the SEC's table](https://www.sec.gov/submit-filings/filer-support-resources/how-do-i-guides/understand-automated-conformance-rules-edgar-data-fields). Unrecognized codes stay visible.
- The filing date filter operates on today's metadata. It cannot reconstruct an earlier database, tell you the first time news broke or measure filing compliance. The displayed company name can also change.
- Each accession stays separate. Read the linked documents before connecting an amendment to an original, identifying a transaction or drawing conclusions about causes. Company Autopsy makes no assessment of business health.

The cover uses an AI-generated illustration. DeepSearch retains its name and marks. External filings remain with their respective owners.
