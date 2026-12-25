import { notFound } from 'next/navigation'
import type { Metadata } from 'next'
import Image from 'next/image'
import Link from 'next/link'
import { headers } from 'next/headers'
import { getTranslations } from 'next-intl/server'
import { auth } from '@/lib/auth'
import { getMenuBySlug, requireMenuAccess } from '@/lib/menus/get'
import { isOrganizationPublished } from '@/lib/menus/publication'
import { parseCategoryIconOverrides } from '@/lib/menus/category-icon'
import { currencySymbol } from '@/lib/menus/currency'
import { parseVariants } from '@/lib/menus/variants'
import { PublicMenuBody } from '@/components/menu/PublicMenuBody'
import { WifiReveal } from '@/components/menu/WifiReveal'
import { SeasonalOverlay } from '@/components/menu/SeasonalOverlay'
import { buildInlineStyle } from '@/components/menu/ThemeStyles'
import { getDisplayTemplate } from '@/components/menu/templates'
import { getTheme } from '@/lib/menus/themes'
import { FacebookIcon, GoogleIcon, InstagramIcon, TikTokIcon } from '@/components/brand/SocialIcons'
import { socialUrl } from '@/lib/socials'
import { MenuAnalyticsBootstrap } from '@/components/menu/MenuAnalyticsBootstrap'
import { TrackedExternalLink } from '@/components/menu/TrackedExternalLink'
import { SITE_URL } from '@/lib/site'
import { serializeJsonLd } from '@/components/seo/JsonLd'

interface PageProps {
  params: Promise<{ slug: string }>
  searchParams?: Promise<{ preview?: string }>
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { slug } = await params
  const [menu, t] = await Promise.all([getMenuBySlug(slug), getTranslations('MenuView')])
  if (!menu || !menu.restaurant) {
    return { title: t('notFoundTitle'), robots: { index: false, follow: false } }
  }
  const restaurant = menu.restaurant
  const venueName = restaurant.name
  const description =
    restaurant.description?.trim() || t('metadataDescription', { menuName: menu.name, venueName })
  const canonical = `/m/${slug}`
  const image = `${canonical}/opengraph-image`
  const title = t('metadataTitle', { menuName: menu.name, venueName })
  const published = await isOrganizationPublished(menu.organizationId)
  return {
    title,
    description,
    robots: published ? undefined : { index: false, follow: false },
    alternates: { canonical },
    openGraph: {
      type: 'website',
      title,
      description,
      url: canonical,
      images: [{ url: image, width: 1200, height: 630, alt: t('metadataImageAlt', { venueName }) }],
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      images: [image],
    },
  }
}
function SocialLink({
  href,
  label,
  platform,
  menuSlug,
  children,
}: {
  href: string
  label: string
  platform: 'instagram' | 'tiktok' | 'facebook'
  menuSlug: string
  children: React.ReactNode
}) {
  return (
    <TrackedExternalLink
      menuSlug={menuSlug}
      trackType="social_click"
      trackPayload={{ platform, href }}
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={label}
      className="border-cream-line bg-card text-muted-foreground hover:text-foreground hover:border-foreground/30 inline-flex size-10 items-center justify-center rounded-full border transition-colors"
    >
      {children}
    </TrackedExternalLink>
  )
}

async function canPreviewMenu(slug: string) {
  const session = await auth.api.getSession({ headers: await headers() })
  if (!session) return false
  try {
    await requireMenuAccess(slug, session.user.id)
    return true
  } catch {
    return false
  }
}

