export interface Paper {
  id: string
  title: string
  arxivId: string
  blogUrl?: string
  publishedDate?: string
}

export type WebMentionType = 'blog' | 'news' | 'aggregator' | 'vendor' | 'other'

export interface WebMentionConfig {
  paperId: string
  url: string
  publisher: string
  type: WebMentionType
  title?: string
  publishedDate?: string
  matchTerms?: string[]
}

export interface PaperlensConfig {
  papers: Paper[]
  mentions?: WebMentionConfig[]
}

export type ProviderName = 'semanticScholar' | 'openAlex'

export type ProviderCitationResult =
  | { source: ProviderName; fetchedAt: string; ok: true; citationCount: number }
  | { source: ProviderName; fetchedAt: string; ok: false; error: string }

export type WebMentionStatus = 'Verified' | 'Not matched' | 'Unreachable'

export interface WebMentionResult {
  url: string
  publisher: string
  type: WebMentionType
  title?: string
  publishedDate?: string
  ok: boolean
  verified: boolean
  status: WebMentionStatus
  matchedTerms: string[]
  fetchedAt: string
  httpStatus?: number
  extractedTitle?: string
  displayTitle?: string
  error?: string
}

export interface WebMentionSummary {
  count: number
  verifiedCount: number
  items: WebMentionResult[]
}

export interface CitationRow {
  paper: Paper
  semanticScholar: ProviderCitationResult
  openAlex: ProviderCitationResult
  citationCountEstimate: number | null
  mentions?: WebMentionSummary
}

export interface CitationReport {
  generatedAt: string
  rows: CitationRow[]
}

export interface CollectCitationOptions {
  semanticScholarApiKey?: string
  openAlexApiKey?: string
  openAlexMailto?: string
  delayBetweenPapersMs?: number
  requestTimeoutMs?: number
  mentions?: WebMentionConfig[]
}

/** Versioned public JSON contract, separate from the collection API. */
export interface CitationReportDocument extends CitationReport {
  schemaVersion: 1
}
