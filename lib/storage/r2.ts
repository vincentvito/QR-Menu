import { DeleteObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3'

/**
 * Cloudflare R2 client. Env var names mirror the sibling projects
 * (menu-design-ai, screenslick) so they can share the same bucket.
 *
 *   CLOUDFLARE_BUCKET_API        — endpoint, e.g. https://{accountId}.r2.cloudflarestorage.com
 *   CLOUDFLARE_ACCESS_KEY_ID     — R2 API token access key
 *   CLOUDFLARE_SECRET_ACCESS_KEY — R2 API token secret
 *   CLOUDFLARE_BUCKET_NAME       — bucket name (shared)
 *   CLOUDFLARE_PUBLIC_URL        — public base URL, e.g. https://files.screenslick.com
 *
 * Qtable objects live under the `qtable/` key prefix so they don't collide
 * with menugenai/ or screenslick's transfer/ objects in a shared bucket.
 */

const KEY_PREFIX = 'qtable'

function requireEnv(key: string): string {
  const v = process.env[key]
  if (!v) throw new Error(`Missing required env var: ${key}`)
  return v
}

let _client: S3Client | null = null

function client(): S3Client {
  if (_client) return _client
  _client = new S3Client({
    region: 'auto',
    endpoint: requireEnv('CLOUDFLARE_BUCKET_API'),
    credentials: {
      accessKeyId: requireEnv('CLOUDFLARE_ACCESS_KEY_ID'),
      secretAccessKey: requireEnv('CLOUDFLARE_SECRET_ACCESS_KEY'),
    },
  })
  return _client
}

export function publicUrl(key: string): string {
  const base = requireEnv('CLOUDFLARE_PUBLIC_URL').replace(/\/+$/, '')
  return `${base}/${key}`
}

// Include a short random id so re-uploads bust browser + CDN caches without
// hitting the bucket with a purge. The org id is the primary key so different
// restaurants never collide.
export function keyForOrgLogo(orgId: string, ext: string, stamp: string): string {
  const safeExt = ext.replace(/^\./, '').toLowerCase() || 'webp'
  return `${KEY_PREFIX}/orgs/${orgId}/logo-${stamp}.${safeExt}`
}

// Used during onboarding, before an organization exists. Scoped to the
// authenticated user so uploads can't collide across users.
export function keyForUserLogo(userId: string, ext: string, stamp: string): string {
  const safeExt = ext.replace(/^\./, '').toLowerCase() || 'webp'
  return `${KEY_PREFIX}/users/${userId}/logo-${stamp}.${safeExt}`
}

// Per-org header image rendered behind the restaurant name on the public
// menu. Keyed by org; stamp busts caches on reupload.
export function keyForOrgHeader(orgId: string, ext: string, stamp: string): string {
  const safeExt = ext.replace(/^\./, '').toLowerCase() || 'webp'
  return `${KEY_PREFIX}/orgs/${orgId}/header-${stamp}.${safeExt}`
}

// Per-dish photo. Keyed by org (not menu) so moving a dish between menus
// doesn't orphan its image. The stamp busts browser/CDN caches on reupload.
export function keyForMenuItemImage(
  orgId: string,
  itemId: string,
  ext: string,
  stamp: string,
): string {
  const safeExt = ext.replace(/^\./, '').toLowerCase() || 'webp'
  return `${KEY_PREFIX}/orgs/${orgId}/items/${itemId}/photo-${stamp}.${safeExt}`
}

export async function uploadBuffer({
  key,
  body,
  contentType,
  cacheControl = 'public, max-age=31536000, immutable',
  contentDisposition,
}: {
  key: string
  body: Buffer
  contentType: string
  cacheControl?: string
  contentDisposition?: string
}): Promise<{ key: string; url: string }> {
  await client().send(
    new PutObjectCommand({
      Bucket: requireEnv('CLOUDFLARE_BUCKET_NAME'),
      Key: key,
      Body: body,
      ContentType: contentType,
      CacheControl: cacheControl,
      ContentDisposition: contentDisposition,
    }),
  )
  return { key, url: publicUrl(key) }
}

// Turns a public URL back into its bucket key. Returns null unless the URL
// is served from our CLOUDFLARE_PUBLIC_URL base *and* lives under the
// `qtable/` prefix — the bucket is shared with sibling projects, so anything
// else is not ours to touch. Parsing (rather than string-prefix matching)
// normalizes `..` segments and rejects look-alike hosts.
export function storageKeyFromUrl(url: string): string | null {
  let base: URL
  let parsed: URL
  try {
    base = new URL(`${requireEnv('CLOUDFLARE_PUBLIC_URL').replace(/\/+$/, '')}/`)
    parsed = new URL(url)
  } catch {
    return null
  }
  if (parsed.origin !== base.origin || parsed.search || parsed.hash) return null
  if (parsed.username || parsed.password) return null
  if (!parsed.pathname.startsWith(base.pathname)) return null
  const key = parsed.pathname.slice(base.pathname.length)
  // Keys we mint never contain escapes, so an encoded separator or dot
  // segment is not one of ours.
  if (/[%\\]|(?:^|\/)\.{1,2}(?:\/|$)/.test(key)) return null
  return key.startsWith(`${KEY_PREFIX}/`) ? key : null
}

// True when the URL points at an object stored under the given org's key
// space. Used to validate client-supplied image URLs before we persist,
// fetch, or delete them.
export function isOrgStorageUrl(url: string, orgId: string): boolean {
  const key = storageKeyFromUrl(url)
  return key !== null && key.startsWith(`${KEY_PREFIX}/orgs/${orgId}/`)
}

// Best-effort delete: turns a public URL back into its bucket key and removes
// the object. Safe to call with URLs we don't own — it no-ops. Pass `orgId`
// whenever the URL came from a request so a caller can only ever delete
// objects inside their own organization's key space.
// Never throws — callers should `.catch` anyway if they want to log failures.
export async function deleteByUrl(url: string, scope?: { orgId: string }): Promise<void> {
  try {
    const key = storageKeyFromUrl(url)
    if (!key) return
    if (scope && !key.startsWith(`${KEY_PREFIX}/orgs/${scope.orgId}/`)) return
    await client().send(
      new DeleteObjectCommand({
        Bucket: requireEnv('CLOUDFLARE_BUCKET_NAME'),
        Key: key,
      }),
    )
  } catch (err) {
    // Swallow — orphaned files aren't worth failing a user action for.
    console.warn('[r2.deleteByUrl] failed:', err)
  }
}

export function extFromMimeType(mime: string): string {
  switch (mime) {
    case 'image/jpeg':
      return 'jpg'
    case 'image/png':
      return 'png'
    case 'image/webp':
      return 'webp'
    case 'image/svg+xml':
      return 'svg'
    case 'image/gif':
      return 'gif'
    default:
      return 'bin'
  }
}
