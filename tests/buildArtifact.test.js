import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assertBuildArtifacts } from '../scripts/assert-build.mjs'

test('assertBuildArtifacts requires a matching SPA fallback and loadable app assets', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'game-scorer-build-'))
  try {
    await mkdir(join(directory, 'assets'))
    const index = '<script type="module" src="/GameScorer/assets/app-123.js"></script><link href="/GameScorer/assets/app-123.css" rel="stylesheet">'
    await writeFile(join(directory, 'index.html'), index)
    await writeFile(join(directory, '404.html'), index)
    await writeFile(join(directory, 'assets/app-123.js'), '')
    await writeFile(join(directory, 'assets/app-123.css'), '')

    await assert.doesNotReject(() => assertBuildArtifacts(directory, '/GameScorer/', 'github-pages'))

    await writeFile(join(directory, '404.html'), '<!doctype html>')
    await assert.rejects(
      () => assertBuildArtifacts(directory, '/GameScorer/', 'github-pages'),
      /404\.html must exactly match index\.html/,
    )
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test('rejects assets served from the root even when those files exist under dist', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'game-scorer-base-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  await mkdir(join(directory, 'assets'))
  await writeFile(join(directory, 'assets/app.js'), '')
  const index = '<script src="/assets/app.js"></script>'
  await writeFile(join(directory, 'index.html'), index)
  await writeFile(join(directory, '404.html'), index)
  await assert.rejects(assertBuildArtifacts(directory, '/game-scorer/'), /BUILD_BASE/)
})

test('Cloudflare Pages requires the correct assets without a generated 404', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'game-scorer-pages-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  await writeFile(join(directory, 'index.html'), '<script src="/app.js?v=1"></script>')
  await assert.rejects(assertBuildArtifacts(directory, '/', 'cloudflare-pages'), /app.js/)
  await writeFile(join(directory, 'app.js'), '')
  const result = await assertBuildArtifacts(directory, '/', 'cloudflare-pages')
  assert.equal(result.fallbackPath, null)
  await assert.rejects(assertBuildArtifacts(directory, '/game-scorer/', 'cloudflare-pages'), /BUILD_BASE/)
})
