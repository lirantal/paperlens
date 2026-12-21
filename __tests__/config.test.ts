import assert from 'node:assert/strict'
import { mkdtemp, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { loadPaperlensConfig } from '../src/config.js'

const paper = { id: 'paper-one', title: 'Paper One', arxivId: '1706.03762' }
const mention = {
  paperId: 'paper-one',
  url: 'https://coverage.example/post',
  publisher: 'Coverage Example',
  type: 'blog'
}

async function configFile(value: unknown): Promise<string> {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'paperlens-config-'))
  const configPath = path.join(directory, 'paperlens.json')
  await writeFile(configPath, JSON.stringify(value))
  return configPath
}

test('loads a valid paperlens config', async () => {
  const configPath = await configFile({
    papers: [{ id: 'paper-one', title: 'Paper One', arxivId: '1706.03762' }]
  })

  assert.deepEqual(await loadPaperlensConfig(configPath), {
    papers: [{ id: 'paper-one', title: 'Paper One', arxivId: '1706.03762' }]
  })
})

test('uses paperlens.json in the current working directory by default', async () => {
  const configPath = await configFile({
    papers: [{ id: 'paper-one', title: 'Paper One', arxivId: '1706.03762' }]
  })
  const originalCwd = process.cwd()

  process.chdir(path.dirname(configPath))
  try {
    assert.deepEqual(await loadPaperlensConfig(), {
      papers: [{ id: 'paper-one', title: 'Paper One', arxivId: '1706.03762' }]
    })
  } finally {
    process.chdir(originalCwd)
  }
})

