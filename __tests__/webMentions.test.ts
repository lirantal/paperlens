import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  collectWebMentions,
  extractTitle,
  matchTermsFor,
  verifyWebMention,
  visibleText
} from '../src/providers/webMentions.js'
import type { Paper, WebMentionConfig } from '../src/types.js'

const paper: Paper = {
  id: 'paper-one',
  title: 'Attention Is All You Need',
  arxivId: '1706.03762',
  blogUrl: 'https://example.org/posts/attention'
}

const mention = (overrides: Partial<WebMentionConfig> = {}): WebMentionConfig => ({
  paperId: 'paper-one',
  url: 'https://coverage.example/post',
  publisher: 'Coverage Example',
  type: 'blog',
  ...overrides
})

const htmlResponse = (html: string, status = 200): Response =>
  new Response(html, { status, headers: { 'content-type': 'text/html; charset=utf-8' } })

test('reduces HTML to normalized visible text for matching', () => {
  const text = visibleText(`
    <html>
      <head><style>.paper { content: "Attention Is All You Need"; }</style></head>
      <body>
        <script>window.paper = "1706.03762"</script>
        <p>Attention&nbsp;Is <b>All</b><i>You</i> Need</p>
        <div>Foo<b>Bar</b></div>
        <span>Fish &amp; Chips</span>
      </body>
    </html>
  `)

  assert.equal(text, 'attention is allyou need foobar fish & chips')
  assert.match(text, /foobar/)
  assert.doesNotMatch(text, /window|content|style|script/)
})

test('extracts and collapses a decoded title and returns undefined when no title exists', () => {
  assert.equal(
    extractTitle('<title> A&nbsp;paper <em>coverage</em> &amp; news\n item </title>'),
    'A paper coverage & news item'
  )
  assert.equal(extractTitle('<html><body>No title</body></html>'), undefined)
  assert.equal(extractTitle('<title> \n\t </title>'), undefined)
})

test('builds match terms from explicit terms or paper metadata', () => {
  assert.deepEqual(matchTermsFor(mention(), paper), [
    'Attention Is All You Need',
    '1706.03762',
    'example.org/posts/attention'
  ])
  assert.deepEqual(
    matchTermsFor(mention({ matchTerms: [' Transformer ', 'Transformer', ''] }), paper),
    ['Transformer', '1706.03762', 'example.org/posts/attention']
  )
})

test('verifies reachable pages when any configured or fallback term matches', async () => {
  const requests: Array<{
    input: string
    headers: Headers
    redirect: RequestRedirect | undefined
  }> = []
  const result = await verifyWebMention(
    mention({ title: 'Configured title', matchTerms: ['industry writeup'] }),
    paper,
    {
      now: () => new Date('2026-12-21T00:00:00.000Z'),
      fetch: async (input, init) => {
        requests.push({
          input: String(input),
          headers: new Headers(init?.headers),
          redirect: init?.redirect
        })
        return htmlResponse(
          '<title>Fetched title</title><article>This industry writeup covers the model.</article>'
        )
      }
    }
  )

  assert.equal(result.ok, true)
  assert.equal(result.verified, true)
  assert.equal(result.status, 'Verified')
  assert.deepEqual(result.matchedTerms, ['industry writeup'])
  assert.equal(result.httpStatus, 200)
  assert.equal(result.fetchedAt, '2026-12-21T00:00:00.000Z')
  assert.equal(result.extractedTitle, 'Fetched title')
  assert.equal(result.displayTitle, 'Configured title')
  assert.equal(requests.length, 1)
  assert.equal(requests[0]?.input, 'https://coverage.example/post')
  assert.equal(requests[0]?.redirect, 'follow')
  assert.equal(requests[0]?.headers.get('accept'), 'text/html')
  assert.match(
    requests[0]?.headers.get('user-agent') ?? '',
    /Paperlens\/1\.1 .*github\.com\/lirantal\/paperlens/
  )
})

