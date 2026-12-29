import { parseArgs } from 'node:util'
import { persistReportDocument } from './persist.js'
import { collectCitationReport } from './collect.js'
import { loadPaperlensConfig } from './config.js'
import { createReportDocument, serializeReportDocument } from './report.js'
import { renderCitationMarkdown, renderCitationTable } from './output.js'
import type { ProviderCitationResult } from './types.js'

const usage = `Usage: paperlens [--config <path>] [--json | --markdown] [--output-dir <path>]

Options:
  -c, --config <path>      Read papers from a config file
      --output-dir <path>  Save latest.json and history snapshots
      --json               Print a versioned JSON report
      --markdown           Print a Markdown report
  -h, --help               Show this help message

Defaults:
  Config: paperlens.json in the current working directory
  Report: table
  Files are saved only with --output-dir`

export interface CliIo {
  stdout: (text: string) => void
  stderr: (text: string) => void
}

export async function runCli (
  args: readonly string[],
  io: CliIo = { stdout: console.log, stderr: console.error }
): Promise<number> {
  let values: { config?: string, help?: boolean, json?: boolean, markdown?: boolean, 'output-dir'?: string }

  try {
    ({ values } = parseArgs({
      args: [...args],
      options: {
        config: { type: 'string', short: 'c' },
        help: { type: 'boolean', short: 'h' },
        json: { type: 'boolean' },
        markdown: { type: 'boolean' },
        'output-dir': { type: 'string' }
      },
      strict: true,
      allowPositionals: false
    }))
  } catch (error) {
    io.stderr(`paperlens: ${errorMessage(error)}`)
    return 1
  }

  if (values.json && values.markdown) {
    io.stderr('paperlens: --json and --markdown are mutually exclusive')
    return 1
  }

  if (values.config !== undefined && !values.config.trim()) {
    io.stderr('paperlens: --config must not be empty')
    return 1
  }

  if (values['output-dir'] !== undefined && !values['output-dir'].trim()) {
    io.stderr('paperlens: --output-dir must not be empty')
    return 1
  }

  if (values.help) {
    io.stdout(usage)
    return 0
  }

  try {
    const config = await loadPaperlensConfig(values.config)
    const report = await collectCitationReport(config.papers, {
      semanticScholarApiKey: process.env.SEMANTIC_SCHOLAR_API_KEY,
      openAlexApiKey: process.env.OPENALEX_API_KEY,
      openAlexMailto: process.env.OPENALEX_MAILTO
    })
    const document = createReportDocument(report)
    if (values['output-dir'] !== undefined) await persistReportDocument(document, values['output-dir'])
    io.stdout(values.json
      ? serializeReportDocument(document)
      : values.markdown ? renderCitationMarkdown(document) : renderCitationTable(document))
    for (const row of document.rows) {
      warnIfUnavailable(row.semanticScholar, row.paper.arxivId, io)
      warnIfUnavailable(row.openAlex, row.paper.arxivId, io)
    }
    return 0
  } catch (error) {
    io.stderr(`paperlens: ${errorMessage(error)}`)
    return 1
  }
}

function warnIfUnavailable (result: ProviderCitationResult, arxivId: string, io: CliIo): void {
  if (!result.ok) io.stderr(`paperlens: ${result.source} unavailable: ${result.error} (arXiv: ${arxivId})`)
}

function errorMessage (error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