test('reports a missing config file with its path', async () => {
  const configPath = path.join(os.tmpdir(), 'paperlens-config-missing.json')

  await assert.rejects(loadPaperlensConfig(configPath), (error: Error) => {
    assert.match(error.message, /^Could not read/)
    assert.match(error.message, new RegExp(configPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
    return true
  })
})

test('reports malformed JSON with its path', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'paperlens-config-'))
  const configPath = path.join(directory, 'paperlens.json')
  await writeFile(configPath, '{ malformed')

  await assert.rejects(loadPaperlensConfig(configPath), (error: Error) => {
    assert.match(error.message, /^Config at/)
    assert.match(error.message, /valid JSON/i)
    assert.match(error.message, new RegExp(configPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
    return true
  })
})

test('rejects an empty papers array', async () => {
  const configPath = await configFile({ papers: [] })

  await assert.rejects(
    loadPaperlensConfig(configPath),
    /Config validation failed.*papers.*non-empty/i
  )
})

test('rejects invalid arXiv IDs', async () => {
  const configPath = await configFile({
    papers: [{ id: 'paper-one', title: 'Paper One', arxivId: '1706.037' }]
  })

  await assert.rejects(loadPaperlensConfig(configPath), /Config validation failed.*arxivId/i)
})

test('rejects duplicate paper IDs', async () => {
  const configPath = await configFile({
    papers: [
      { id: 'paper-one', title: 'Paper One', arxivId: '1706.03762' },
      { id: 'paper-one', title: 'Another Paper', arxivId: '2401.12345' }
    ]
  })

  await assert.rejects(
    loadPaperlensConfig(configPath),
    /Config validation failed.*(?:unique|duplicate).*id/i
  )
})

test('preserves independently optional paper metadata without normalizing it', async () => {
  const blogUrl = 'HTTPS://Example.org:443/Posts/Café?q=a%20b#part'
  const publishedDate = '2000-02-29'
  const papers = [
    { blogUrl },
    { publishedDate },
    { blogUrl: 'http://example.org', publishedDate }
  ].map((metadata, index) => ({
    id: String(index),
    title: 'Paper',
    arxivId: '1706.03762',
    ...metadata
  }))
  const configPath = await configFile({ papers })
  assert.deepEqual(await loadPaperlensConfig(configPath), { papers })
})

test('rejects invalid optional metadata and names the offending field', async () => {
  const configPath = await configFile({})
  const paper = { id: 'one', title: 'One', arxivId: '1706.03762' }
  const invalid = [null, '', ' ', false, 42, {}, []]
  for (const blogUrl of [
    ...invalid,
    '/posts/one',
    'ftp://example.org',
    'https:',
    'https:example.org',
    'https:///posts',
    'https://bad host',
    'https://example.org:99999',
    ' https://example.org',
    'https://example.org ',
    'https://example.org/a b',
    'https://reader@example.org',
    'https://reader:demo@example.org',
    'https://example.org/%zz',
    'https://example.org/<post>',
    'https://example.org/a\\b'
  ]) {
    await writeFile(configPath, JSON.stringify({ papers: [{ ...paper, blogUrl }] }))
    await assert.rejects(loadPaperlensConfig(configPath), /papers\[0\]\.blogUrl/)
  }
  for (const publishedDate of [
    ...invalid,
    '2024-2-29',
    '2024-02-29 ',
    '2024-02-29T00:00:00Z',
    '0000-01-01',
    '2024-00-01',
    '2024-13-01',
    '2024-04-31',
    '2024-03-00',
    '2023-02-29',
    '1900-02-29'
  ]) {
    await writeFile(configPath, JSON.stringify({ papers: [{ ...paper, publishedDate }] }))
    await assert.rejects(loadPaperlensConfig(configPath), /papers\[0\]\.publishedDate/)
  }
})

test('rejects unknown paper metadata', async () => {
  for (const key of ['pillar', 'notes']) {
    const configPath = await configFile({
      papers: [{ id: 'paper-one', title: 'Paper One', arxivId: '1706.03762', [key]: 'extra' }]
    })
    await assert.rejects(
      loadPaperlensConfig(configPath),
      /Config validation failed.*unknown.*(pillar|notes)/i
    )
  }
})

test('rejects unknown root fields', async () => {
  const configPath = await configFile({
    papers: [{ id: 'paper-one', title: 'Paper One', arxivId: '1706.03762' }],
    version: 1
  })

  await assert.rejects(
    loadPaperlensConfig(configPath),
    /Config validation failed.*unknown.*version/i
  )
})

test('rejects missing, empty, or incorrectly typed paper fields', async () => {
  const invalidValues = [
    { papers: [{ title: 'Paper One', arxivId: '1706.03762' }] },
    { papers: [{ id: '', title: 'Paper One', arxivId: '1706.03762' }] },
    { papers: [{ id: 'paper-one', title: '', arxivId: '1706.03762' }] },
    { papers: [{ id: 'paper-one', title: 'Paper One', arxivId: 170603762 }] }
  ]

  for (const value of invalidValues) {
    const configPath = await configFile(value)
    await assert.rejects(loadPaperlensConfig(configPath), /Config validation failed.*paper/i)
  }
})

test('rejects missing or incorrectly typed papers', async () => {
  for (const value of [{}, { papers: [] as unknown[] }, { papers: 'papers' }]) {
    const configPath = await configFile(value)
    if (Array.isArray(value.papers) && value.papers.length === 0) continue
    await assert.rejects(loadPaperlensConfig(configPath), /Config validation failed.*papers/i)
  }
})

test('treats a missing mentions list as no curated mentions', async () => {
  const configPath = await configFile({ papers: [paper] })

  assert.deepEqual(await loadPaperlensConfig(configPath), { papers: [paper] })
})

test('loads valid curated mentions without normalizing optional fields', async () => {
  const mentions = [
    {
      ...mention,
      type: 'news',
      title: 'Coverage title',
      publishedDate: '2024-02-29',
      matchTerms: ['Paper One', '1706.03762']
    }
  ]
  const configPath = await configFile({ papers: [paper], mentions })

  assert.deepEqual(await loadPaperlensConfig(configPath), { papers: [paper], mentions })
})

test('rejects malformed mention lists and non-object mention entries', async () => {
  for (const mentions of [null, {}, 'mentions']) {
    const configPath = await configFile({ papers: [paper], mentions })
    await assert.rejects(
      loadPaperlensConfig(configPath),
      /Config validation failed.*mentions must be an array/i
    )
  }

  const configPath = await configFile({ papers: [paper], mentions: ['not an object'] })
  await assert.rejects(loadPaperlensConfig(configPath), /mentions\[0\] must be an object/)
})

test('rejects unknown mention fields', async () => {
  const configPath = await configFile({
    papers: [paper],
    mentions: [{ ...mention, notes: 'extra' }]
  })

  await assert.rejects(
    loadPaperlensConfig(configPath),
    /Config validation failed.*mentions\[0\].*unknown field notes/
  )
})

test('rejects missing, empty, or incorrectly typed required mention fields', async () => {
  const invalidMentions = [
    { url: mention.url, publisher: mention.publisher, type: mention.type },
    { ...mention, paperId: '' },
    { ...mention, url: ' ' },
    { ...mention, publisher: 42 },
    { ...mention, type: null }
  ]

  for (const invalidMention of invalidMentions) {
    const configPath = await configFile({ papers: [paper], mentions: [invalidMention] })
    await assert.rejects(loadPaperlensConfig(configPath), /Config validation failed.*mentions\[0\]/)
  }
})

test('rejects invalid mention types', async () => {
  const configPath = await configFile({
    papers: [paper],
    mentions: [{ ...mention, type: 'podcast' }]
  })

  await assert.rejects(
    loadPaperlensConfig(configPath),
    /mentions\[0\]\.type must be one of blog, news, aggregator, vendor, other/
  )
})

test('rejects mention URLs using the same HTTP URL rules as paper blog URLs', async () => {
  for (const url of [
    '/posts/one',
    'ftp://example.org',
    'https:',
    'https:example.org',
    'https:///posts',
    'https://bad host',
    'https://example.org:99999',
    ' https://example.org',
    'https://example.org ',
    'https://example.org/a b',
    'https://reader@example.org',
    'https://reader:demo@example.org',
    'https://example.org/%zz',
    'https://example.org/<post>',
    'https://example.org/a\\b'
  ]) {
    const configPath = await configFile({ papers: [paper], mentions: [{ ...mention, url }] })
    await assert.rejects(loadPaperlensConfig(configPath), /mentions\[0\]\.url/)
  }
})

test('rejects invalid mention published dates', async () => {
  for (const publishedDate of [
    '2024-2-29',
    '2024-02-29 ',
    '2024-02-29T00:00:00Z',
    '0000-01-01',
    '2024-00-01',
    '2024-13-01',
    '2024-04-31',
    '2024-03-00',
    '2023-02-29',
    '1900-02-29'
  ]) {
    const configPath = await configFile({
      papers: [paper],
      mentions: [{ ...mention, publishedDate }]
    })
    await assert.rejects(loadPaperlensConfig(configPath), /mentions\[0\]\.publishedDate/)
  }
})

test('rejects invalid optional mention title and matchTerms', async () => {
  for (const title of ['', ' ', 42, null, []]) {
    const configPath = await configFile({ papers: [paper], mentions: [{ ...mention, title }] })
    await assert.rejects(loadPaperlensConfig(configPath), /mentions\[0\]\.title/)
  }

  for (const matchTerms of [[], 'Paper One', null, ['Paper One', ''], ['Paper One', 42]]) {
    const configPath = await configFile({ papers: [paper], mentions: [{ ...mention, matchTerms }] })
    await assert.rejects(loadPaperlensConfig(configPath), /mentions\[0\]\.matchTerms/)
  }
})

test('rejects mention paper IDs that do not match configured papers', async () => {
  const configPath = await configFile({
    papers: [paper],
    mentions: [{ ...mention, paperId: 'unknown-paper' }]
  })

  await assert.rejects(
    loadPaperlensConfig(configPath),
    /mentions\[0\]\.paperId.*unknown id unknown-paper/
  )
})