function UnpublishedNotice({
  venueName,
  title,
  description,
  cta,
}: {
  venueName: string
  title: string
  description: string
  cta: string
}) {
  return (
    <main className="bg-background text-foreground flex min-h-screen items-center justify-center px-5 py-12">
      <section className="border-cream-line bg-card w-full max-w-[520px] rounded-[24px] border p-7 text-center shadow-[0_20px_60px_-46px_rgba(26,30,23,0.45)] sm:p-9">
        <p className="text-muted-foreground text-xs font-semibold tracking-[0.16em] uppercase">
          {venueName}
        </p>
        <h1 className="mt-3 text-2xl font-semibold tracking-tight">{title}</h1>
        <p className="text-muted-foreground mt-3 text-sm leading-6">{description}</p>
        <Link
          href="/"
          className="bg-foreground text-background hover:bg-foreground/90 focus-visible:ring-foreground mt-6 inline-flex h-9 items-center justify-center rounded-full px-4 text-sm font-semibold transition-colors focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-none"
        >
          {cta}
        </Link>
      </section>
    </main>
  )
}

export default async function PublicMenuPage({ params, searchParams }: PageProps) {
  const { slug } = await params
  const [menu, t] = await Promise.all([getMenuBySlug(slug), getTranslations('MenuView')])
  if (!menu) notFound()

  // `restaurant` is the source of truth for branding/template/wifi/socials.
  // Fallback to `organization` is defensive — every menu has a restaurant
  // after the phase-1 backfill, but we keep the fallback so a rogue menu
  // can still render instead of crashing.
  if (!menu.restaurant) notFound()
  const restaurant = menu.restaurant
  const [query, published] = await Promise.all([
    searchParams,
    isOrganizationPublished(menu.organizationId),
  ])
  const previewAllowed = query?.preview === '1' ? await canPreviewMenu(slug) : false
  if (!published && !previewAllowed) {
    return (
      <UnpublishedNotice
        venueName={restaurant.name}
        title={t('unpublished.title')}
        description={t('unpublished.description')}
        cta={t('unpublished.cta')}
      />
    )
  }
  const symbol = currencySymbol(restaurant.currency)
  const categoryIcons = parseCategoryIconOverrides(menu.categoryIcons)

  // Compose the page style: theme palette + heading font + the restaurant's
  // brand color overrides (primaryColor/secondaryColor, if set, win over the
  // theme's accent/pop). Templates read all of these via CSS vars so no
  // theme code lives in the templates themselves.
  const theme = getTheme(restaurant.theme)
  const brandStyle = buildInlineStyle(theme, restaurant.primaryColor, restaurant.secondaryColor)
  // Templates that own a fixed bottom chrome (e.g. category-tiles) need
  // extra room at the end of the page so the footer doesn't hide under
  // it. pb-40 ≈ the chrome's height + breathing room. Resolve the template
  // the same way the body does — with images hidden, a photo-first layout
  // (e.g. Polaroid) falls back to Editorial, which has no bottom chrome.
  const template = getDisplayTemplate(restaurant.templateId, restaurant.showItemImages)
  const pageBottomPadding = template.chrome === 'bottom' ? 'pb-40' : 'pb-24'
  // The Polaroid deck is tall, so keep its restaurant-name hero compact to
  // leave the cards in view without scrolling.
  const compactHeader = template.id === 'polaroid'

  const now = Date.now()
  const activeSpecialIds = menu.items
    .filter((i) => i.specialUntil && i.specialUntil.getTime() > now)
    .map((i) => i.id)

  // Parse the JSON variants column once per item; reused by both the
  // schema.org offers below and the PublicMenuBody props.
  const itemVariants = new Map(menu.items.map((i) => [i.id, parseVariants(i.variants)]))

  const logo = restaurant.logo
  const instaHref = restaurant.instagramUrl ? socialUrl('instagram', restaurant.instagramUrl) : null
  const tiktokHref = restaurant.tiktokUrl ? socialUrl('tiktok', restaurant.tiktokUrl) : null
  const facebookHref = restaurant.facebookUrl ? socialUrl('facebook', restaurant.facebookUrl) : null
  const hasSocials = Boolean(instaHref || tiktokHref || facebookHref)
  const sameAs = [restaurant.sourceUrl, instaHref, tiktokHref, facebookHref].filter(Boolean)

  // Group items by category for the schema.org hasMenuSection nesting.
  const sectionMap = new Map<string, typeof menu.items>()
  for (const item of menu.items) {
    const key = item.category || 'Other'
    const bucket = sectionMap.get(key) ?? []
    bucket.push(item)
    sectionMap.set(key, bucket)
  }

  // Restaurant + Menu structured data. Google uses this to understand the
  // page is a restaurant menu — enables richer search results and helps
  // discoverability for dish-level queries.
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'Restaurant',
    name: restaurant.name,
    description: restaurant.description ?? undefined,
    image: logo ?? undefined,
    url: `${SITE_URL}/m/${slug}`,
    sameAs: sameAs.length ? sameAs : undefined,
    hasMenu: {
      '@type': 'Menu',
      name: menu.name,
      hasMenuSection: Array.from(sectionMap.entries()).map(([sectionName, items]) => ({
        '@type': 'MenuSection',
        name: sectionName,
        hasMenuItem: items.map((i) => {
          const variants = itemVariants.get(i.id) ?? []
          return {
            '@type': 'MenuItem',
            name: i.name,
            description: i.description || undefined,
            image: i.imageUrl ?? undefined,
            offers:
              variants.length > 0
                ? variants.map((v) => ({
                    '@type': 'Offer',
                    name: v.label,
                    price: v.price,
                    priceCurrency: restaurant.currency,
                  }))
                : i.price > 0
                  ? {
                      '@type': 'Offer',
                      price: i.price,
                      priceCurrency: restaurant.currency,
                    }
                  : undefined,
          }
        }),
      })),
    },
  }

  return (
    <div
      data-theme={theme.id}
      className={`bg-background text-foreground min-h-screen ${pageBottomPadding}`}
      style={brandStyle as React.CSSProperties}
    >
      {/* Structured data for search engines — Restaurant + Menu + MenuItem */}
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(jsonLd) }}
      />
      {/* Telemetry: fires a `view` event on mount, once per page load. */}
      <MenuAnalyticsBootstrap menuSlug={slug} />
      <SeasonalOverlay id={restaurant.seasonalOverlay} scope="viewport" />
      {/* Cover / header block — falls back to the brand-color gradient when
          no header image is set. With an image, we keep a dark gradient
          overlay so the restaurant name stays readable on any photo. */}
      <section className="bg-foreground text-background relative overflow-hidden">
        {restaurant.headerImage ? (
          <>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={restaurant.headerImage}
              alt=""
              aria-hidden="true"
              loading="eager"
              decoding="async"
              className="pointer-events-none absolute inset-0 h-full w-full object-cover"
            />
            {/* Dark overlay keeps "restaurant name" white-on-bright
                readable — bottom-weighted so faces/food at top of the
                image aren't muddied. */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0"
              style={{
                background:
                  'linear-gradient(to top, rgba(0,0,0,0.70) 0%, rgba(0,0,0,0.45) 45%, rgba(0,0,0,0.30) 100%)',
              }}
            />
          </>
        ) : (
          <>
            <div
              aria-hidden="true"
              className="bg-accent pointer-events-none absolute -top-24 -right-16 h-[360px] w-[360px] rounded-full opacity-[0.12] blur-2xl"
            />
            <div
              aria-hidden="true"
              className="bg-pop pointer-events-none absolute -bottom-24 -left-16 h-[320px] w-[320px] rounded-full opacity-[0.18] blur-2xl"
            />
          </>
        )}
        <div
          className={`relative mx-auto flex max-w-[720px] flex-col px-5 sm:px-8 ${
            compactHeader
              ? 'min-h-[120px] pt-5 pb-5 sm:min-h-[140px] sm:pt-6 sm:pb-6'
              : 'min-h-[220px] pt-6 pb-8 sm:min-h-[280px] sm:pt-10 sm:pb-12'
          }`}
        >
          {restaurant.wifiSsid ? (
            <div className="mb-6 flex justify-end">
              <WifiReveal
                ssid={restaurant.wifiSsid}
                password={restaurant.wifiPassword}
                hasPassword={restaurant.wifiEncryption !== 'nopass'}
                menuSlug={slug}
              />
            </div>
          ) : null}
          <div className="my-auto flex items-start gap-3">
            {restaurant.showLogo && logo ? (
              <div className="bg-background/10 relative size-12 shrink-0 overflow-hidden rounded-xl backdrop-blur-sm sm:size-16">
                <Image src={logo} alt="" fill unoptimized className="object-cover" />
              </div>
            ) : null}
            <div className="min-w-0">
              {restaurant.showMenuName ? (
                <p
                  className="text-accent text-[11px] font-medium tracking-[0.18em] uppercase"
                  style={restaurant.menuNameColor ? { color: restaurant.menuNameColor } : undefined}
                >
                  {menu.name}
                </p>
              ) : null}
              {restaurant.showRestaurantName ? (
                <h1
                  className={`mt-1.5 leading-[1.08] font-semibold tracking-[-0.03em] ${
                    compactHeader ? 'text-[22px] sm:text-[26px]' : 'text-[28px] sm:text-[40px]'
                  }`}
                  style={
                    restaurant.headerTextColor ? { color: restaurant.headerTextColor } : undefined
                  }
                >
                  {restaurant.name}
                </h1>
              ) : null}
              {restaurant.showDishCount ? (
                <p className="text-background/70 mt-2 text-xs sm:text-sm">
                  {t('dishCount', { count: menu.items.length })}
                </p>
              ) : null}
            </div>
          </div>
        </div>
      </section>

      <PublicMenuBody
        symbol={symbol}
        specialIds={activeSpecialIds}
        templateId={restaurant.templateId}
        categoryIcons={categoryIcons}
        showCategoryIcons={restaurant.showCategoryIcons}
        showItemImages={restaurant.showItemImages}
        items={menu.items.map((i) => ({
          id: i.id,
          category: i.category,
          name: i.name,
          description: i.description,
          price: i.price,
          variants: itemVariants.get(i.id) ?? [],
          tags: i.tags,
          badges: i.badges,
          imageUrl: i.imageUrl,
        }))}
      />

      <footer className="mx-auto mt-8 max-w-[720px] px-5 pb-12 sm:px-8">
        {restaurant.googleReviewUrl ? (
          <div className="mb-8 flex flex-col items-center gap-2 text-center">
            <p className="text-muted-foreground text-xs">{t('reviewPrompt')}</p>
            <TrackedExternalLink
              menuSlug={slug}
              trackType="google_review_click"
              trackPayload={{ href: restaurant.googleReviewUrl }}
              href={restaurant.googleReviewUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="bg-foreground text-background hover:bg-foreground/90 inline-flex items-center gap-2 rounded-full px-6 py-3 text-sm font-semibold shadow-sm transition-colors"
            >
              <GoogleIcon className="size-4" aria-hidden={true} />
              {t('reviewCta')}
            </TrackedExternalLink>
          </div>
        ) : null}

        {hasSocials && (
          <div className="mb-6 flex justify-center gap-3">
            {instaHref ? (
              <SocialLink href={instaHref} label="Instagram" platform="instagram" menuSlug={slug}>
                <InstagramIcon className="size-4" aria-hidden={true} />
              </SocialLink>
            ) : null}
            {tiktokHref ? (
              <SocialLink href={tiktokHref} label="TikTok" platform="tiktok" menuSlug={slug}>
                <TikTokIcon className="size-4" aria-hidden={true} />
              </SocialLink>
            ) : null}
            {facebookHref ? (
              <SocialLink href={facebookHref} label="Facebook" platform="facebook" menuSlug={slug}>
                <FacebookIcon className="size-4" aria-hidden={true} />
              </SocialLink>
            ) : null}
          </div>
        )}

        <p className="text-muted-foreground text-center text-xs">
          {t('menuBy')}{' '}
          <Link href="/" className="underline-offset-4 hover:underline">
            Qtable
          </Link>
        </p>
      </footer>
    </div>
  )
}
