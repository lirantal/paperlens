import timers from 'node:timers/promises'
import type {
  CitationReport,
  CitationRow,
  CollectCitationOptions,
  Paper,
  ProviderCitationResult,
  WebMentionConfig
} from './types.js'
import { fetchOpenAlexCitations } from './providers/openAlex.js'
import { fetchSemanticScholarCitations } from './providers/semanticScholar.js'
import { collectWebMentions } from './providers/webMentions.js'

export async function collectCitationReport(
  papers: readonly Paper[],
  options: CollectCitationOptions = {}
): Promise<CitationReport> {
  const rows: CitationRow[] = []
  const mentionsByPaperId = groupMentionsByPaperId(options.mentions ?? [])

  for (const [index, paper] of papers.entries()) {
    const [semanticScholar, openAlex] = await Promise.all([
      fetchSemanticScholarCitations(paper.arxivId, {
        apiKey: options.semanticScholarApiKey,
        requestTimeoutMs: options.requestTimeoutMs
      }),
      fetchOpenAlexCitations(paper.arxivId, {
        apiKey: options.openAlexApiKey,
        mailto: options.openAlexMailto,
        requestTimeoutMs: options.requestTimeoutMs
      })
    ])

    const paperMentions = mentionsByPaperId.get(paper.id) ?? []
    const mentions =
      paperMentions.length > 0
        ? await collectWebMentions(paperMentions, paper, { timeoutMs: options.requestTimeoutMs })
        : undefined

    const row: CitationRow = {
      paper,
      semanticScholar,
      openAlex,
      citationCountEstimate: citationCountEstimate([semanticScholar, openAlex])
    }
    if (mentions !== undefined) row.mentions = mentions
    rows.push(row)

    if (index < papers.length - 1) {
      await timers.setTimeout(options.delayBetweenPapersMs ?? 1_100)
    }
  }

  return { generatedAt: new Date().toISOString(), rows }
}

function groupMentionsByPaperId(
  mentions: readonly WebMentionConfig[]
): Map<string, WebMentionConfig[]> {
  const mentionsByPaperId = new Map<string, WebMentionConfig[]>()

  for (const mention of mentions) {
    const existingMentions = mentionsByPaperId.get(mention.paperId)
    if (existingMentions === undefined) {
      mentionsByPaperId.set(mention.paperId, [mention])
    } else {
      existingMentions.push(mention)
    }
  }

  return mentionsByPaperId
}

function citationCountEstimate(results: readonly ProviderCitationResult[]): number | null {
  const successfulCounts = results
    .filter((result): result is Extract<ProviderCitationResult, { ok: true }> => result.ok)
    .map((result) => result.citationCount)

  return successfulCounts.length > 0 ? Math.max(...successfulCounts) : null
}
