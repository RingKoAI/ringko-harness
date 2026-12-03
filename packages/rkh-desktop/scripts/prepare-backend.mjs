// Stage the standalone RingKo CLI, with its sidecar assets, beside the app.
//
// The standalone binary is relocatable only together with the `webui` asset
// directory (and, when present, the `native` directory) that the compile step
// writes next to it. electron-builder copies build/backend into the
// application's resources directory, which is exactly where the launcher and
// the server look first.
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, rmSync, statSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

const packageRoot = resolve(import.meta.dirname, '..')
const repositoryRoot = resolve(packageRoot, '../..')
const outputRoot = resolve(packageRoot, 'build/backend')
const binaryName = process.platform === 'win32' ? 'ringko.exe' : 'ringko'

const architecture = process.arch === 'arm64' ? 'arm64' : 'x64'
const artifactNames = process.platform === 'win32'
  ? ['ringko.exe', 'ringko-windows-x64.exe']
  : process.platform === 'darwin'
    ? [`ringko-darwin-${architecture}`, 'ringko']
    : [`ringko-linux-${architecture}`, 'ringko']

const override = process.env.RINGKO_DESKTOP_CLI?.trim()
const discovered = artifactNames
  .map(name => resolve(repositoryRoot, 'dist', name))
  .filter(existsSync)
// Release packing and local compilation use different artifact names; the
// newest build is the one that matches the current sources.
const source = override && override.length > 0
  ? resolve(override)
  : discovered.sort((left, right) => statSync(right).mtimeMs - statSync(left).mtimeMs)[0]

if (!source || !existsSync(source)) {
  console.error(`Cannot stage the RingKo CLI: no binary found for ${process.platform}-${process.arch}.`)
  console.error('Build it first with "pnpm build:npm:local", or set RINGKO_DESKTOP_CLI to an existing binary.')
  process.exit(1)
}
console.log('Using CLI ' + source)

const sourceRoot = dirname(source)
const webui = resolve(sourceRoot, 'webui')
if (!existsSync(resolve(webui, 'index.html'))) {
  console.error(`Cannot stage the RingKo CLI: ${webui} has no index.html.`)
  console.error('Rebuild the web client and the standalone binary ("pnpm build:npm:local").')
  process.exit(1)
}

rmSync(outputRoot, { recursive: true, force: true })
mkdirSync(outputRoot, { recursive: true })
const destination = resolve(outputRoot, binaryName)
copyFileSync(source, destination)
if (process.platform !== 'win32') chmodSync(destination, 0o755)
cpSync(webui, resolve(outputRoot, 'webui'), { recursive: true })
const native = resolve(sourceRoot, 'native')
if (existsSync(native)) cpSync(native, resolve(outputRoot, 'native'), { recursive: true })
console.log(`Staged ${source} with its webui sidecar -> ${outputRoot}`)