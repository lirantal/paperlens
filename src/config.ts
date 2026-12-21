import { readFile } from 'node:fs/promises'
import path from 'node:path'
import type { Paper, PaperlensConfig, WebMentionConfig, WebMentionType } from './types.js'

const requiredPaperKeys = ['id', 'title', 'arxivId']
const paperKeys = new Set([...requiredPaperKeys, 'blogUrl', 'publishedDate'])
const requiredMentionKeys = ['paperId', 'url', 'publisher', 'type']
const mentionKeys = new Set([...requiredMentionKeys, 'title', 'publishedDate', 'matchTerms'])
const mentionTypes = new Set<WebMentionType>(['blog', 'news', 'aggregator', 'vendor', 'other'])
const configKeys = new Set(['papers', 'mentions'])
const arxivIdPattern = /^\d{4}\.\d{4,5}$/

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function validationError(configPath: string, message: string): Error {
  return new Error(`Config validation failed at ${configPath}: ${message}`)
}

function isHttpUrlWithoutCredentials(value: unknown): boolean {
  // URL.parse can repair missing slashes and strip whitespace. Require a
  // literal HTTP(S) authority without user information before parsing.
  if (typeof value !== 'string' || !/^https?:\/\/[^/?#@]+(?:[/?#]|$)/i.test(value)) return false
  if (/[\s\\<>"`{}|^]|\p{Cc}|%(?![\da-f]{2})/iu.test(value)) return false
  return Boolean(URL.parse(value)?.hostname)
}

function isPublishedDate(value: unknown): boolean {
  if (typeof value !== 'string' || !/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(value)) return false
  // Round-trip in UTC to catch dates that roll over into the next month.
  const date = new Date(value)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}

function validatePaper(value: unknown, index: number, configPath: string): Paper {
  if (!isRecord(value)) {
    throw validationError(configPath, `papers[${index}] must be an object`)
  }

  const unknownKey = Object.keys(value).find((key) => !paperKeys.has(key))
  if (unknownKey !== undefined) {
    throw validationError(configPath, `papers[${index}] has unknown field ${unknownKey}`)
  }

  for (const key of requiredPaperKeys) {
    if (!(key in value)) {
      throw validationError(configPath, `papers[${index}] is missing ${key}`)
    }
    if (typeof value[key] !== 'string' || value[key].trim() === '') {
      throw validationError(configPath, `papers[${index}].${key} must be a non-empty string`)
    }
  }

  const paper = value as unknown as Paper
  if (!arxivIdPattern.test(paper.arxivId)) {
    throw validationError(configPath, `papers[${index}].arxivId must match YYYY.NNNN or YYYY.NNNNN`)
  }
  if ('blogUrl' in value && !isHttpUrlWithoutCredentials(value.blogUrl)) {
    throw validationError(
      configPath,
      `papers[${index}].blogUrl must be an absolute HTTP(S) URL with a hostname and no credentials`
    )
  }
  if ('publishedDate' in value && !isPublishedDate(value.publishedDate)) {
    throw validationError(
      configPath,
      `papers[${index}].publishedDate must be a valid calendar date in YYYY-MM-DD format`
    )
  }

  return paper
}

function validateMention(value: unknown, index: number, configPath: string): WebMentionConfig {
  if (!isRecord(value)) {
    throw validationError(configPath, `mentions[${index}] must be an object`)
  }

  const unknownKey = Object.keys(value).find((key) => !mentionKeys.has(key))
  if (unknownKey !== undefined) {
    throw validationError(configPath, `mentions[${index}] has unknown field ${unknownKey}`)
  }

  for (const key of requiredMentionKeys) {
    if (!(key in value)) {
      throw validationError(configPath, `mentions[${index}] is missing ${key}`)
    }
    if (typeof value[key] !== 'string' || value[key].trim() === '') {
      throw validationError(configPath, `mentions[${index}].${key} must be a non-empty string`)
    }
  }

  const mention = value as unknown as WebMentionConfig
  if (!isHttpUrlWithoutCredentials(mention.url)) {
    throw validationError(
      configPath,
      `mentions[${index}].url must be an absolute HTTP(S) URL with a hostname and no credentials`
    )
  }
  if (!mentionTypes.has(mention.type)) {
    throw validationError(
      configPath,
      `mentions[${index}].type must be one of blog, news, aggregator, vendor, other`
    )
  }
  if ('title' in value && (typeof value.title !== 'string' || value.title.trim() === '')) {
    throw validationError(configPath, `mentions[${index}].title must be a non-empty string`)
  }
  if ('publishedDate' in value && !isPublishedDate(value.publishedDate)) {
    throw validationError(
      configPath,
      `mentions[${index}].publishedDate must be a valid calendar date in YYYY-MM-DD format`
    )
  }
  if ('matchTerms' in value) {
    if (!Array.isArray(value.matchTerms) || value.matchTerms.length === 0) {
      throw validationError(configPath, `mentions[${index}].matchTerms must be a non-empty array`)
    }
    for (const [termIndex, term] of value.matchTerms.entries()) {
      if (typeof term !== 'string' || term.trim() === '') {
        throw validationError(
          configPath,
          `mentions[${index}].matchTerms[${termIndex}] must be a non-empty string`
        )
      }
    }
  }

  return mention
}

function validateConfig(value: unknown, configPath: string): PaperlensConfig {
  if (!isRecord(value)) {
    throw validationError(configPath, 'root must be an object')
  }

  const unknownKey = Object.keys(value).find((key) => !configKeys.has(key))
  if (unknownKey !== undefined) {
    throw validationError(configPath, `unknown root field ${unknownKey}`)
  }

  if (!Array.isArray(value.papers)) {
    throw validationError(configPath, 'papers must be an array')
  }
  if (value.papers.length === 0) {
    throw validationError(configPath, 'papers must be non-empty')
  }

  const papers = value.papers.map((paper, index) => validatePaper(paper, index, configPath))
  const ids = new Set<string>()
  for (const paper of papers) {
    if (ids.has(paper.id)) {
      throw validationError(configPath, `paper IDs must be unique; duplicate id ${paper.id}`)
    }
    ids.add(paper.id)
  }

  if (!('mentions' in value)) {
    return { papers }
  }
  if (!Array.isArray(value.mentions)) {
    throw validationError(configPath, 'mentions must be an array')
  }

  const mentions = value.mentions.map((mention, index) =>
    validateMention(mention, index, configPath)
  )
  for (const [index, mention] of mentions.entries()) {
    if (!ids.has(mention.paperId)) {
      throw validationError(
        configPath,
        `mentions[${index}].paperId must match a configured paper id; unknown id ${mention.paperId}`
      )
    }
  }

  return { papers, mentions }
}

export async function loadPaperlensConfig(configPath?: string): Promise<PaperlensConfig> {
  const resolvedPath = path.resolve(configPath ?? path.resolve(process.cwd(), 'paperlens.json'))
  let contents: string

  try {
    contents = await readFile(resolvedPath, 'utf8')
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    throw new Error(`Could not read config at ${resolvedPath}: ${message}`, { cause: error })
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(contents) as unknown
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    throw new Error(`Config at ${resolvedPath} is not valid JSON: ${message}`, { cause: error })
  }

  return validateConfig(parsed, resolvedPath)
}
