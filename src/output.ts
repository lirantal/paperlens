import type { CitationReport, ProviderCitationResult, WebMentionResult } from './types.js'

const headers = ['Paper', 'arXiv ID', 'Semantic Scholar', 'OpenAlex', 'Estimate']
const unavailable = 'unavailable'
const unsafeCellCharacter = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/gu

const sanitizeCell = (cell: string): string =>
  cell.replace(/\|/g, '¦').replace(unsafeCellCharacter, ' ')

const providerCount = (result: ProviderCitationResult): string =>
  result.ok ? String(result.citationCount) : unavailable

const mentionRows = (report: CitationReport) =>
  report.rows.filter((row) => row.mentions !== undefined)

const mentionPageLabel = (item: WebMentionResult): string =>
  item.title ?? item.extractedTitle ?? item.url

const mentionTable = (headers: readonly string[], rows: readonly (readonly string[])[]): string => {
  const allRows = [headers, ...rows].map((row) => row.map(sanitizeCell))
  const widths = headers.map((_, column) =>
    Math.max(...allRows.map((row) => row[column]?.length ?? 0))
  )

  return [
    border(widths),
    padRow(allRows[0] ?? [], widths),
    border(widths),
    ...allRows.slice(1).map((row) => padRow(row, widths)),
    border(widths)
  ].join('\n')
}

const padRow = (cells: readonly string[], widths: readonly number[]): string =>
  `| ${cells.map((cell, index) => cell.padEnd(widths[index] ?? cell.length)).join(' | ')} |`

const border = (widths: readonly number[]): string =>
  `+-${widths.map((width) => '-'.repeat(width)).join('-+-')}-+`

export function renderCitationTable(report: CitationReport): string {
  const rows = report.rows.map((row) => [
    row.paper.title,
    row.paper.arxivId,
    providerCount(row.semanticScholar),
    providerCount(row.openAlex),
    row.citationCountEstimate === null ? unavailable : String(row.citationCountEstimate)
  ])
  const output = mentionTable(headers, rows)
  const rowsWithMentions = mentionRows(report)

  if (rowsWithMentions.length === 0) return output

  const summaryRows = rowsWithMentions.map((row) => [
    row.paper.title,
    String(row.mentions?.count ?? 0),
    String(row.mentions?.verifiedCount ?? 0)
  ])
  const pageRows = rowsWithMentions.flatMap(
    (row) =>
      row.mentions?.items.map((item) => [
        row.paper.title,
        item.publisher,
        item.type,
        item.publishedDate ?? '',
        item.status,
        mentionPageLabel(item),
        item.url
      ]) ?? []
  )

  return [
    output,
    '',
    'Web & industry mentions',
    '',
    mentionTable(['Paper', 'Mentions', 'Verified'], summaryRows),
    '',
    mentionTable(['Paper', 'Publisher', 'Type', 'Date', 'Status', 'Page', 'URL'], pageRows)
  ].join('\n')
}

const markdownCell = (value: string): string =>
  value
    .replace(unsafeCellCharacter, ' ')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/[\\`*_[\]{}()!#|~]/g, '\\$&')

const markdownRow = (cells: readonly string[]): string =>
  `| ${cells.map(markdownCell).join(' | ')} |`

/** Render Markdown without collecting data or performing IO. */
export function renderCitationMarkdown(report: CitationReport): string {
  const rows = report.rows.map((row) => [
    row.paper.title,
    row.paper.arxivId,
    providerCount(row.semanticScholar),
    providerCount(row.openAlex),
    row.citationCountEstimate === null ? unavailable : String(row.citationCountEstimate)
  ])
  const output = [
    `Generated at: ${markdownCell(report.generatedAt)}`,
    '',
    `| ${headers.join(' | ')} |`,
    `| ${headers.map(() => '---').join(' | ')} |`,
    ...rows.map(markdownRow)
  ].join('\n')
  const rowsWithMentions = mentionRows(report)

  if (rowsWithMentions.length === 0) return output

  const summaryRows = rowsWithMentions.map((row) => [
    row.paper.title,
    String(row.mentions?.count ?? 0),
    String(row.mentions?.verifiedCount ?? 0)
  ])
  const pageRows = rowsWithMentions.flatMap(
    (row) =>
      row.mentions?.items.map((item) => [
        row.paper.title,
        item.publisher,
        item.type,
        item.publishedDate ?? '',
        item.status,
        mentionPageLabel(item),
        item.url
      ]) ?? []
  )

  return [
    output,
    '',
    '## Web & industry mentions',
    '',
    '| Paper | Mentions | Verified |',
    '| --- | --- | --- |',
    ...summaryRows.map(markdownRow),
    '',
    '| Paper | Publisher | Type | Date | Status | Page | URL |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    ...pageRows.map(markdownRow)
  ].join('\n')
}