test('checks arXiv ID and blog URL fallback terms during verification', async () => {
  const arxivMatch = await verifyWebMention(mention(), paper, {
    fetch: async () => htmlResponse('<p>This page mentions 1706.03762 only.</p>')
  })
  const blogUrlMatch = await verifyWebMention(mention(), paper, {
    fetch: async () => htmlResponse('<p>Discussion at example.org/posts/attention.</p>')
  })

  assert.equal(arxivMatch.verified, true)
  assert.deepEqual(arxivMatch.matchedTerms, ['1706.03762'])
  assert.equal(blogUrlMatch.verified, true)
  assert.deepEqual(blogUrlMatch.matchedTerms, ['example.org/posts/attention'])
})

test('returns a reachable not-matched result with title fallback when no terms match', async () => {
  const result = await verifyWebMention(mention(), paper, {
    now: () => new Date('2026-12-21T00:00:00.000Z'),
    fetch: async () => htmlResponse('<title>Fetched only title</title><p>Unrelated page</p>')
  })

  assert.equal(result.ok, true)
  assert.equal(result.verified, false)
  assert.equal(result.status, 'Not matched')
  assert.deepEqual(result.matchedTerms, [])
  assert.equal(result.extractedTitle, 'Fetched only title')
  assert.equal(result.displayTitle, 'Fetched only title')
})

for (const status of [403, 500]) {
  test(`maps HTTP ${status} to an isolated unreachable result`, async () => {
    const result = await verifyWebMention(mention(), paper, {
      now: () => new Date('2026-12-21T00:00:00.000Z'),
      fetch: async () => htmlResponse('blocked', status)
    })

    assert.equal(result.ok, false)
    assert.equal(result.verified, false)
    assert.equal(result.status, 'Unreachable')
    assert.equal(result.httpStatus, status)
    assert.equal(result.error, `Page returned HTTP ${status}`)
    assert.deepEqual(result.matchedTerms, [])
  })
}

test('sanitizes network failures without throwing', async () => {
  const result = await verifyWebMention(mention(), paper, {
    fetch: async () => {
      throw new Error('leaked token secret')
    }
  })

  assert.equal(result.ok, false)
  assert.equal(result.verified, false)
  assert.equal(result.status, 'Unreachable')
  assert.equal(result.error, 'Request failed (network or timeout)')
  assert.deepEqual(result.matchedTerms, [])
})

test('aborts timed-out requests and returns a sanitized timeout result', async () => {
  let sawAbort = false
  const result = await verifyWebMention(mention(), paper, {
    timeoutMs: 1,
    fetch: async (_input, init) =>
      new Promise<Response>((_resolve, reject) => {
        assert.ok(init?.signal instanceof AbortSignal)
        init.signal.addEventListener(
          'abort',
          () => {
            sawAbort = true
            reject(new Error('timeout secret'))
          },
          { once: true }
        )
      })
  })

  assert.equal(sawAbort, true)
  assert.equal(result.ok, false)
  assert.equal(result.verified, false)
  assert.equal(result.status, 'Unreachable')
  assert.equal(result.error, 'Request failed (network or timeout)')
})

test('collects web mentions sequentially and counts verified items', async () => {
  const entries = [
    mention({ url: 'https://coverage.example/first', matchTerms: ['first'] }),
    mention({ url: 'https://coverage.example/second', matchTerms: ['second'] })
  ]
  const started: string[] = []
  let firstRelease!: () => void
  let secondStartedBeforeFirstResolved = false

  const collection = collectWebMentions(entries, paper, {
    fetch: async (input) => {
      const url = String(input)
      started.push(url)
      if (url.endsWith('/first')) {
        await new Promise<void>((resolve) => {
          firstRelease = resolve
        })
        return htmlResponse('<p>first match</p>')
      }
      secondStartedBeforeFirstResolved = true
      return htmlResponse('<p>unrelated</p>')
    }
  })

  await Promise.resolve()
  assert.deepEqual(started, ['https://coverage.example/first'])
  assert.equal(secondStartedBeforeFirstResolved, false)
  firstRelease()

  const summary = await collection
  assert.deepEqual(started, ['https://coverage.example/first', 'https://coverage.example/second'])
  assert.equal(summary.count, 2)
  assert.equal(summary.verifiedCount, 1)
  assert.equal(summary.items[0]?.status, 'Verified')
  assert.equal(summary.items[1]?.status, 'Not matched')
})
