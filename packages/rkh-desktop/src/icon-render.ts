/**
 * Rasterize the RingKo brand ring into PNG bytes.
 *
 * The application icon is a single dashed circle, so it is rendered from the
 * same SVG values the web client uses instead of committing an opaque binary
 * that could drift from the brand. Everything here is dependency free: the PNG
 * container and the anti-aliasing are implemented directly.
 */

import { deflateSync } from 'node:zlib'

/** Geometry and colour extracted from the brand SVG. */
export interface BrandSpec {
  /** SVG viewBox edge length. */
  viewBox: number
  /** Circle radius in viewBox units. */
  radius: number
  /** Stroke width in viewBox units. */
  strokeWidth: number
  /** Dash length in viewBox units. */
  dash: number
  /** Gap length in viewBox units. */
  gap: number
  /** Stroke colour, 0-255 per channel. */
  color: { r: number; g: number; b: number }
}

const CIRCLE = /<circle[^>]*>/i
const NUMBER = (name: string): RegExp => new RegExp(name + '\\s*=\\s*"([0-9.]+)"')
const HEX_COLOR = /stroke\s*=\s*"#([0-9a-fA-F]{6})"/

/**
 * Read the circle geometry from the brand SVG.
 * @param svg SVG source text.
 * @returns the parsed spec, or null when the circle is missing or malformed.
 */
export function parseBrandSvg(svg: string): BrandSpec | null {
  const circle = CIRCLE.exec(svg)?.[0]
  if (circle === undefined) return null
  const viewBox = /viewBox\s*=\s*"0 0 ([0-9.]+) ([0-9.]+)"/.exec(svg)
  const radius = NUMBER('r').exec(circle)
  const strokeWidth = NUMBER('stroke-width').exec(circle)
  const dashArray = /stroke-dasharray\s*=\s*"([0-9.]+)\s+([0-9.]+)"/.exec(circle)
  const color = HEX_COLOR.exec(svg)
  if (viewBox === null || radius === null || strokeWidth === null || dashArray === null || color === null) return null
  return {
    viewBox: Number(viewBox[1]),
    radius: Number(radius[1]),
    strokeWidth: Number(strokeWidth[1]),
    dash: Number(dashArray[1]),
    gap: Number(dashArray[2]),
    color: {
      r: Number.parseInt(color[1].slice(0, 2), 16),
      g: Number.parseInt(color[1].slice(2, 4), 16),
      b: Number.parseInt(color[1].slice(4, 6), 16),
    },
  }
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let value = n
    for (let bit = 0; bit < 8; bit += 1) {
      value = (value & 1) === 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
    }
    table[n] = value >>> 0
  }
  return table
})()

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const typeBytes = new TextEncoder().encode(type)
  const payload = new Uint8Array(typeBytes.length + data.length)
  payload.set(typeBytes, 0)
  payload.set(data, typeBytes.length)
  const out = new Uint8Array(12 + data.length)
  const view = new DataView(out.buffer)
  view.setUint32(0, data.length)
  out.set(payload, 4)
  view.setUint32(8 + data.length, crc32(payload))
  return out
}

const SIGNATURE = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

/**
 * Encode RGBA pixels as a PNG image.
 * @param width image width in pixels.
 * @param height image height in pixels.
 * @param rgba row-major RGBA bytes.
 * @returns PNG file bytes.
 */
export function encodePng(width: number, height: number, rgba: Uint8Array): Uint8Array {
  const stride = width * 4
  const raw = new Uint8Array((stride + 1) * height)
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0
    raw.set(rgba.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1)
  }
  const ihdr = new Uint8Array(13)
  const view = new DataView(ihdr.buffer)
  view.setUint32(0, width)
  view.setUint32(4, height)
  ihdr[8] = 8
  ihdr[9] = 6
  const deflated = new Uint8Array(deflateSync(raw))
  const parts = [SIGNATURE, chunk('IHDR', ihdr), chunk('IDAT', deflated), chunk('IEND', new Uint8Array(0))]
  const total = parts.reduce((sum, part) => sum + part.length, 0)
  const out = new Uint8Array(total)
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}

/**
 * Stroke multiplier that keeps the ring readable at taskbar sizes.
 *
 * The brand stroke (2.5/24) is correct at large sizes but all but disappears in
 * a 16 px taskbar slot, so small frames bend the geometry slightly thicker.
 * @param size output edge length in pixels.
 * @returns multiplier applied to the stroke width.
 */
export function strokeScaleFor(size: number): number {
  if (size <= 16) return 1.7
  if (size <= 24) return 1.5
  if (size <= 32) return 1.35
  if (size <= 48) return 1.2
  return 1
}

/**
 * Render the brand ring at one size.
 *
 * Supersampling keeps the thin stroke and the dash gap smooth at tray sizes.
 * @param spec parsed brand geometry.
 * @param size output edge length in pixels.
 * @param strokeScale optional stroke multiplier for small sizes.
 * @returns PNG bytes.
 */
