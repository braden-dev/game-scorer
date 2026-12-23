import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { build } from 'esbuild'

test('Pages exposes only public build settings and retains the required scorebook variables', async () => {
  const workflow = await readFile(new URL('../.github/workflows/deploy.yml', import.meta.url), 'utf8')
  const buildStep = workflow.match(/- name: Build[\s\S]*?(?=\n\s*- uses:|$)/)?.[0] ?? ''

  assert.match(buildStep, /test\s+-n\s+"\$\{VITE_SUPABASE_URL:-\}"/)
  assert.match(buildStep, /test\s+-n\s+"\$\{VITE_SUPABASE_PUBLISHABLE_KEY:-\}"/)
  assert.match(buildStep, /env:\s*\n\s+VITE_SUPABASE_URL:\s+\$\{\{\s*vars\.VITE_SUPABASE_URL\s*\}\}/)
  assert.match(buildStep, /VITE_SUPABASE_PUBLISHABLE_KEY:\s+\$\{\{\s*vars\.VITE_SUPABASE_PUBLISHABLE_KEY\s*\}\}/)
  assert.doesNotMatch(buildStep, /SERVICE_ROLE|DB_PASSWORD|SUPABASE_SERVICE_ROLE|DATABASE_PASSWORD/i)
  assert.doesNotMatch(buildStep, /echo\s+.*VITE_SUPABASE_(?:URL|PUBLISHABLE_KEY)=/i)
})

test('the browser and Worker bundle the same reducer and all rules without JSX or database clients in the Worker', async () => {
  const bundle = async (entryPoint, platform) => build({
    entryPoints: [entryPoint], bundle: true, write: false, metafile: true, platform, format: 'esm',
    external: platform === 'neutral' ? ['cloudflare:workers'] : [],
  })
  const [browser, worker] = await Promise.all([
    bundle('src/lib/lobby/index.js', 'browser'),
    bundle('workers/lobby-worker/src/index.js', 'neutral'),
  ])
  const inputs = Object.keys(worker.metafile.inputs)
  assert.ok(inputs.includes('src/lib/lobby/reducer.js'))
  for (const name of ['farkle', 'dutchBlitz', 'threeThirteen', 'custom', 'yacht']) {
    const path = `src/games/rules/${name}.js`
    assert.ok(inputs.includes(path) && Object.hasOwn(browser.metafile.inputs, path), path)
  }
  assert.doesNotMatch(inputs.join('\n'), /\.jsx|node_modules|supabase|cloudApi|useLobby/)
  assert.ok(Object.hasOwn(browser.metafile.inputs, 'src/lib/lobby/reducer.js'))
})

test('README documents cloud-first configuration, migration checks, and frontend secret boundaries', async () => {
  const readme = await readFile(new URL('../README.md', import.meta.url), 'utf8')

  assert.match(readme, /VITE_SUPABASE_URL/)
  assert.match(readme, /VITE_SUPABASE_PUBLISHABLE_KEY/)
  assert.match(readme, /cache|outbox|sync/i)
  assert.match(readme, /public and editable/i)
  assert.match(readme, /db lint/)
  assert.match(readme, /db push/)
  assert.match(readme, /service-role|database password/i)
})

test('DataPanel explains Supabase Free-plan availability and backup limits', async () => {
  const panel = await readFile(new URL('../src/components/DataPanel.jsx', import.meta.url), 'utf8')

  assert.match(panel, /Free projects may pause/i)
  assert.match(panel, /automatic downloadable database backups/i)
  assert.match(panel, /Export every so often|JSON backup/i)
})

test('PersonPage displays best finish as an explicit fun stat', async () => {
  const page = await readFile(new URL('../src/components/PersonPage.jsx', import.meta.url), 'utf8')

  assert.match(page, /Best finish/)
  assert.match(page, /stats\.bestFinish/)
})
