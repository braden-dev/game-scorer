import { register } from 'node:module'

/**
 * Lets plain `node --test` import game definitions (`.jsx`) directly. JSX is
 * only compiled, never executed, so pure scoring logic can be tested without
 * React.
 */
const esbuildUrl = import.meta.resolve('esbuild')
const jsxLoader = `
  import { readFile } from 'node:fs/promises'
  import { transform } from '${esbuildUrl}'

  export async function load(url, context, nextLoad) {
    if (!url.endsWith('.jsx')) return nextLoad(url, context)
    const source = await readFile(new URL(url), 'utf8')
    const transformed = await transform(source, { loader: 'jsx', format: 'esm', sourcefile: url })
    return { format: 'module', source: transformed.code, shortCircuit: true }
  }
`

register(`data:text/javascript,${encodeURIComponent(jsxLoader)}`, import.meta.url)
