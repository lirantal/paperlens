import type {
  CitationReport,
  CitationReportDocument,
  CitationRow,
  Paper,
  ProviderCitationResult,
  WebMentionResult,
  WebMentionSummary
} from './types.js'

function publicPaper({ id, title, arxivId, blogUrl, publishedDate }: Paper): Paper {
  const paper: Paper = { id, title, arxivId }
  if (blogUrl !== undefined) paper.blogUrl = blogUrl
  if (publishedDate !== undefined) paper.publishedDate = publishedDate
  return paper
}

function publicWebMentionResult(result: WebMentionResult): WebMentionResult {
  const mention: WebMentionResult = {
    url: result.url,
    publisher: result.publisher,
    type: result.type,
    ok: result.ok,
    verified: result.verified,
    status: result.status,
    matchedTerms: [...result.matchedTerms],
    fetchedAt: result.fetchedAt
  }

  if (result.title !== undefined) mention.title = result.title
  if (result.publishedDate !== undefined) mention.publishedDate = result.publishedDate
  if (result.httpStatus !== undefined) mention.httpStatus = result.httpStatus
  if (result.extractedTitle !== undefined) mention.extractedTitle = result.extractedTitle
  if (result.error !== undefined) mention.error = publicWebMentionError(result.error)

  return mention
}

function publicWebMentionError(error: string): string {
  if (/^Page returned HTTP [1-5][0-9]{2}$/.test(error)) return error
  if (error === 'Request failed (network or timeout)') return error
  return 'Request failed (network or timeout)'
}

function publicWebMentionSummary({
  count,
  verifiedCount,
  items
}: WebMentionSummary): WebMentionSummary {
  return {
    count,
    verifiedCount,
    items: items.map(publicWebMentionResult)
  }
}

// Only diagnostics constructed by our adapters may cross the public report boundary.
// Arbitrary fetch/JSON errors can contain URLs, headers, or credentials.
function publicProviderResult(result: ProviderCitationResult): ProviderCitationResult {
  const base = { source: result.source, fetchedAt: result.fetchedAt }
  if (result.ok) return { ...base, ok: true, citationCount: result.citationCount }

  const prefix = result.source === 'openAlex' ? 'OpenAlex' : 'Semantic Scholar'
  const httpError = result.error.match(
    /^(OpenAlex|Semantic Scholar) request failed with HTTP ([1-5][0-9]{2})$/
  )
  const missingCount =
    result.source === 'openAlex'
      ? 'OpenAlex response did not include a numeric cited_by_count'
      : 'Semantic Scholar response did not include a numeric citationCount'
  const error =
    httpError?.[1] === prefix || result.error === missingCount
      ? result.error
      : `${prefix} request failed (network or invalid response)`
  return { ...base, ok: false, error }
}

function publicCitationRow(row: CitationRow): CitationRow {
  const publicRow: CitationRow = {
    paper: publicPaper(row.paper),
    semanticScholar: publicProviderResult(row.semanticScholar),
    openAlex: publicProviderResult(row.openAlex),
    citationCountEstimate: row.citationCountEstimate
  }

  if (row.mentions !== undefined) publicRow.mentions = publicWebMentionSummary(row.mentions)

  return publicRow
}

/** Copy the public report fields without changing the collection result. */
export function createReportDocument(report: CitationReport): CitationReportDocument {
  return {
    schemaVersion: 1,
    generatedAt: report.generatedAt,
    rows: report.rows.map(publicCitationRow)
  }
}

export function serializeReportDocument(report: CitationReportDocument): string {
  return JSON.stringify(createReportDocument(report), null, 2)
}
