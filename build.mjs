import { build } from 'esbuild'
import fs from 'node:fs'
const smoke = process.argv.includes('--smoke')
const dir = smoke ? 'smoke-dist' : 'dist'
const common = {
  bundle: true,
  logLevel: 'info',
  target: 'es2023',
  minify: true,
  legalComments: 'inline',
}
for (const n of ['main', 'preload']) {
  let source = fs.readFileSync('src/' + n + '.ts', 'utf8')
  if (smoke && n === 'main')
    source = source.replace('/*TEST*/', () => fs.readFileSync('smoke.ts', 'utf8'))
  await build({
    ...common,
    stdin: { contents: source, loader: 'ts', resolveDir: process.cwd() + '/src' },
    platform: 'node',
    external: ['electron'],
    define: { TEST_BUILD: String(smoke) },
    outfile: dir + '/' + n + '.cjs',
  })
}
await build({
  ...common,
  entryPoints: ['src/view.tsx'],
  platform: 'browser',
  outfile: dir + '/view.js',
  jsx: 'automatic',
  drop: ['console', 'debugger'],
  define: {
    'process.env.NODE_ENV': '"production"',
    'process.env.APP_VERSION': JSON.stringify(JSON.parse(fs.readFileSync('package.json', 'utf8')).version),
  },
})
fs.copyFileSync('src/index.html', dir + '/index.html')
