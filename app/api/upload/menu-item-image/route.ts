import { NextResponse } from 'next/server'
import { headers } from 'next/headers'
import { randomBytes } from 'node:crypto'
import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'
import { extFromMimeType, keyForMenuItemImage, uploadBuffer } from '@/lib/storage/r2'
import { canWriteRestaurant } from '@/lib/plans/subscription-access'
import { sniffImageType } from '@/lib/storage/image-type'
import { getTranslations } from 'next-intl/server'
import { translatedApiError } from '@/lib/api/errors'

export const runtime = 'nodejs'

const ALLOWED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp'])
// 5 MB — dish photos can be larger than logos but phone cameras dumping
// 15 MB full-res should be compressed client-side first.
const MAX_BYTES = 5 * 1024 * 1024

export async function POST(request: Request) {
  const t = await getTranslations('Api')
  const session = await auth.api.getSession({ headers: await headers() })
  if (!session) {
    return NextResponse.json({ error: t('common.notSignedIn') }, { status: 401 })
  }

  let file: File | null = null
  let itemId: string | null = null
  try {
    const form = await request.formData()
    const raw = form.get('file')
    if (raw instanceof File) file = raw
    const rawId = form.get('itemId')
    if (typeof rawId === 'string') itemId = rawId
  } catch {
    return NextResponse.json({ error: t('common.invalidBody') }, { status: 400 })
  }

  if (!itemId) {
    return NextResponse.json({ error: t('common.invalidBody') }, { status: 400 })
  }
  if (!file || file.size === 0) {
    return NextResponse.json({ error: t('common.noFileProvided') }, { status: 400 })
  }
  if (!ALLOWED_MIME.has(file.type)) {
    return NextResponse.json(
      { error: t('common.unsupportedFileType', { type: file.type || 'unknown' }) },
      { status: 400 },
    )
  }
  if (file.size > MAX_BYTES) {
    return NextResponse.json({ error: t('upload.photoTooLarge') }, { status: 413 })
  }

  // Authorize: the dish must belong to a menu in an org the viewer is a
  // member of. One query covers both checks via the menu → organization →
  // members relation.
  const item = await prisma.menuItem.findFirst({
    where: {
      id: itemId,
      menu: {
        organization: {
          members: { some: { userId: session.user.id } },
        },
      },
    },
    select: {
      id: true,
      menu: { select: { organizationId: true, restaurantId: true } },
    },
  })
  if (!item) {
    return NextResponse.json({ error: t('common.dishNotFound') }, { status: 404 })
  }

  const writeGate = await canWriteRestaurant(item.menu.organizationId, item.menu.restaurantId)
  if (!writeGate.allowed) {
    return NextResponse.json(
      {
        error: writeGate.reason
          ? t(writeGate.reason.key, writeGate.reason.params)
          : t('gates.subscriptionLapsed'),
        gate: writeGate.gate,
      },
      { status: 402 },
    )
  }

  const buffer = Buffer.from(await file.arrayBuffer())
  // The declared type is client-controlled; make sure the bytes agree.
  if (sniffImageType(buffer) !== file.type) {
    return NextResponse.json(
      { error: t('common.unsupportedFileType', { type: file.type || 'unknown' }) },
      { status: 400 },
    )
  }
  const ext = extFromMimeType(file.type)
  const stamp = randomBytes(4).toString('hex')
  const key = keyForMenuItemImage(item.menu.organizationId, item.id, ext, stamp)

  try {
    const { url } = await uploadBuffer({
      key,
      body: buffer,
      contentType: file.type,
    })
    return NextResponse.json({ url })
  } catch (err) {
    const message = translatedApiError(t, err, 'upload.uploadFailed')
    console.error('[api/upload/menu-item-image] failed:', err)
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
