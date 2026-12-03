// Regenerate the desktop icon assets from the shared brand SVG.
//
//   bun scripts/build-icons.mjs
//
// The same source SVG ships with the web client and the npm package, so the
// rasterized desktop icons cannot drift away from the brand. Small sizes bend
// the stroke slightly thicker so the ring survives a 16 px taskbar slot.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { encodeIco, parseBrandSvg, pngSize, readIcoDirectory, renderIcon, strokeScaleFor } from '../src/icon-render.ts'

const packageRoot = resolve(import.meta.dirname, '..')
const repositoryRoot = resolve(packageRoot, '../..')
const svgPath = resolve(repositoryRoot, 'icon/ringko.svg')

const svg = readFileSync(svgPath, 'utf8')
const spec = parseBrandSvg(svg)
if (spec === null) {
  console.error('Cannot parse the circle geometry from ' + svgPath + '.')
  process.exit(1)
}

const output = resolve(packageRoot, 'resources/icons')
mkdirSync(output, { recursive: true })

for (const target of [{ name: 'icon.png', size: 512 }, { name: 'tray.png', size: 32 }]) {
  const png = renderIcon(spec, target.size, strokeScaleFor(target.size))
  const dimensions = pngSize(png)
  if (dimensions === null || dimensions.width !== target.size) {
    console.error('Rendered ' + target.name + ' has unexpected dimensions.')
    process.exit(1)
  }
  writeFileSync(resolve(output, target.name), png)
  console.log(target.name + ': ' + dimensions.width + 'x' + dimensions.height + ' (' + png.length + ' bytes)')
}

// Windows reads the ICO at every DPI; each frame is rendered at its own size.
const icoSizes = [16, 24, 32, 48, 64, 128, 256]
const ico = encodeIco(icoSizes.map(size => ({
  size,
  png: renderIcon(spec, size, strokeScaleFor(size)),
})))
const entries = readIcoDirectory(ico)
if (entries === null || entries.length !== icoSizes.length || entries.some((entry, index) => entry.width !== icoSizes[index])) {
  console.error('Generated ringko.ico failed its directory check.')
  process.exit(1)
}
writeFileSync(resolve(output, 'ringko.ico'), ico)
console.log('ringko.ico: ' + entries.length + ' frames (' + ico.length + ' bytes)')
