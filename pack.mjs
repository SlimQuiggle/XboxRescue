// Assemble a portable install from Electron's pinned distribution. Only the
// files below enter app.asar or the ZIPs. Never package a user data directory.
import { execFileSync } from 'node:child_process'
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  statSync,
} from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { createPackageFromFiles, extractFile } from '@electron/asar'
import electron from 'electron'

const root = import.meta.dirname
const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version
const release = join(root, 'release-' + version)
const name = 'Xbox Rescue'
const portable = join(release, name)
const runtime = dirname(electron)
const outputs = process.argv[2]
  ? resolve(process.argv[2])
  : basename(dirname(root)) === 'work' && basename(root) === 'rescue'
    ? resolve(root, '../../outputs')
    : release
const tar = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe')
if (process.platform !== 'win32' || process.arch !== 'x64' || !existsSync(tar)) {
  throw new Error('Package on 64-bit Windows with x64 Node.js and Windows tar.exe.')
}

const docs = ['README.md', 'LICENSE', 'THIRD-PARTY.txt', 'xal-LICENSE.txt']
const files = [
  'package.json',
  'dist/main.cjs',
  'dist/preload.cjs',
  'dist/index.html',
  'dist/view.css',
  'dist/view.js',
]
const source = [
  ...docs,
  'package.json',
  'package-lock.json',
  'tsconfig.json',
  'build.mjs',
  'pack.mjs',
  'tests.mjs',
  ...['test-helper.mjs', 'smoke.mjs', 'smoke.ts'].filter((file) => existsSync(join(root, file))),
  ...readdirSync(join(root, 'src'), { recursive: true })
    .filter((file) => /\.(tsx?|jsx?|mjs|html|css|svg|png|ico|woff2)$/i.test(file))
    .map((file) => 'src/' + file.replaceAll('\\', '/')),
]
for (const file of [...files, ...source]) {
  const info = lstatSync(join(root, file))
  if (!info.isFile() || !info.size) throw new Error('Missing or empty file: ' + file)
}

mkdirSync(outputs, { recursive: true })
mkdirSync(join(portable, 'resources'), { recursive: true })
const runtimeFiles = []
for (const file of readdirSync(runtime, { recursive: true })) {
  const from = join(runtime, file)
  if (!lstatSync(from).isFile() || basename(file) === 'default_app.asar') continue
  const out = file === 'electron.exe' ? name + '.exe' : file
  mkdirSync(dirname(join(portable, out)), { recursive: true })
  copyFileSync(from, join(portable, out))
  runtimeFiles.push(out.replaceAll('\\', '/'))
}
if (!runtimeFiles.includes(name + '.exe')) throw new Error('Electron executable unavailable.')
// Preserve Electron's own LICENSE next to its executable.
for (const doc of docs) {
  const out = doc === 'LICENSE' ? 'Xbox-Rescue-LICENSE.txt' : doc
  copyFileSync(join(root, doc), join(portable, out))
  runtimeFiles.push(out)
}
const archive = join(portable, 'resources', 'app.asar')
await createPackageFromFiles(
  root,
  archive,
  ['dist', ...files].map((file) => join(root, file)),
)
for (const file of files) {
  if (!extractFile(archive, file).equals(readFileSync(join(root, file)))) {
    throw new Error('ASAR round-trip check failed for ' + file)
  }
}
runtimeFiles.push('resources/app.asar')

function zip(cwd, title, members) {
  const base = 'XboxRescue-v' + version + '-' + title
  const dest = join(outputs, base + '.zip')
  const temp = join(outputs, '.' + base + '.new.zip')
  const run = (args) => execFileSync(tar, args, { cwd, windowsHide: true, encoding: 'utf8' })
  run(['-a', '-cf', temp, ...members])
  const entries = new Set(run(['-tf', temp]).trim().replaceAll('\\', '/').split(/\r?\n/))
  if (entries.size !== members.length || members.some((file) => !entries.has(file))) {
    throw new Error('Unexpected files in ' + title + ' archive.')
  }
  renameSync(temp, dest)
  console.log(dest, entries.size + ' files, ' + statSync(dest).size + ' bytes')
}
zip(
  release,
  'win-x64',
  runtimeFiles.map((file) => name + '/' + file),
)
zip(root, 'source', source)


