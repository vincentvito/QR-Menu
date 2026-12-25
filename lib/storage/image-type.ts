// Detects the real type of an uploaded image from its leading bytes. The
// `type` on an uploaded File is whatever the client claims, so upload routes
// compare it against this before storing anything on the public bucket.
export type SniffedImageType = 'image/jpeg' | 'image/png' | 'image/webp' | 'image/svg+xml'

export function sniffImageType(buffer: Buffer): SniffedImageType | null {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg'
  }
  if (
    buffer.length >= 8 &&
    buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  ) {
    return 'image/png'
  }
  if (
    buffer.length >= 12 &&
    buffer.toString('latin1', 0, 4) === 'RIFF' &&
    buffer.toString('latin1', 8, 12) === 'WEBP'
  ) {
    return 'image/webp'
  }
  // SVG is text: allow an optional BOM, XML declaration, comments and a
  // doctype (with or without an internal subset, as Illustrator writes) before
  // the root element, but the root has to be <svg>.
  const head = buffer
    .toString('utf8', 0, Math.min(buffer.length, 4096))
    .replace(/^\uFEFF/, '')
    .replace(/<\?xml[\s\S]*?\?>|<!--[\s\S]*?-->|<!DOCTYPE[^[>]*(?:\[[\s\S]*?\])?\s*>/gi, '')
    .trimStart()
  if (/^<svg[\s>]/i.test(head)) return 'image/svg+xml'
  return null
}

// SVG can carry script, and the bucket is served from a public origin. Stored
// as an attachment it still renders inside <img>, but opening the URL directly
// downloads the file instead of executing it.
export function contentDispositionFor(mimeType: string): string | undefined {
  return mimeType === 'image/svg+xml' ? 'attachment' : undefined
}
