import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import {
  createReportDocument,
  serializeReportDocument,
  renderCitationMarkdown
} from '../src/main.js'
import type { CitationReport } from '../src/types.js'

const generatedAt = '2026-11-09T00:00:00.000Z'
const report: CitationReport = {
  generatedAt,
  rows: [
    {
      paper: { id: 'one', title: 'Paper One', arxivId: '1706.03762' },
      semanticScholar: {
        source: 'semanticScholar',
        fetchedAt: generatedAt,
        ok: true,
        citationCount: 0
      },
      openAlex: {
        source: 'openAlex',
        fetchedAt: generatedAt,
        ok: false,
        error: 'OpenAlex request failed with HTTP 503'
      },
      citationCountEstimate: 0
    },
    {
      paper: { id: 'two', title: 'Paper Two', arxivId: '1810.04805' },
      semanticScholar: {
        source: 'semanticScholar',
        fetchedAt: generatedAt,
        ok: false,
        error: 'failed https://example.com/?api_key=secret'
      },
      openAlex: { source: 'openAlex', fetchedAt: generatedAt, ok: false, error: 'Bearer secret' },
      citationCountEstimate: null
    }
  ]
}

test('exports a versioned independent document retaining zero and unavailable outcomes', () => {
  const original = structuredClone(report)
  const document = createReportDocument(report)
  assert.equal(document.schemaVersion, 1)
  assert.equal(document.generatedAt, generatedAt)
  assert.equal(document.rows[0]?.citationCountEstimate, 0)
  assert.equal(document.rows[1]?.citationCountEstimate, null)
  assert.deepEqual(document.rows[0], report.rows[0])
  assert.notEqual(document.rows[0]?.paper, report.rows[0]?.paper)
  assert.deepEqual(report, original)
  assert.equal('schemaVersion' in report, false)
  assert.deepEqual(JSON.parse(serializeReportDocument(document)), document)
  assert.doesNotMatch(serializeReportDocument(document), /secret|example\.com|Bearer/)
  assert.match(serializeReportDocument(document), /HTTP 503/)
})

test('strips extra fields and only retains recognized public diagnostics', () => {
  const input = structuredClone(report)
  Object.assign(input.rows[0]!.paper, { apiKey: 'secret' })
  Object.assign(input.rows[0]!.semanticScholar, { headers: { authorization: 'secret' } })
  input.rows[1]!.openAlex = {
    source: 'openAlex',
    fetchedAt: generatedAt,
    ok: false,
    error: 'OpenAlex response did not include a numeric cited_by_count'
  }
  input.rows[1]!.semanticScholar = {
    source: 'semanticScholar',
    fetchedAt: generatedAt,
    ok: false,
    error: 'Semantic Scholar response did not include a numeric citationCount'
  }
  const json = serializeReportDocument(createReportDocument(input))
  assert.doesNotMatch(json, /secret|apiKey|authorization|headers/)
  assert.match(json, /numeric cited_by_count/)
  assert.match(json, /numeric citationCount/)
})

test('copies public mention data without leaking internal mention fields', () => {
  const input = structuredClone(report)
  input.rows[0]!.mentions = {
    count: 2,
    verifiedCount: 1,
    items: [
      {
        url: 'https://coverage.example/post',
        publisher: 'Coverage Example',
        type: 'news',
        title: 'Configured title',
        publishedDate: '2024-02-29',
        ok: true,
        verified: true,
        status: 'Verified',
        matchedTerms: ['Paper One'],
        fetchedAt: generatedAt,
        httpStatus: 200,
        extractedTitle: 'Fetched title',
        displayTitle: 'Internal display title'
      },
      {
        url: 'https://coverage.example/blocked',
        publisher: 'Blocked Example',
        type: 'aggregator',
        ok: false,
        verified: false,
        status: 'Unreachable',
        matchedTerms: [],
        fetchedAt: generatedAt,
        error: 'Page returned HTTP 403'
      }
    ]
  }

  const document = createReportDocument(input)

  assert.equal(document.rows[1]?.mentions, undefined)
  assert.deepEqual(document.rows[0]?.mentions, {
    count: 2,
    verifiedCount: 1,
    items: [
      {
        url: 'https://coverage.example/post',
        publisher: 'Coverage Example',
        type: 'news',
        title: 'Configured title',
        publishedDate: '2024-02-29',
        ok: true,
        verified: true,
        status: 'Verified',
        matchedTerms: ['Paper One'],
        fetchedAt: generatedAt,
        httpStatus: 200,
        extractedTitle: 'Fetched title'
      },
      {
        url: 'https://coverage.example/blocked',
        publisher: 'Blocked Example',
        type: 'aggregator',
        ok: false,
        verified: false,
        status: 'Unreachable',
        matchedTerms: [],
        fetchedAt: generatedAt,
        error: 'Page returned HTTP 403'
      }
    ]
  })
  assert.doesNotMatch(serializeReportDocument(document), /Internal display title|displayTitle/)
})

