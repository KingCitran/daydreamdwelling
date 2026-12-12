// Dynamic sitemap.xml — includes static pages + all active products + seller shops.
// Deploy: supabase functions deploy sitemap
// Access: https://kakrsopjjvfbfvufkywy.supabase.co/functions/v1/sitemap

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2?target=deno'

const SITE = 'https://daydreamdwelling.com'

const STATIC_PAGES = [
  { loc: '/',            priority: '1.0', changefreq: 'daily' },
  { loc: '/?hub=1',     priority: '0.9', changefreq: 'daily' },
  { loc: '/?shop=1',    priority: '0.9', changefreq: 'daily' },
  { loc: '/?builder=1', priority: '0.8', changefreq: 'weekly' },
  { loc: '/?about=1',   priority: '0.5', changefreq: 'monthly' },
  { loc: '/?terms=1',   priority: '0.3', changefreq: 'monthly' },
  { loc: '/?privacy=1', priority: '0.3', changefreq: 'monthly' },
  { loc: '/?refunds=1', priority: '0.4', changefreq: 'monthly' },
  { loc: '/?contact=1', priority: '0.4', changefreq: 'monthly' },
]

Deno.serve(async () => {
  const supabase = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  )

  // Active products
  const { data: products } = await supabase
    .from('products')
    .select('type_key, updated_at')
    .eq('is_active', true)
    .is('deleted_at', null)
    .order('updated_at', { ascending: false })
    .limit(1000)

  // Seller shops
  const { data: sellers } = await supabase
    .from('profiles')
    .select('id, updated_at')
    .eq('seller_status', 'approved')
    .order('updated_at', { ascending: false })
    .limit(200)

  const urls: string[] = []

  // Static pages
  for (const p of STATIC_PAGES) {
    urls.push(`  <url>
    <loc>${SITE}${p.loc}</loc>
    <changefreq>${p.changefreq}</changefreq>
    <priority>${p.priority}</priority>
  </url>`)
  }

  // Product pages
  for (const p of (products ?? [])) {
    const lastmod = p.updated_at ? new Date(p.updated_at).toISOString().split('T')[0] : ''
    urls.push(`  <url>
    <loc>${SITE}/?shop=1&amp;product=${encodeURIComponent(p.type_key)}</loc>
    <lastmod>${lastmod}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.7</priority>
  </url>`)
  }

  // Seller shop pages
  for (const s of (sellers ?? [])) {
    const lastmod = s.updated_at ? new Date(s.updated_at).toISOString().split('T')[0] : ''
    urls.push(`  <url>
    <loc>${SITE}/?shop=1&amp;seller=${s.id}</loc>
    <lastmod>${lastmod}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.6</priority>
  </url>`)
  }

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.join('\n')}
</urlset>`

  return new Response(xml, {
    headers: { 'Content-Type': 'application/xml', 'Cache-Control': 'public, max-age=3600' },
  })
})
