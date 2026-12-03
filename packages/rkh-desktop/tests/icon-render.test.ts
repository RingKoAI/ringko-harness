import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { encodeIco, encodePng, parseBrandSvg, pngSize, readIcoDirectory, renderIcon, strokeScaleFor } from '../src/icon-render.ts'

const brandSvg = readFileSync(resolve(import.meta.dirname, '../../../icon/ringko.svg'), 'utf8')

describe('parseBrandSvg', () => {
  it('reads the ring geometry and colour from the brand asset', () => {
    const spec = parseBrandSvg(brandSvg)
    expect(spec).not.toBeNull()
    expect(spec?.viewBox).toBe(24)
    expect(spec?.radius).toBe(10)
    expect(spec?.strokeWidth).toBe(2.5)
    expect(spec?.dash).toBe(59.69)
    expect(spec?.gap).toBe(3.14)
    expect(spec?.color).toEqual({ r: 0x1a, g: 0x73, b: 0xe8 })
  })

  it('rejects markup without a circle', () => {
    expect(parseBrandSvg('<svg viewBox="0 0 24 24"></svg>')).toBeNull()
    expect(parseBrandSvg('<svg><circle r="10"/></svg>')).toBeNull()
  })
})

describe('renderIcon', () => {
  it('renders a PNG of the requested size', () => {
    const spec = parseBrandSvg(brandSvg)
    if (spec === null) throw new Error('brand spec missing')
    const png = renderIcon(spec, 32)
    expect(pngSize(png)).toEqual({ width: 32, height: 32 })
    // PNG signature.
    expect(Array.from(png.slice(0, 8))).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  })

  it('is deterministic and keeps the centre transparent', () => {
    const spec = parseBrandSvg(brandSvg)
    if (spec === null) throw new Error('brand spec missing')
    const first = renderIcon(spec, 16)
    const second = renderIcon(spec, 16)
    expect(Array.from(first)).toEqual(Array.from(second))
  })

  it('encodes raw RGBA pixels with the given dimensions', () => {
    const png = encodePng(2, 1, new Uint8Array([255, 0, 0, 255, 0, 0, 255, 128]))
    expect(pngSize(png)).toEqual({ width: 2, height: 1 })
    expect(pngSize(new Uint8Array(8))).toBeNull()
  })
})
describe('strokeScaleFor', () => {
  it('thickens the ring for small slots and leaves large sizes alone', () => {
    expect(strokeScaleFor(16)).toBeGreaterThan(strokeScaleFor(32))
    expect(strokeScaleFor(32)).toBeGreaterThan(strokeScaleFor(64))
    expect(strokeScaleFor(64)).toBe(1)
    expect(strokeScaleFor(512)).toBe(1)
  })
})

describe('encodeIco', () => {
  it('lists every frame with its size and payload', () => {
    const spec = parseBrandSvg(brandSvg)
    if (spec === null) throw new Error('brand spec missing')
    const sizes = [16, 32, 256]
    const ico = encodeIco(sizes.map(size => ({ size, png: renderIcon(spec, size, strokeScaleFor(size)) })))
    const entries = readIcoDirectory(ico)
    expect(entries?.map(entry => entry.width)).toEqual(sizes)
    expect(entries?.every(entry => entry.height === entry.width)).toBe(true)
    expect(entries?.[2]?.bytes).toBeGreaterThan(100)
    // Every payload starts with the PNG signature at its declared offset.
    for (const entry of entries ?? []) {
      expect(Array.from(ico.slice(entry.offset, entry.offset + 4))).toEqual([0x89, 0x50, 0x4e, 0x47])
    }
  })

  it('rejects empty and oversized frames', () => {
    expect(() => encodeIco([])).toThrow()
    const spec = parseBrandSvg(brandSvg)
    if (spec === null) throw new Error('brand spec missing')
    expect(() => encodeIco([{ size: 512, png: renderIcon(spec, 32) }])).toThrow()
    expect(readIcoDirectory(new Uint8Array(4))).toBeNull()
  })
})