export function renderIcon(spec: BrandSpec, size: number, strokeScale = 1): Uint8Array {
  const scale = size / spec.viewBox
  const centre = size / 2
  const radius = spec.radius * scale
  const halfStroke = (spec.strokeWidth * scale * strokeScale) / 2
  const gapStart = (spec.dash / spec.radius) % (Math.PI * 2)
  const samples = 4
  const pixels = new Uint8Array(size * size * 4)
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let covered = 0
      for (let sy = 0; sy < samples; sy += 1) {
        for (let sx = 0; sx < samples; sx += 1) {
          const px = x + (sx + 0.5) / samples
          const py = y + (sy + 0.5) / samples
          const dx = px - centre
          const dy = py - centre
          const distance = Math.hypot(dx, dy)
          if (Math.abs(distance - radius) > halfStroke) continue
          const angle = (Math.atan2(dy, dx) + Math.PI * 2) % (Math.PI * 2)
          if (angle > gapStart) continue
          covered += 1
        }
      }
      const index = (y * size + x) * 4
      const alpha = Math.round((covered / (samples * samples)) * 255)
      pixels[index] = spec.color.r
      pixels[index + 1] = spec.color.g
      pixels[index + 2] = spec.color.b
      pixels[index + 3] = alpha
    }
  }
  return encodePng(size, size, pixels)
}

/**
 * Read the pixel dimensions back from a PNG header.
 * @param png PNG bytes.
 * @returns dimensions, or null when the signature or header is wrong.
 */
export function pngSize(png: Uint8Array): { width: number; height: number } | null {
  if (png.length < 24) return null
  for (let i = 0; i < SIGNATURE.length; i += 1) if (png[i] !== SIGNATURE[i]) return null
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength)
  return { width: view.getUint32(16), height: view.getUint32(20) }
}
/** One image stored inside an ICO container. */
export interface IcoFrame {
  size: number
  png: Uint8Array
}

/** Directory entry of an ICO file. */
export interface IcoEntry {
  width: number
  height: number
  bytes: number
  offset: number
}

/**
 * Build a Windows icon from PNG frames.
 *
 * Vista and newer accept PNG-compressed entries, which keeps the 256 px frame
 * small and avoids an uncompressed bitmap encoder.
 * @param frames square PNG images, at most 256 px per side.
 * @returns ICO file bytes.
 */
export function encodeIco(frames: readonly IcoFrame[]): Uint8Array {
  if (frames.length === 0) throw new Error('an ICO needs at least one frame')
  const header = new Uint8Array(6)
  const headerView = new DataView(header.buffer)
  headerView.setUint16(0, 0, true)
  headerView.setUint16(2, 1, true)
  headerView.setUint16(4, frames.length, true)
  const directory = new Uint8Array(frames.length * 16)
  const directoryView = new DataView(directory.buffer)
  let offset = header.length + directory.length
  frames.forEach((frame, index) => {
    if (frame.size < 1 || frame.size > 256) throw new Error('ICO frames must be 1-256 px')
    const entry = index * 16
    directoryView.setUint8(entry, frame.size === 256 ? 0 : frame.size)
    directoryView.setUint8(entry + 1, frame.size === 256 ? 0 : frame.size)
    directoryView.setUint8(entry + 2, 0)
    directoryView.setUint8(entry + 3, 0)
    directoryView.setUint16(entry + 4, 1, true)
    directoryView.setUint16(entry + 6, 32, true)
    directoryView.setUint32(entry + 8, frame.png.length, true)
    directoryView.setUint32(entry + 12, offset, true)
    offset += frame.png.length
  })
  const out = new Uint8Array(offset)
  out.set(header, 0)
  out.set(directory, header.length)
  let cursor = header.length + directory.length
  for (const frame of frames) {
    out.set(frame.png, cursor)
    cursor += frame.png.length
  }
  return out
}

/**
 * Read an ICO directory back for verification.
 * @param ico ICO bytes.
 * @returns the declared entries, or null when the container is malformed.
 */
export function readIcoDirectory(ico: Uint8Array): IcoEntry[] | null {
  if (ico.length < 6) return null
  const view = new DataView(ico.buffer, ico.byteOffset, ico.byteLength)
  if (view.getUint16(0, true) !== 0 || view.getUint16(2, true) !== 1) return null
  const count = view.getUint16(4, true)
  if (ico.length < 6 + count * 16) return null
  const entries: IcoEntry[] = []
  for (let index = 0; index < count; index += 1) {
    const entry = 6 + index * 16
    entries.push({
      width: view.getUint8(entry) === 0 ? 256 : view.getUint8(entry),
      height: view.getUint8(entry + 1) === 0 ? 256 : view.getUint8(entry + 1),
      bytes: view.getUint32(entry + 8, true),
      offset: view.getUint32(entry + 12, true),
    })
  }
  return entries
}
