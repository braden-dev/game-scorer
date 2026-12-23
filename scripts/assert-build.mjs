import { readFile, stat } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join, resolve, sep } from 'node:path'

function normalizeBase(base = '/') {
  if (!base || base === '/') return '/'
  return `/${String(base).replace(/^\/+|\/+$/g, '')}/`
}

function localAssetPath(distDir, reference, base) {
  if (!reference || reference.startsWith('#') || reference.startsWith('data:')) return null
  const url = new URL(reference, 'https://game-scorer.invalid')
  if (url.origin !== 'https://game-scorer.invalid') return null
  if (!reference.startsWith(base) || !url.pathname.startsWith(base)) {
    throw new Error(`Build asset must start with BUILD_BASE ${base}: ${reference}`)
  }
  return resolve(distDir, decodeURIComponent(url.pathname.slice(base.length)))
}

export async function assertBuildArtifacts(
  distDir = 'dist',
  base = process.env.BUILD_BASE || '/',
  target = process.env.DEPLOY_TARGET,
) {
  const normalizedBase = normalizeBase(base)
  const indexPath = join(distDir, 'index.html')
  const fallbackPath = target === 'cloudflare-pages' ? null : join(distDir, '404.html')
  const index = await readFile(indexPath, 'utf8')
  if (fallbackPath && await readFile(fallbackPath, 'utf8') !== index) {
    throw new Error('404.html must exactly match index.html')
  }

  const references = [...index.matchAll(/\s(?:src|href)\s*=\s*["']([^"']+)["']/gi)]
    .map((match) => localAssetPath(distDir, match[1], normalizedBase))
    .filter(Boolean)
  for (const reference of references) {
    if (!reference.startsWith(resolve(distDir) + sep)) {
      throw new Error(`Build asset escapes dist: ${reference}`)
    }
    if (!(await stat(reference)).isFile()) throw new Error(`Build asset is not a file: ${reference}`)
  }
  if (!references.some((reference) => reference.endsWith('.js'))) throw new Error('No built JavaScript entry found')

  return { indexPath, fallbackPath, references }
}

const scriptPath = fileURLToPath(import.meta.url)
if (process.argv[1] && resolve(process.argv[1]) === scriptPath) {
  try {
    const result = await assertBuildArtifacts()
    console.log(`Verified ${result.references.length} assets and ${result.fallbackPath ?? 'Cloudflare Pages SPA index'}`)
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  }
}
