import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { collectCitationReport } from '../src/collect.js'
import { createReportDocument, serializeReportDocument } from '../src/report.js'

const originalFetch = globalThis.fetch

const jsonResponse = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers }
  })

afterEach(() => {
  globalThis.fetch = originalFetch
})

test('keeps both provider counts and uses the conservative maximum', async () => {
  globalThis.fetch = async (input) => {
    const url = String(input)
    return url.includes('semanticscholar')
      ? jsonResponse({ citationCount: 7 })
      : jsonResponse({ results: [{ cited_by_count: 11 }] })
  }

  const report = await collectCitationReport(
    [{ id: 'paper-one', title: 'Paper One', arxivId: '1706.03762' }],
    { delayBetweenPapersMs: 0 }
  )

  assert.equal(report.rows[0]?.citationCountEstimate, 11)
  assert.equal(report.rows[0]?.semanticScholar.ok, true)
  assert.equal(report.rows[0]?.openAlex.ok, true)
})

test('carries public metadata into JSON without fetching blog URLs or copying extra fields', async () => {
  const blogUrl = 'https://example.org/posts/one'
  const publishedDate = '2024-02-29'
  const papers = [{}, { blogUrl }, { publishedDate }, { blogUrl, publishedDate }].map(
    (metadata, index) => ({ id: String(index), title: 'Paper', arxivId: '1706.03762', ...metadata })
  )
  const requests: string[] = []
  globalThis.fetch = async (input) => {
    requests.push(String(input))
    return jsonResponse({ citationCount: 7, results: [{ cited_by_count: 11 }] })
  }
  const report = await collectCitationReport(
    papers.map((paper) => ({ ...paper, notes: 'extra' })),
    { delayBetweenPapersMs: 0 }
  )
  const document = createReportDocument(report)
  assert.deepEqual(
    document.rows.map((row) => row.paper),
    papers
  )
  assert.deepEqual(JSON.parse(serializeReportDocument(document)), document)
  assert.equal(requests.length, papers.length * 2)
  assert.doesNotMatch(requests.join(' '), /example\.org|2024-02-29/)
})

test('uses the successful provider count when the other provider fails', async () => {
  globalThis.fetch = async (input) => {
    const url = String(input)
    return url.includes('semanticscholar')
      ? jsonResponse({}, 503, { 'retry-after': '0' })
      : jsonResponse({ results: [{ cited_by_count: 7 }] })
  }

  const report = await collectCitationReport(
    [{ id: 'paper-one', title: 'Paper One', arxivId: '1706.03762' }],
    { delayBetweenPapersMs: 0 }
  )

  assert.equal(report.rows[0]?.citationCountEstimate, 7)
  assert.equal(report.rows[0]?.semanticScholar.ok, false)
  assert.equal(report.rows[0]?.openAlex.ok, true)
})

test('preserves raw provider results on the returned row', async () => {
  globalThis.fetch = async (input) => {
    const url = String(input)
    return url.includes('semanticscholar')
      ? jsonResponse({ citationCount: 7 })
      : jsonResponse({}, 503, { 'retry-after': '0' })
  }

  const report = await collectCitationReport(
    [{ id: 'paper-one', title: 'Paper One', arxivId: '1706.03762' }],
    { delayBetweenPapersMs: 0 }
  )
  const row = report.rows[0]

  assert.ok(row)
  assert.equal(row.semanticScholar.source, 'semanticScholar')
  assert.equal(row.semanticScholar.ok && row.semanticScholar.citationCount, 7)
  assert.match(row.semanticScholar.fetchedAt, /^\d{4}-\d{2}-\d{2}T/)
  assert.equal(row.openAlex.source, 'openAlex')
  assert.equal(row.openAlex.ok, false)
  if (!row.openAlex.ok) {
    assert.match(row.openAlex.error, /503/)
    assert.match(row.openAlex.fetchedAt, /^\d{4}-\d{2}-\d{2}T/)
  }
})

test('uses null when both providers fail', async () => {
  globalThis.fetch = async () => jsonResponse({}, 503, { 'retry-after': '0' })

  const report = await collectCitationReport(
    [{ id: 'paper-one', title: 'Paper One', arxivId: '1706.03762' }],
    { delayBetweenPapersMs: 0 }
  )

  assert.equal(report.rows[0]?.citationCountEstimate, null)
  assert.equal(report.rows[0]?.semanticScholar.ok, false)
  assert.equal(report.rows[0]?.openAlex.ok, false)
})

test('starts both provider requests before either gated request is released', async () => {
  let firstRequestTimedOut = false
  let releasedBySecondRequest = false
  let releaseFirstRequest!: (response: Response) => void
  let timeoutHandle: ReturnType<typeof setTimeout> | undefined
  const firstRequest = new Promise<Response>((resolve, reject) => {
    releaseFirstRequest = resolve
    timeoutHandle = setTimeout(() => {
      firstRequestTimedOut = true
      reject(new Error('second provider request did not start'))
    }, 100)
  })

  globalThis.fetch = async (input) => {
    const url = String(input)
    if (url.includes('semanticscholar')) return firstRequest

    if (!firstRequestTimedOut) releasedBySecondRequest = true
    clearTimeout(timeoutHandle)
    timeoutHandle = undefined
    releaseFirstRequest(jsonResponse({ citationCount: 7 }))
    return jsonResponse({ results: [{ cited_by_count: 11 }] })
  }

  const report = await collectCitationReport(
    [{ id: 'paper-one', title: 'Paper One', arxivId: '1706.03762' }],
    { delayBetweenPapersMs: 0 }
  )

  assert.equal(releasedBySecondRequest, true)
  assert.equal(report.rows[0]?.citationCountEstimate, 11)
})

