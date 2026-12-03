/**
 * /artists/:slug is rewritten here (see vercel.json) so that a shared profile
 * link shows the artist's own name, photo and intro in WhatsApp, LinkedIn,
 * X and Facebook previews. Those crawlers do not run JavaScript, so the React
 * app alone would always show the homepage card.
 *
 * It serves the normal index.html with the og:/twitter: tags swapped. The
 * React app then boots exactly as it would on any other route.
 */

import { head } from '@vercel/blob';

const SITE = 'https://instantproduction.in';

const esc = (s) =>
  String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

function swap(html, attr, key, value) {
  const re = new RegExp(`(<meta\\s+${attr}="${key}"\\s+content=")[^"]*(")`, 'i');
  return html.replace(re, `$1${esc(value)}$2`);
}

async function profile(slug) {
  try {
    const meta = await head(`artists/profiles/${slug}.json`);
    const r = await fetch(meta.url);
    if (!r.ok) return null;
    return await r.json();
  } catch {
    return null;
  }
}

export default async function handler(req, res) {
  const slug = String(req.query.slug || '').toLowerCase();
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  const proto = req.headers['x-forwarded-proto'] || 'https';

  let html;
  try {
    const r = await fetch(`${proto}://${host}/index.html`);
    html = await r.text();
  } catch {
    res.setHeader('Location', `/artists/${slug}`);
    return res.status(302).end();
  }

  const p = /^[a-z0-9][a-z0-9-]{0,80}$/.test(slug) ? await profile(slug) : null;

  if (p && !p.hidden) {
    const display = p.stageName || p.name;
    const title = `${display} | ${p.category} | Instant Production`;
    const kinds = (p.details?.types || []).slice(0, 3).join(', ');
    const desc = `${p.details?.experience ? `${p.details.experience} ` : ''}${p.category}${kinds ? ` (${kinds})` : ''} based in ${p.city}. ${String(p.about || '').slice(0, 130)}`.trim();
    const url = `${SITE}/artists/${slug}`;
    const image = p.photos && p.photos[0] ? p.photos[0] : `${SITE}/og-image.jpg`;

    html = html.replace(/<title>[^<]*<\/title>/i, `<title>${esc(title)}</title>`);
    html = swap(html, 'name', 'description', desc);
    html = swap(html, 'property', 'og:type', 'profile');
    html = swap(html, 'property', 'og:title', title);
    html = swap(html, 'property', 'og:description', desc);
    html = swap(html, 'property', 'og:url', url);
    html = swap(html, 'property', 'og:image', image);
    html = swap(html, 'name', 'twitter:title', title);
    html = swap(html, 'name', 'twitter:description', desc);
    html = swap(html, 'name', 'twitter:image', image);
    html = html.replace(/(<link rel="canonical" href=")[^"]*(")/i, `$1${url}$2`);
    // Portrait photos are not 1200x630, so drop the fixed size hints.
    html = html.replace(/\s*<meta property="og:image:(width|height)"[^>]*>/gi, '');
  }

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=3600');
  return res.status(p ? 200 : 404).send(html);
}