test('renders portable Markdown escaping HTML, links, delimiters and line breaks', () => {
  const input = structuredClone(report)
  input.rows[0]!.paper.title =
    '<img src=x> & [link](javascript:alert(1)) | `*title*` \\\n\u001b\u0085\u2028'
  const output = renderCitationMarkdown(createReportDocument(input))
  assert.match(output, /Generated at: 2026-11-09/)
  assert.match(output, /\| --- \| --- \| --- \| --- \| --- \|/)
  assert.match(output, /&lt;img src=x&gt; &amp;/)
  assert.ok(output.includes('\\[link\\]\\(javascript:alert\\(1\\)\\) \\|'))
  assert.ok(output.includes('\\`\\*title\\*\\`'))
  assert.doesNotMatch(output, /<img|\u001b|\u0085|\u2028|secret/)
  assert.equal(output.split('\n').length, 6)
  assert.match(output, /\| 0 \| unavailable \| 0 \|/)
  assert.match(output, /\| unavailable \| unavailable \| unavailable \|/)
  assert.equal(renderCitationMarkdown({ generatedAt, rows: [] }).split('\n').length, 4)
})

test('ships a versioned schema requiring paper identity and per-provider outcomes', async () => {
  const schema = JSON.parse(
    await readFile(new URL('../schemas/citation-report-v1.json', import.meta.url), 'utf8')
  )
  assert.equal(schema.properties.schemaVersion.const, 1)
  assert.deepEqual(schema.required, ['schemaVersion', 'generatedAt', 'rows'])
  assert.deepEqual(schema.properties.rows.items.required, [
    'paper',
    'semanticScholar',
    'openAlex',
    'citationCountEstimate'
  ])
  const mentions = schema.properties.rows.items.properties.mentions
  assert.equal(mentions.type, 'object')
  assert.deepEqual(mentions.required, ['count', 'verifiedCount', 'items'])
  assert.deepEqual(mentions.properties.items.items.required, [
    'url',
    'publisher',
    'type',
    'ok',
    'verified',
    'status',
    'matchedTerms',
    'fetchedAt'
  ])
  assert.deepEqual(mentions.properties.items.items.properties.type.enum, [
    'blog',
    'news',
    'aggregator',
    'vendor',
    'other'
  ])
  assert.deepEqual(mentions.properties.items.items.properties.status.enum, [
    'Verified',
    'Not matched',
    'Unreachable'
  ])
  const mentionUrlPattern = new RegExp(mentions.properties.items.items.properties.url.pattern, 'u')
  assert.match('https://coverage.example/post', mentionUrlPattern)
  assert.doesNotMatch('https://reader:secret@coverage.example/post', mentionUrlPattern)
  const mentionDatePattern = new RegExp(
    mentions.properties.items.items.properties.publishedDate.pattern
  )
  assert.match('2024-02-29', mentionDatePattern)
  assert.doesNotMatch('2024-02-30', mentionDatePattern)
  assert.match(
    generatedAt,
    new RegExp(mentions.properties.items.items.properties.fetchedAt.pattern)
  )
  assert.deepEqual(
    createReportDocument(report).rows.map((row) => row.mentions),
    [undefined, undefined]
  )
  const documentWithMentions = createReportDocument({
    generatedAt,
    rows: [
      {
        ...report.rows[0]!,
        mentions: {
          count: 1,
          verifiedCount: 1,
          items: [
            {
              url: 'https://coverage.example/post',
              publisher: 'Coverage Example',
              type: 'blog',
              ok: true,
              verified: true,
              status: 'Verified',
              matchedTerms: ['Paper One'],
              fetchedAt: generatedAt,
              httpStatus: 200,
              extractedTitle: 'Fetched title'
            }
          ]
        }
      }
    ]
  })
  assert.equal(documentWithMentions.rows[0]?.mentions?.count, 1)
  assert.equal(documentWithMentions.rows[0]?.mentions?.items[0]?.status, 'Verified')
  const paper = schema.properties.rows.items.properties.paper
  assert.deepEqual(paper.required, ['id', 'title', 'arxivId'])
  assert.equal(paper.properties.blogUrl.type, 'string')
  const urlPattern = new RegExp(paper.properties.blogUrl.pattern, 'u')
  for (const blogUrl of [
    'HTTPS://Example.org:443/Posts/Café?q=a%20b#part',
    'http://example.org',
    'https://example.org:65535/path?query=value#part',
    `https://example.org/${'a'.repeat(2048)}`
  ]) {
    assert.match(blogUrl, urlPattern)
  }
  for (const blogUrl of [
    '/posts/one',
    'ftp://example.org',
    'https:',
    'https:example.org',
    'https:///posts',
    'https://:443',
    'https://bad host',
    'https://example.org:abc/',
    'https://[',
    'https://[::1',
    'https://example.org:99999',
    ' https://example.org',
    'https://example.org ',
    'https://example.org/a b',
    'https://reader@example.org',
    'https://reader:demo@example.org',
    'https://example.org/%zz',
    'https://example.org/<post>',
    'https://example.org/a\\b',
    'https://example.org/\u0001',
    'https://example.org/\u007F'
  ]) {
    assert.doesNotMatch(blogUrl, urlPattern)
  }
  assert.equal(paper.properties.publishedDate.format, 'date')
  const datePattern = new RegExp(paper.properties.publishedDate.pattern)
  for (const publishedDate of [
    '0004-02-29',
    '0096-02-29',
    '2024-02-29',
    '2000-02-29',
    '2024-12-31'
  ]) {
    assert.match(publishedDate, datePattern)
  }
  for (const publishedDate of [
    '2024-2-29',
    '2024-02-29 ',
    '2024-02-29T00:00:00Z',
    '0000-01-01',
    '2024-00-01',
    '2024-13-01',
    '2024-02-31',
    '2024-04-31',
    '2024-03-00',
    '2023-02-29',
    '1900-02-29'
  ]) {
    assert.doesNotMatch(publishedDate, datePattern)
  }
})
