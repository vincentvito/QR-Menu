import assert from 'node:assert/strict'
import test from 'node:test'
import { serializeJsonLd } from '../components/seo/JsonLd'
import { contentDispositionFor, sniffImageType } from '../lib/storage/image-type'
import { isOrgStorageUrl, storageKeyFromUrl } from '../lib/storage/r2'

process.env.CLOUDFLARE_PUBLIC_URL = 'https://files.example.test/'

test('storage URLs resolve to keys only inside the qtable prefix of our public host', () => {
  assert.equal(
    storageKeyFromUrl('https://files.example.test/qtable/orgs/org1/items/i1/photo-ab.jpg'),
    'qtable/orgs/org1/items/i1/photo-ab.jpg',
  )
  // Sibling projects share the bucket; their objects are never ours.
  assert.equal(storageKeyFromUrl('https://files.example.test/menugenai/a.png'), null)
  assert.equal(storageKeyFromUrl('https://files.example.test.evil.test/qtable/orgs/org1/a'), null)
  assert.equal(storageKeyFromUrl('https://evil.test/qtable/orgs/org1/a.png'), null)
  assert.equal(storageKeyFromUrl('http://files.example.test/qtable/orgs/org1/a.png'), null)
  assert.equal(storageKeyFromUrl('http://169.254.169.254/latest/meta-data/'), null)
  assert.equal(storageKeyFromUrl('javascript:alert(1)'), null)
  assert.equal(storageKeyFromUrl('not a url'), null)
})

test('org storage check rejects other tenants and path traversal', () => {
  const base = 'https://files.example.test/qtable/orgs'
  assert.equal(isOrgStorageUrl(`${base}/org1/items/i1/photo-ab.jpg`, 'org1'), true)
  assert.equal(isOrgStorageUrl(`${base}/org2/items/i1/photo-ab.jpg`, 'org1'), false)
  assert.equal(isOrgStorageUrl(`${base}/org1/../org2/logo-ab.png`, 'org1'), false)
  assert.equal(isOrgStorageUrl(`${base}/org1/%2e%2e/org2/logo-ab.png`, 'org1'), false)
  assert.equal(isOrgStorageUrl(`${base}/org10/logo-ab.png`, 'org1'), false)
  assert.equal(isOrgStorageUrl(`${base}/org1/..%2Forg2/logo-ab.png`, 'org1'), false)
  assert.equal(
    isOrgStorageUrl('https://u:p@files.example.test/qtable/orgs/org1/logo-ab.png', 'org1'),
    false,
  )
  assert.equal(
    isOrgStorageUrl('https://files.example.test/qtable/users/u1/logo.png', 'org1'),
    false,
  )
})

test('image sniffing trusts bytes rather than the declared type', () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0])
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0])
  const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8 ')])
  assert.equal(sniffImageType(png), 'image/png')
  assert.equal(sniffImageType(jpeg), 'image/jpeg')
  assert.equal(sniffImageType(webp), 'image/webp')
  assert.equal(
    sniffImageType(Buffer.from('<?xml version="1.0"?>\n<!-- logo -->\n<svg xmlns="x"></svg>')),
    'image/svg+xml',
  )
  // Illustrator exports carry a doctype with an internal entity subset.
  assert.equal(
    sniffImageType(
      Buffer.from(
        '<?xml version="1.0"?>\n<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "x.dtd" [\n  <!ENTITY ns_extend "http://ns.adobe.com/Extensibility/1.0/">\n]>\n<svg xmlns="x"></svg>',
      ),
    ),
    'image/svg+xml',
  )
  assert.equal(
    sniffImageType(Buffer.from('<!DOCTYPE html [ <!ENTITY a "b"> ]><html><svg></svg></html>')),
    null,
  )
  assert.equal(sniffImageType(Buffer.from('<html><script>alert(1)</script></html>')), null)
  assert.equal(sniffImageType(Buffer.from('')), null)
})

test('SVG uploads are stored as attachments', () => {
  assert.equal(contentDispositionFor('image/svg+xml'), 'attachment')
  assert.equal(contentDispositionFor('image/png'), undefined)
})

test('JSON-LD serialization cannot close its script element', () => {
  const out = serializeJsonLd({ name: '</script><script>alert(1)</script>' })
  assert.equal(out.includes('<'), false)
  assert.equal(JSON.parse(out).name, '</script><script>alert(1)</script>')
})
