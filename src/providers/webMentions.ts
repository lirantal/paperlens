import type { Paper, WebMentionConfig, WebMentionResult, WebMentionSummary } from '../types.js'

const defaultTimeoutMs = 20_000
const defaultMaxBodyBytes = 2 * 1024 * 1024
const userAgent = 'Paperlens/1.1 (+https://github.com/lirantal/paperlens)'

const blockLevelTagPattern =
  /<\/?(?:address|article|aside|blockquote|br|caption|dd|details|dialog|div|dl|dt|fieldset|figcaption|figure|footer|form|h[1-6]|header|hr|li|main|nav|ol|option|p|pre|section|summary|table|tbody|td|tfoot|th|thead|tr|ul)\b[^>]*>/gi
const tagPattern = /<[^>]*>/g
const scriptAndStylePattern = /<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi
const titlePattern = /<title\b[^>]*>([\s\S]*?)<\/title\s*>/i

type WebMentionFetch = typeof fetch

export interface WebMentionVerificationOptions {
  fetch?: WebMentionFetch
  timeoutMs?: number
  maxBodyBytes?: number
  now?: () => Date
}

export function visibleText(html: string): string {
  return collapseWhitespace(
    decodeBasicHtmlEntities(
      html
        .replace(scriptAndStylePattern, ' ')
        .replace(blockLevelTagPattern, ' ')
        .replace(tagPattern, '')
    )
  ).toLowerCase()
}

export function extractTitle(html: string): string | undefined {
  const match = titlePattern.exec(html)
  const rawTitle = match?.[1]
  if (rawTitle === undefined) return undefined

  const title = collapseWhitespace(decodeBasicHtmlEntities(rawTitle.replace(tagPattern, '')))
  return title === '' ? undefined : title
}

export function matchTermsFor(entry: WebMentionConfig, paper: Paper): string[] {
  const terms = entry.matchTerms ?? [paper.title]
  const allTerms = [...terms, paper.arxivId]
  const blogUrlWithoutScheme = paper.blogUrl?.replace(/^https?:\/\//i, '')
  if (blogUrlWithoutScheme !== undefined) allTerms.push(blogUrlWithoutScheme)

  return uniqueNonEmptyStrings(allTerms)
}

export async function verifyWebMention(
  entry: WebMentionConfig,
  paper: Paper,
  options: WebMentionVerificationOptions = {}
): Promise<WebMentionResult> {
  const fetchImpl = options.fetch ?? fetch
  const fetchedAt = (options.now ?? (() => new Date()))().toISOString()
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? defaultTimeoutMs)

  try {
    const response = await fetchImpl(entry.url, {
      redirect: 'follow',
      headers: {
        Accept: 'text/html',
        'User-Agent': userAgent
      },
      signal: controller.signal
    })

    if (!response.ok) {
      return resultFor(entry, {
        ok: false,
        verified: false,
        status: 'Unreachable',
        matchedTerms: [],
        fetchedAt,
        httpStatus: response.status,
        error: `Page returned HTTP ${response.status}`
      })
    }

    const html = await readResponseText(response, options.maxBodyBytes ?? defaultMaxBodyBytes)
    const extractedTitle = extractTitle(html)
    const text = visibleText(html)
    const matchedTerms = matchTermsFor(entry, paper).filter((term) =>
      text.includes(normalizeTerm(term))
    )
    const verified = matchedTerms.length > 0

    return resultFor(entry, {
      ok: true,
      verified,
      status: verified ? 'Verified' : 'Not matched',
      matchedTerms,
      fetchedAt,
      httpStatus: response.status,
      extractedTitle,
      displayTitle: entry.title ?? extractedTitle
    })
  } catch {
    return resultFor(entry, {
      ok: false,
      verified: false,
      status: 'Unreachable',
      matchedTerms: [],
      fetchedAt,
      error: 'Request failed (network or timeout)'
    })
  } finally {
    clearTimeout(timeout)
  }
}

export async function collectWebMentions(
  entries: WebMentionConfig[],
  paper: Paper,
  options: WebMentionVerificationOptions = {}
): Promise<WebMentionSummary> {
  const items: WebMentionResult[] = []

  for (const entry of entries) {
    items.push(await verifyWebMention(entry, paper, options))
  }

  return {
    count: entries.length,
    verifiedCount: items.filter((item) => item.verified).length,
    items
  }
}

async function readResponseText(response: Response, maxBytes: number): Promise<string> {
  if (response.body === null) return ''

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  const chunks: string[] = []
  let bytesRead = 0
  let shouldCancel = true

  try {
    while (bytesRead < maxBytes) {
      const { done, value } = await reader.read()
      if (done) {
        shouldCancel = false
        break
      }

      const remainingBytes = maxBytes - bytesRead
      const chunk = value.byteLength > remainingBytes ? value.slice(0, remainingBytes) : value
      bytesRead += chunk.byteLength
      chunks.push(decoder.decode(chunk, { stream: true }))

      if (value.byteLength > remainingBytes) break
    }
  } finally {
    if (shouldCancel) await reader.cancel().catch(() => undefined)
  }

  chunks.push(decoder.decode())
  return chunks.join('')
}

function resultFor(
  entry: WebMentionConfig,
  result: Omit<WebMentionResult, 'url' | 'publisher' | 'type' | 'title' | 'publishedDate'>
): WebMentionResult {
  return {
    url: entry.url,
    publisher: entry.publisher,
    type: entry.type,
    title: entry.title,
    publishedDate: entry.publishedDate,
    ...result
  }
}

function normalizeTerm(term: string): string {
  return collapseWhitespace(decodeBasicHtmlEntities(term)).toLowerCase()
}

function collapseWhitespace(value: string): string {
  return value.replace(/[\s\u00a0]+/g, ' ').trim()
}

function decodeBasicHtmlEntities(value: string): string {
  return value
    .replace(/&nbsp;|&#160;|&#x0*a0;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
}

function uniqueNonEmptyStrings(values: string[]): string[] {
  const seen = new Set<string>()
  const uniqueValues: string[] = []

  for (const value of values) {
    const trimmedValue = value.trim()
    if (trimmedValue === '' || seen.has(trimmedValue)) continue
    seen.add(trimmedValue)
    uniqueValues.push(trimmedValue)
  }

  return uniqueValues
}