test('attaches mentions only to matching papers without changing citation estimates', async () => {
  const requests: string[] = []
  globalThis.fetch = async (input) => {
    const url = String(input)
    requests.push(url)
    if (url.includes('semanticscholar')) return jsonResponse({ citationCount: 7 })
    if (url.includes('openalex')) return jsonResponse({ results: [{ cited_by_count: 11 }] })
    return new Response('<title>Coverage</title><p>Web coverage mentions Paper One.</p>', {
      headers: { 'content-type': 'text/html' }
    })
  }

  const report = await collectCitationReport(
    [
      { id: 'paper-one', title: 'Paper One', arxivId: '1706.03762' },
      { id: 'paper-two', title: 'Paper Two', arxivId: '1810.04805' }
    ],
    {
      delayBetweenPapersMs: 0,
      mentions: [
        {
          paperId: 'paper-one',
          url: 'https://coverage.example/paper-one',
          publisher: 'Coverage Example',
          type: 'blog',
          matchTerms: ['Paper One']
        }
      ]
    }
  )

  assert.equal(report.rows[0]?.citationCountEstimate, 11)
  assert.equal(report.rows[0]?.mentions?.count, 1)
  assert.equal(report.rows[0]?.mentions?.verifiedCount, 1)
  assert.equal(report.rows[0]?.mentions?.items[0]?.status, 'Verified')
  assert.equal(report.rows[1]?.citationCountEstimate, 11)
  assert.equal(report.rows[1]?.mentions, undefined)
  assert.deepEqual(
    requests.filter((url) => url.includes('coverage.example')),
    ['https://coverage.example/paper-one']
  )
})

test('omits mention summaries when no curated mentions are provided', async () => {
  globalThis.fetch = async (input) =>
    String(input).includes('semanticscholar')
      ? jsonResponse({ citationCount: 7 })
      : jsonResponse({ results: [{ cited_by_count: 11 }] })

  const report = await collectCitationReport(
    [{ id: 'paper-one', title: 'Paper One', arxivId: '1706.03762' }],
    { delayBetweenPapersMs: 0 }
  )

  assert.equal(report.rows[0]?.mentions, undefined)
  assert.equal(createReportDocument(report).rows[0]?.mentions, undefined)
})

test('copies only safe public mention fields and sanitizes mention errors', () => {
  const report = {
    generatedAt: '2026-12-21T00:00:00.000Z',
    rows: [
      {
        paper: { id: 'paper-one', title: 'Paper One', arxivId: '1706.03762' },
        semanticScholar: {
          source: 'semanticScholar' as const,
          fetchedAt: 'now',
          ok: true as const,
          citationCount: 7
        },
        openAlex: {
          source: 'openAlex' as const,
          fetchedAt: 'now',
          ok: true as const,
          citationCount: 11
        },
        citationCountEstimate: 11,
        mentions: {
          count: 1,
          verifiedCount: 0,
          items: [
            {
              url: 'https://coverage.example/paper-one',
              publisher: 'Coverage Example',
              type: 'blog' as const,
              title: 'Configured title',
              publishedDate: '2024-02-29',
              ok: false,
              verified: false,
              status: 'Unreachable' as const,
              matchedTerms: ['Paper One'],
              fetchedAt: '2026-12-21T00:00:00.000Z',
              httpStatus: 599,
              extractedTitle: 'Fetched title',
              displayTitle: 'Do not copy',
              error: 'leaked token secret'
            }
          ]
        }
      }
    ]
  }

  const document = createReportDocument(report)
  const item = document.rows[0]?.mentions?.items[0]

  assert.deepEqual(item, {
    url: 'https://coverage.example/paper-one',
    publisher: 'Coverage Example',
    type: 'blog',
    title: 'Configured title',
    publishedDate: '2024-02-29',
    ok: false,
    verified: false,
    status: 'Unreachable',
    matchedTerms: ['Paper One'],
    fetchedAt: '2026-12-21T00:00:00.000Z',
    httpStatus: 599,
    extractedTitle: 'Fetched title',
    error: 'Request failed (network or timeout)'
  })
  assert.doesNotMatch(serializeReportDocument(document), /displayTitle|leaked token|Do not copy/)
})

test('waits for the default delay between papers without real-time sleep', async () => {
  test.mock.timers.enable({ apis: ['setTimeout'] })
  try {
    let secondPaperStarted = false
    globalThis.fetch = async (input) => {
      const url = String(input)
      if (url.includes('1706.03763')) secondPaperStarted = true
      return url.includes('semanticscholar')
        ? jsonResponse({ citationCount: 7 })
        : jsonResponse({ results: [{ cited_by_count: 11 }] })
    }

    const collection = collectCitationReport([
      { id: 'paper-one', title: 'Paper One', arxivId: '1706.03762' },
      { id: 'paper-two', title: 'Paper Two', arxivId: '1706.03763' }
    ])

    for (let i = 0; i < 10; i += 1) await Promise.resolve()
    test.mock.timers.tick(1_099)
    await Promise.resolve()
    assert.equal(secondPaperStarted, false)

    test.mock.timers.tick(1)
    await Promise.resolve()
    await Promise.resolve()
    assert.equal(secondPaperStarted, true)
    const report = await collection

    assert.equal(report.rows.length, 2)
  } finally {
    test.mock.timers.reset()
  }
})
