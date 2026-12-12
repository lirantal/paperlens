# Phase 3a — public paper metadata

A report consumer should be able to join a paper to its public write-up
and group papers by publication date without a second lookup. Both fields
are optional and independent. A paper can supply either, both or neither.

| Field | Config contract |
| --- | --- |
| `blogUrl` | Absolute HTTP or HTTPS URL with a hostname, no user information and no surrounding whitespace |
| `publishedDate` | Paper publication date in `YYYY-MM-DD` form, including calendar and leap-year checks |

Omit unknown values. Explicit `null`, empty strings and invalid values fail
validation before collection. Keep the original strings, including URL
spelling. The publication date is independent of the report and fetch times.

## Data flow

1. Extend `Paper` and validate the optional keys separately from the three
   required keys. Keep rejecting unknown keys.
2. Carry the configured paper through the existing collector. Providers
   still receive only the arXiv ID and request options. Never fetch the blog URL.
3. Copy just the public fields into the [v1 report](reports.md), adding
   optional properties to its schema. Leave absent keys out of the document.
4. Verify that library JSON, CLI JSON and both saved snapshots agree. Keep
   citation estimates, diagnostics, table and Markdown output unchanged.

Reference discovery and automatic metadata lookup remain separate work.
