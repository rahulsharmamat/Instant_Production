/**
 * /api/artists: artist sign-up, profile editing, the weekly newsletter and
 * sign-up analytics.
 *
 * PUBLIC
 *   POST ?action=upload      Vercel Blob presigned-upload handshake for photos.
 *   POST ?action=signup      Create a profile. Returns {slug, url, editUrl}.
 *   GET  ?slug=...           Public profile. Never includes email or phone.
 *   GET  ?edit=TOKEN         Profile + phone for the artist's own edit page.
 *   POST ?action=update      {token, ...fields}. Edits a profile. There is no
 *                            self-service delete: artists email us instead.
 *   POST ?action=edit-link   {email}. Asks n8n to email the artist their edit
 *                            link. Always answers ok, so it cannot be used to
 *                            find out who has signed up.
 *   GET  ?unsubscribe=TOKEN  Stops the weekly newsletter. Returns a small page.
 *
 * ADMIN  (Authorization: Bearer <GitHub token that can push to the site repo>;
 *         the /admin sign-in in a browser, the "GitHub account" credential in n8n)
 *   GET    ?admin=1          Every sign-up with contact details.
 *   GET    ?stats=1          Sign-up analytics: totals, by type, by day, by source.
 *   DELETE ?admin=1&slug=    Remove a profile (after an artist asks by email).
 *   GET    ?mail=welcome|edit-link&email=   One ready-to-send email for n8n.
 *   GET    ?newsletter=1     This week's newsletter, one email per subscriber.
 *
 * STORAGE: the project's public Vercel Blob store, OIDC-authenticated.
 *   artists/media/photo/...              photos
 *   artists/profiles/{slug}.json         public profile
 *   artists/private/{slug}-{32 hex}.json contact details, consent, tokens. The
 *        random part is never sent to a browser; only this function finds it,
 *        by listing the folder with its own credential.
 *   artists/emails/{hash}.json           {slug}: one profile per email
 *   artists/tokens/{sha256}.json         {slug, type}: edit and unsubscribe links
 *   artists/mailstate/{slug}.json        when the last edit-link email went out
 */

import crypto from 'node:crypto';
import { put, head, list, del } from '@vercel/blob';
import { handleUploadPresigned } from '@vercel/blob/client';
import { issueSignedToken } from '@vercel/blob';
import { CATEGORIES, checkDetails } from '../src/data/artistFields.js';

const REPO = 'rahulsharmamat/Instant_Production';
const SITE = 'https://instantproduction.in';
const CONTACT_EMAIL = 'instantproduction.in@gmail.com';
const INSTAGRAM = 'https://www.instagram.com/instantproduction.in';
const INSTAGRAM_HANDLE = '@instantproduction.in';
/* n8n "Instant Production | Artist emails" webhook. It only receives an email
   address and a kind; n8n then asks this API (authenticated) for the email
   itself, so calling the URL directly can at most re-send an artist's own
   welcome or edit link to their own inbox. */
const MAIL_HOOK = process.env.ARTISTS_MAIL_WEBHOOK || 'https://hireonixai.app.n8n.cloud/webhook/instant-production-artist-mail';


const SOCIAL_KEYS = ['instagram', 'youtube', 'linkedin', 'x', 'facebook', 'other'];
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_PHOTO = 10 * 1024 * 1024;
const RESERVED = new Set(['join', 'signup', 'sign-up', 'admin', 'api', 'new', 'edit']);
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,80}$/;
const TOKEN_RE = /^[0-9a-f]{48}$/;

/* ------------------------------------------------------------ helpers */

function send(res, status, body) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.status(status).json(body);
}

const str = (v, max = 200) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').slice(0, max) : '');
const text = (v, max = 2000) =>
  typeof v === 'string' ? v.replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, max) : '';
const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const json = (o) => JSON.stringify(o, null, 2);
const WRITE = { access: 'public', contentType: 'application/json', addRandomSuffix: false };

function httpUrl(v) {
  const s = str(v, 500);
  if (!s) return '';
  try {
    const u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
    if (!/^https?:$/.test(u.protocol) || !u.hostname.includes('.')) return null;
    return u.toString();
  } catch {
    return null;
  }
}

/* Intro videos are links only: YouTube or Google Drive. */
function videoUrl(v) {
  const u = httpUrl(v);
  if (!u) return u;
  const h = new URL(u).hostname.replace(/^(www|m)\./, '');
  return ['youtube.com', 'youtu.be', 'drive.google.com'].includes(h) ? u : null;
}

function slugify(first, last) {
  const base = `${first} ${last}`
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return base || 'artist';
}

function ownPhoto(url) {
  if (typeof url !== 'string') return false;
  try {
    const u = new URL(url);
    return (
      u.protocol === 'https:' &&
      /\.public\.blob\.vercel-storage\.com$/.test(u.hostname) &&
      u.pathname.startsWith('/artists/media/photo/')
    );
  } catch {
    return false;
  }
}

async function readJson(pathname) {
  try {
    const meta = await head(pathname);
    const r = await fetch(`${meta.url}?v=${encodeURIComponent(meta.etag || Date.now())}`, { cache: 'no-store' });
    if (!r.ok) return null;
    return await r.json();
  } catch {
    return null;
  }
}

async function exists(pathname) {
  try {
    await head(pathname);
    return true;
  } catch {
    return false;
  }
}

const emailKey = (email) => `artists/emails/${sha(`ip-artist:${email.toLowerCase()}`).slice(0, 40)}.json`;
const tokenKey = (token) => `artists/tokens/${sha(`ip-token:${token}`)}.json`;

/* The private record for a slug: {pathname, url, data}. */
async function findPrivate(slug) {
  const page = await list({ prefix: `artists/private/${slug}-` });
  const re = new RegExp(`^artists/private/${slug}-[0-9a-f]{32}\\.json$`);
  const b = page.blobs.find((x) => re.test(x.pathname));
  if (!b) return null;
  const r = await fetch(`${b.url}?v=${Date.now()}`, { cache: 'no-store' });
  if (!r.ok) return null;
  return { pathname: b.pathname, url: b.url, data: await r.json() };
}

async function allPrivate() {
  const blobs = [];
  let cursor;
  do {
    let page;
    try {
      page = await list({ prefix: 'artists/private/', cursor, limit: 1000 });
    } catch (e) {
      throw Object.assign(new Error(`blob list failed: ${e.message}`), { storage: true });
    }
    blobs.push(...page.blobs);
    cursor = page.hasMore ? page.cursor : undefined;
  } while (cursor);
  const rows = await Promise.all(
    blobs.map(async (b) => {
      try {
        const r = await fetch(`${b.url}?v=${Date.parse(b.uploadedAt) || Date.now()}`, { cache: 'no-store' });
        if (r.status === 403) return 'blocked';
        return r.ok ? await r.json() : null;
      } catch {
        return null;
      }
    }),
  );
  // A blocked store must not read as "0 artists": fail loudly instead.
  if (rows.includes('blocked')) throw Object.assign(new Error('blob store blocked'), { storage: true });
  return rows.filter(Boolean);
}

async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') return JSON.parse(req.body || '{}');
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) : {};
}

async function triggerMail(email, kind) {
  if (MAIL_HOOK.includes('__N8N_HOOK__')) return;
  try {
    await fetch(MAIL_HOOK, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, kind }),
      signal: AbortSignal.timeout(4000),
    });
  } catch (e) {
    console.error('mail hook failed', kind, e.message);
  }
}

/* -------------------------------------------------------- validation */

function validate(b, { requireEmail = true } = {}) {
  const errors = {};
  const out = {};

  out.category = CATEGORIES.includes(b.category) ? b.category : '';
  if (!out.category) errors.category = 'Choose what kind of artist you are.';
  out.categoryOther = out.category === 'Other' ? str(b.categoryOther, 60) : '';
  if (out.category === 'Other' && !out.categoryOther) errors.categoryOther = 'Tell us what you do.';
  const det = checkDetails(out.category, b.details);
  out.details = det.details;
  if (out.category) Object.assign(errors, det.errors);

  out.firstName = str(b.firstName, 60);
  out.lastName = str(b.lastName, 60);
  if (!out.firstName) errors.firstName = 'First name is required.';
  if (!out.lastName) errors.lastName = 'Last name is required.';
  out.stageName = str(b.stageName, 80);

  if (requireEmail) {
    out.email = str(b.email, 160).toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(out.email)) errors.email = 'Enter a valid email address.';
  }

  const raw = String(b.phone || '').replace(/[^\d+]/g, '');
  const digits = raw.replace(/\D/g, '');
  out.phone = raw.startsWith('+') ? `+${digits}` : digits.length === 10 ? `+91${digits}` : `+${digits}`;
  if (digits.length < 10 || digits.length > 15) errors.phone = 'Enter a valid mobile number with country code.';

  out.city = str(b.city, 80);
  if (!out.city) errors.city = 'City is required.';

  out.about = text(b.about, 1500);

  out.photos = [...new Set((Array.isArray(b.photos) ? b.photos : []).filter(ownPhoto))].slice(0, 6);
  if (out.photos.length < 1) errors.photos = 'Upload at least one profile photo.';

  const links = (Array.isArray(b.workLinks) ? b.workLinks : []).map(httpUrl).filter((x) => x !== '');
  if (links.some((x) => x === null)) errors.workLinks = 'One of your work links is not a valid web address.';
  out.workLinks = [...new Set(links.filter(Boolean))].slice(0, 8);

  const v = videoUrl(b.introVideoLink);
  if (v === null) errors.introVideoLink = 'Use a YouTube or Google Drive link.';
  out.introVideoLink = v || '';

  out.social = {};
  const social = b.social && typeof b.social === 'object' ? b.social : {};
  for (const k of SOCIAL_KEYS) {
    const s = httpUrl(social[k]);
    if (s === null) errors[`social.${k}`] = 'Not a valid web address.';
    else if (s) out.social[k] = s;
  }

  out.languages = str(b.languages, 160);
  out.skills = str(b.skills, 300);
  return { data: out, errors };
}

/* Everything that could let someone reach an artist directly (links, handles,
   emails, phone numbers) stays in the private record. The public profile only
   says WHERE the artist is active and plays their videos in place; every
   "contact" action on the page leads to booking through Instant Production. */
const REDACTED = '[contact via Instant Production]';
export function redact(t) {
  return String(t || '')
    .replace(/[^\s@]+@[^\s@]+\.[a-z]{2,}/gi, REDACTED)
    .replace(/\b(?:https?:\/\/|www\.)\S+/gi, REDACTED)
    .replace(/\b[a-z0-9-]+\.(?:com|in|net|org|io|me|co|link|ly|tv)(?:\/\S*)?/gi, REDACTED)
    .replace(/(^|\s)@[a-z0-9._]{3,}/gi, `$1${REDACTED}`)
    .replace(/(?:\+?\d[\d\s().-]{8,}\d)/g, REDACTED)
    .replace(/(\[contact via Instant Production\][\s,;/|-]*){2,}/g, `${REDACTED} `);
}

function hostOf(u) {
  try {
    return new URL(u).hostname.replace(/^(www|m)\./, '');
  } catch {
    return '';
  }
}

/* A privacy-friendly player URL, or '' when the link cannot be embedded. */
export function embedFor(link) {
  try {
    const u = new URL(link);
    const h = hostOf(link);
    let id = '';
    if (h === 'youtu.be') id = u.pathname.slice(1).split('/')[0];
    else if (h === 'youtube.com') id = u.searchParams.get('v') || (u.pathname.match(/^\/(?:shorts|embed|live)\/([\w-]+)/) || [])[1] || '';
    if (/^[\w-]{6,20}$/.test(id)) return `https://www.youtube-nocookie.com/embed/${id}?rel=0&modestbranding=1`;
    if (h === 'vimeo.com' && /^\/\d+/.test(u.pathname)) return `https://player.vimeo.com/video${u.pathname.match(/^\/\d+/)[0]}?title=0&byline=0&portrait=0`;
    if (h === 'drive.google.com') {
      const m = u.pathname.match(/\/file\/d\/([\w-]+)/);
      if (m) return `https://drive.google.com/file/d/${m[1]}/preview`;
    }
  } catch {
    /* not a URL */
  }
  return '';
}

const PLATFORM = [
  [/instagram\.com$/, 'Instagram'], [/youtube\.com$|youtu\.be$/, 'YouTube'], [/imdb\.com$/, 'IMDb'],
  [/linkedin\.com$/, 'LinkedIn'], [/drive\.google\.com$/, 'Google Drive'], [/vimeo\.com$/, 'Vimeo'],
  [/behance\.net$/, 'Behance'], [/facebook\.com$|fb\.com$/, 'Facebook'], [/x\.com$|twitter\.com$/, 'X'],
  [/spotify\.com$/, 'Spotify'], [/soundcloud\.com$/, 'SoundCloud'],
];
const platformOf = (u) => (PLATFORM.find(([re]) => re.test(hostOf(u))) || [null, 'Portfolio'])[1];

function publicProfile(slug, d, createdAt) {
  return {
    slug,
    name: `${d.firstName} ${d.lastName}`,
    firstName: d.firstName,
    lastName: d.lastName,
    stageName: redact(d.stageName),
    category: d.category === 'Other' ? d.categoryOther : d.category,
    categoryGroup: d.category,
    categoryOther: d.categoryOther,
    details: d.details,
    city: d.city,
    about: redact(d.about),
    photos: d.photos,
    introVideoEmbed: embedFor(d.introVideoLink),
    work: d.workLinks.map((u) => {
      const embed = embedFor(u);
      return embed ? { kind: 'video', embed } : { kind: 'link', platform: platformOf(u) };
    }),
    socialPlatforms: Object.keys(d.social || {}),
    languages: redact(d.languages),
    skills: redact(d.skills),
    createdAt,
  };
}

/* What only the artist (edit page) and admin see. */
const privateLinks = (d) => ({ about: d.about, stageName: d.stageName, introVideoLink: d.introVideoLink, workLinks: d.workLinks, social: d.social, languages: d.languages, skills: d.skills });

function source(body) {
  const utm = str(body.utmSource, 40).toLowerCase().replace(/[^a-z0-9._-]/g, '');
  let ref = '';
  try {
    ref = new URL(String(body.referrer || '')).hostname.replace(/^www\./, '').slice(0, 60);
  } catch {
    /* none */
  }
  if (ref === 'instantproduction.in') ref = 'instantproduction.in (site)';
  return utm ? `utm:${utm}` : ref ? `ref:${ref}` : 'direct';
}

/* ----------------------------------------------------------- uploads */

async function uploadHandshake(req, res) {
  const body = await readBody(req);
  try {
    const out = await handleUploadPresigned({
      body,
      request: req,
      getSignedToken: async (pathname) => {
        if (!pathname.startsWith('artists/media/photo/') || pathname.includes('..')) throw new Error('Invalid upload path');
        const validUntil = Date.now() + 30 * 60 * 1000;
        const token = await issueSignedToken({
          pathname,
          operations: ['put'],
          allowedContentTypes: IMAGE_TYPES,
          maximumSizeInBytes: MAX_PHOTO,
          validUntil,
        });
        return {
          token,
          urlOptions: { allowedContentTypes: IMAGE_TYPES, maximumSizeInBytes: MAX_PHOTO, addRandomSuffix: true, validUntil },
        };
      },
    });
    return send(res, 200, out);
  } catch (e) {
    return send(res, 400, { error: e.message || 'Upload could not start' });
  }
}

/* ----------------------------------------------------- sign-up / edit */

async function signup(req, res) {
  let body;
  try {
    body = await readBody(req);
  } catch {
    return send(res, 400, { error: 'Bad request' });
  }
  if (body.website) return send(res, 200, { ok: true, slug: '', url: SITE });

  const { data, errors } = validate(body);
  if (body.consent !== true) errors.consent = 'You need to give consent to create a profile.';
  if (Object.keys(errors).length) return send(res, 422, { error: 'Please fix the highlighted fields.', errors });

  const ekey = emailKey(data.email);
  if (await exists(ekey)) {
    return send(res, 409, {
      error: 'This email already has an artist profile. Use "Edit my profile" to get your edit link by email.',
      errors: { email: 'Already registered.' },
    });
  }

  const now = new Date().toISOString();
  const base = slugify(data.firstName, data.lastName);
  let slug = RESERVED.has(base) ? `${base}-artist` : base;
  for (let i = 0; i < 6 && (await exists(`artists/profiles/${slug}.json`)); i++) {
    slug = `${base}-${crypto.randomBytes(2).toString('hex')}`;
  }

  const editToken = crypto.randomBytes(24).toString('hex');
  const unsubToken = crypto.randomBytes(24).toString('hex');
  const privateRecord = {
    slug,
    name: `${data.firstName} ${data.lastName}`,
    email: data.email,
    phone: data.phone,
    category: data.category === 'Other' ? data.categoryOther : data.category,
    categoryGroup: data.category,
    details: data.details,
    city: data.city,
    ...privateLinks(data),
    source: source(body),
    newsletter: true,
    editToken,
    unsubToken,
    consent: {
      given: true,
      at: now,
      text: text(body.consentText, 1500),
      ip: str(String(req.headers['x-forwarded-for'] || '').split(',')[0], 60),
      userAgent: str(req.headers['user-agent'], 200),
    },
    createdAt: now,
    updatedAt: now,
  };

  try {
    await put(`artists/profiles/${slug}.json`, json(publicProfile(slug, data, now)), { ...WRITE, allowOverwrite: false, cacheControlMaxAge: 60 });
    await put(`artists/private/${slug}-${crypto.randomBytes(16).toString('hex')}.json`, json(privateRecord), { ...WRITE, allowOverwrite: false });
    await put(ekey, json({ slug }), { ...WRITE, allowOverwrite: false });
    await put(tokenKey(editToken), json({ slug, type: 'edit' }), { ...WRITE, allowOverwrite: false });
    await put(tokenKey(unsubToken), json({ slug, type: 'unsubscribe' }), { ...WRITE, allowOverwrite: false });
  } catch (e) {
    console.error('artist signup failed', e);
    return send(res, 500, { error: 'We could not save your profile. Please try again in a minute.' });
  }

  await triggerMail(data.email, 'welcome');
  return send(res, 201, {
    ok: true,
    slug,
    url: `${SITE}/artists/${slug}`,
    editUrl: `${SITE}/artist-edit?t=${editToken}`,
  });
}

async function slugForToken(token, type) {
  if (!TOKEN_RE.test(String(token || ''))) return null;
  const rec = await readJson(tokenKey(token));
  return rec && rec.type === type && SLUG_RE.test(rec.slug) ? rec.slug : null;
}

async function getForEdit(req, res) {
  const bad = () => send(res, 404, { error: 'This edit link is not valid. Ask for a new one below.' });
  const slug = await slugForToken(req.query.edit, 'edit');
  if (!slug) return bad();
  const pub = await readJson(`artists/profiles/${slug}.json`);
  const priv = await findPrivate(slug);
  if (!pub || !priv || priv.data.editToken !== req.query.edit) return bad();
  const own = priv.data;
  return send(res, 200, {
    ...pub,
    ...privateLinks({ ...pub, ...own, workLinks: own.workLinks || [], social: own.social || {}, introVideoLink: own.introVideoLink || '' }),
    email: own.email,
    phone: own.phone,
    newsletter: own.newsletter !== false,
  });
}

async function update(req, res) {
  let body;
  try {
    body = await readBody(req);
  } catch {
    return send(res, 400, { error: 'Bad request' });
  }
  const slug = await slugForToken(body.token, 'edit');
  const priv = slug ? await findPrivate(slug) : null;
  if (!priv || priv.data.editToken !== body.token) return send(res, 403, { error: 'This edit link is not valid. Ask for a new one.' });
  const pub = await readJson(`artists/profiles/${slug}.json`);
  if (!pub) return send(res, 404, { error: 'Profile not found.' });

  const { data, errors } = validate(body, { requireEmail: false });
  if (Object.keys(errors).length) return send(res, 422, { error: 'Please fix the highlighted fields.', errors });

  const now = new Date().toISOString();
  const next = { ...publicProfile(slug, data, pub.createdAt), updatedAt: now };
  const nextPriv = {
    ...priv.data,
    name: next.name,
    phone: data.phone,
    category: next.category,
    categoryGroup: data.category,
    details: data.details,
    city: data.city,
    ...privateLinks(data),
    newsletter: typeof body.newsletter === 'boolean' ? body.newsletter : priv.data.newsletter,
    updatedAt: now,
  };
  try {
    await put(`artists/profiles/${slug}.json`, json(next), { ...WRITE, allowOverwrite: true, cacheControlMaxAge: 60 });
    await put(priv.pathname, json(nextPriv), { ...WRITE, allowOverwrite: true });
  } catch (e) {
    console.error('artist update failed', e);
    return send(res, 500, { error: 'We could not save your changes. Please try again in a minute.' });
  }
  const gone = (pub.photos || []).filter((p) => !next.photos.includes(p));
  if (gone.length) await del(gone).catch(() => {});
  return send(res, 200, { ok: true, slug, url: `${SITE}/artists/${slug}` });
}

async function requestEditLink(req, res) {
  let body;
  try {
    body = await readBody(req);
  } catch {
    return send(res, 400, { error: 'Bad request' });
  }
  const email = str(body.email, 160).toLowerCase();
  if (/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(email) && (await exists(emailKey(email)))) {
    await triggerMail(email, 'edit-link');
  }
  return send(res, 200, { ok: true });
}

async function unsubscribe(req, res) {
  const page = (title, msg) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).send(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)}</title>
<body style="margin:0;background:#050505;color:#f5f5f5;font:16px/1.6 Inter,system-ui,sans-serif;display:flex;min-height:100vh;align-items:center;justify-content:center;padding:24px">
<div style="max-width:440px;text-align:center"><h1 style="font-size:24px">${esc(title)}</h1><p style="color:#a1a1aa">${esc(msg)}</p>
<a href="${SITE}" style="color:#f59e0b">instantproduction.in</a></div></body>`);
  };
  const slug = await slugForToken(req.query.unsubscribe, 'unsubscribe');
  const priv = slug ? await findPrivate(slug) : null;
  if (!priv || priv.data.unsubToken !== req.query.unsubscribe) return page('Link not valid', 'This unsubscribe link is not valid.');
  if (priv.data.newsletter !== false) {
    await put(priv.pathname, json({ ...priv.data, newsletter: false, unsubscribedAt: new Date().toISOString() }), { ...WRITE, allowOverwrite: true });
  }
  return page('You are unsubscribed', 'You will not get the weekly Instant Production email any more. Your artist profile stays live, and you can turn the email back on from your edit page.');
}

/* Profiles made before contact details were hidden still hold raw links in
   their public file. Move those into the private record and rewrite the public
   file in the new shape. Runs once, the first time such a profile is viewed. */
async function upgradeLegacy(slug, p) {
  const raw = {
    firstName: p.firstName, lastName: p.lastName, stageName: p.stageName || '', category: p.categoryGroup || p.category,
    categoryOther: p.categoryOther || '', details: p.details, city: p.city, about: p.about || '', photos: p.photos || [],
    introVideoLink: p.introVideoLink || '', workLinks: p.workLinks || [], social: p.social || {},
    languages: p.languages || '', skills: p.skills || '',
  };
  const next = { ...publicProfile(slug, raw, p.createdAt), ...(p.updatedAt ? { updatedAt: p.updatedAt } : {}) };
  try {
    const priv = await findPrivate(slug);
    if (priv) await put(priv.pathname, json({ ...priv.data, ...privateLinks(raw) }), { ...WRITE, allowOverwrite: true });
    await put(`artists/profiles/${slug}.json`, json(next), { ...WRITE, allowOverwrite: true, cacheControlMaxAge: 60 });
  } catch (e) {
    console.error('legacy upgrade failed', slug, e.message);
  }
  return next;
}

async function getProfile(req, res) {
  const slug = String(req.query.slug || '').toLowerCase();
  if (!SLUG_RE.test(slug)) return send(res, 404, { error: 'Not found' });
  let p = await readJson(`artists/profiles/${slug}.json`);
  if (!p || p.hidden) return send(res, 404, { error: 'Not found' });
  if ('workLinks' in p || 'social' in p || 'introVideoLink' in p) p = await upgradeLegacy(slug, p);
  res.setHeader('Cache-Control', 'public, s-maxage=30, stale-while-revalidate=120');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  return res.status(200).json(p);
}

/* ----------------------------------------------------------- bookings */

async function book(req, res) {
  let body;
  try {
    body = await readBody(req);
  } catch {
    return send(res, 400, { error: 'Bad request' });
  }
  if (body.website) return send(res, 200, { ok: true });
  const slug = String(body.slug || '').toLowerCase();
  const pub = SLUG_RE.test(slug) ? await readJson(`artists/profiles/${slug}.json`) : null;
  if (!pub) return send(res, 404, { error: 'Artist not found.' });
  const errors = {};
  const b = {
    name: str(body.name, 100),
    company: str(body.company, 120),
    email: str(body.email, 160).toLowerCase(),
    phone: str(body.phone, 30),
    project: text(body.project, 2000),
    dates: str(body.dates, 120),
    budget: str(body.budget, 80),
  };
  if (!b.name) errors.name = 'Your name is required.';
  if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(b.email)) errors.email = 'Enter a valid email address.';
  if (b.phone.replace(/\D/g, '').length < 10) errors.phone = 'Enter a valid phone number.';
  if (b.project.length < 20) errors.project = 'Tell us a little about the project.';
  if (Object.keys(errors).length) return send(res, 422, { error: 'Please fix the highlighted fields.', errors });
  const now = new Date().toISOString();
  const rec = { ...b, slug, artist: pub.name, category: pub.category, createdAt: now };
  try {
    await put(`artists/bookings/${now.slice(0, 10)}-${slug}-${crypto.randomBytes(12).toString('hex')}.json`, json(rec), { ...WRITE, allowOverwrite: false });
  } catch (e) {
    console.error('booking save failed', e);
    return send(res, 500, { error: 'We could not send your request. Please try again or email us.' });
  }
  return send(res, 201, { ok: true });
}

async function bookings(req, res) {
  const blobs = [];
  let cursor;
  do {
    const page = await list({ prefix: 'artists/bookings/', cursor, limit: 1000 });
    blobs.push(...page.blobs);
    cursor = page.hasMore ? page.cursor : undefined;
  } while (cursor);
  const rows = (await Promise.all(blobs.map((b) => fetch(b.url, { cache: 'no-store' }).then((r) => r.json()).catch(() => null)))).filter(Boolean);
  rows.sort((a, c) => String(c.createdAt).localeCompare(String(a.createdAt)));
  return send(res, 200, { count: rows.length, bookings: rows });
}

/* -------------------------------------------------------------- admin */

async function canAdmin(req) {
  const auth = String(req.headers.authorization || '').trim();
  const m = auth.match(/^(Bearer|token)\s+(\S+)$/i);
  if (!m) return false;
  try {
    const r = await fetch(`https://api.github.com/repos/${REPO}`, {
      headers: { Authorization: `Bearer ${m[2]}`, 'User-Agent': 'instant-production-admin', Accept: 'application/vnd.github+json' },
    });
    if (!r.ok) return false;
    const j = await r.json();
    return Boolean(j.permissions && (j.permissions.push || j.permissions.admin));
  } catch {
    return false;
  }
}

async function adminList(req, res) {
  const privs = await allPrivate();
  const rows = await Promise.all(
    privs.map(async (priv) => {
      const pub = (await readJson(`artists/profiles/${priv.slug}.json`)) || {};
      const { editToken, unsubToken, ...safe } = priv;
      return {
        ...pub,
        ...safe,
        workLinks: safe.workLinks || [],
        social: safe.social || {},
        profileUrl: `${SITE}/artists/${priv.slug}`,
        editUrl: editToken ? `${SITE}/artist-edit?t=${editToken}` : '',
      };
    }),
  );
  rows.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  return send(res, 200, { count: rows.length, artists: rows });
}

async function stats(req, res) {
  const privs = await allPrivate();
  const now = Date.now();
  const day = 864e5;
  const byCategory = Object.fromEntries(CATEGORIES.map((c) => [c, 0]));
  const otherTypes = {};
  const bySource = {};
  const byCity = {};
  const byDay = {};
  const subtypes = Object.fromEntries(CATEGORIES.map((c) => [c, {}]));
  const experience = Object.fromEntries(CATEGORIES.map((c) => [c, { Fresher: 0, Experienced: 0 }]));
  const ist = (t) => new Date(t + 5.5 * 36e5).toISOString().slice(0, 10); // dates in India time
  const weekStart = (t) => { const d = new Date(ist(t)); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d.toISOString().slice(0, 10); }; // Monday
  for (let i = 29; i >= 0; i--) byDay[ist(now - i * day)] = 0;
  const byWeek = {};
  for (let i = 11; i >= 0; i--) byWeek[weekStart(now - i * 7 * day)] = 0;
  const byMonth = {};
  const today = ist(now);
  const thisWeek = weekStart(now);
  const thisMonth = today.slice(0, 7);
  let nToday = 0, nWeek = 0, nMonth = 0;
  let last7 = 0;
  let last30 = 0;
  let subscribed = 0;
  for (const p of privs) {
    const group = CATEGORIES.includes(p.categoryGroup) ? p.categoryGroup : CATEGORIES.includes(p.category) ? p.category : 'Other';
    byCategory[group] += 1;
    if (group === 'Other') otherTypes[p.category || 'Other'] = (otherTypes[p.category || 'Other'] || 0) + 1;
    const det = p.details || {};
    if (det.experience && experience[group][det.experience] !== undefined) experience[group][det.experience] += 1;
    for (const t of [...(det.types || []), ...(det.typesOther ? [`Other: ${det.typesOther}`] : [])]) {
      subtypes[group][t] = (subtypes[group][t] || 0) + 1;
    }
    bySource[p.source || 'direct'] = (bySource[p.source || 'direct'] || 0) + 1;
    const city = (p.city || 'Unknown').trim();
    byCity[city] = (byCity[city] || 0) + 1;
    const t = Date.parse(p.createdAt);
    if (now - t <= 7 * day) last7 += 1;
    if (now - t <= 30 * day) last30 += 1;
    if (t) {
      const d = ist(t);
      const w = weekStart(t);
      if (d in byDay) byDay[d] += 1;
      if (w in byWeek) byWeek[w] += 1;
      byMonth[d.slice(0, 7)] = (byMonth[d.slice(0, 7)] || 0) + 1;
      if (d === today) nToday += 1;
      if (w === thisWeek) nWeek += 1;
      if (d.slice(0, 7) === thisMonth) nMonth += 1;
    }
    if (p.newsletter !== false) subscribed += 1;
  }
  const sorted = (o) => Object.fromEntries(Object.entries(o).sort((a, b) => b[1] - a[1]));
  return send(res, 200, {
    generatedAt: new Date().toISOString(),
    total: privs.length,
    last7,
    last30,
    newsletterSubscribed: subscribed,
    byCategory,
    otherTypes: sorted(otherTypes),
    subtypes: Object.fromEntries(Object.entries(subtypes).map(([k, v]) => [k, sorted(v)])),
    experience,
    bySource: sorted(bySource),
    topCities: Object.fromEntries(Object.entries(sorted(byCity)).slice(0, 10)),
    byDay,
    today: nToday,
    thisWeek: nWeek,
    thisMonth: nMonth,
    byWeek,
    byMonth: Object.fromEntries(Object.entries(byMonth).sort()),
  });
}

async function adminDelete(req, res) {
  const slug = String(req.query.slug || '').toLowerCase();
  if (!SLUG_RE.test(slug)) return send(res, 400, { error: 'Bad slug' });
  const doomed = [];
  const pub = await readJson(`artists/profiles/${slug}.json`);
  if (pub) doomed.push(`artists/profiles/${slug}.json`, ...(pub.photos || []));
  const priv = await findPrivate(slug);
  if (priv) {
    doomed.push(priv.url, emailKey(priv.data.email));
    if (priv.data.editToken) doomed.push(tokenKey(priv.data.editToken));
    if (priv.data.unsubToken) doomed.push(tokenKey(priv.data.unsubToken));
    if (await exists(`artists/mailstate/${slug}.json`)) doomed.push(`artists/mailstate/${slug}.json`);
  }
  if (!doomed.length) return send(res, 404, { error: 'Not found' });
  await del(doomed);
  return send(res, 200, { ok: true, deleted: doomed.length });
}

/* ------------------------------------------------------------- emails */

function shell({ preheader, body, unsubUrl }) {
  return `<!doctype html><html><body style="margin:0;padding:0;background:#f4f4f5">
<span style="display:none;max-height:0;overflow:hidden">${esc(preheader)}</span>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f4f4f5;padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;background:#ffffff;border-radius:16px;overflow:hidden;font-family:Inter,Segoe UI,Arial,sans-serif;color:#18181b">
<tr><td style="background:#050505;padding:20px 28px"><a href="${SITE}" style="color:#f59e0b;font-weight:700;letter-spacing:.2em;font-size:13px;text-decoration:none">INSTANT PRODUCTION</a></td></tr>
<tr><td style="padding:28px">${body}</td></tr>
<tr><td style="padding:0 28px 28px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#050505;border-radius:14px"><tr>
<td style="padding:20px 22px;color:#f5f5f5;font-size:15px;line-height:1.6">
<strong style="color:#f59e0b;font-size:16px">New gigs drop on Instagram first</strong><br>
Casting calls, brand shoots and creator campaigns go up on ${INSTAGRAM_HANDLE} before anywhere else. Follow us so you never miss one.
<div style="margin-top:14px"><a href="${INSTAGRAM}?utm_source=artist-email&amp;utm_medium=email" style="display:inline-block;background:linear-gradient(90deg,#f58529,#dd2a7b,#8134af);color:#ffffff;font-weight:600;text-decoration:none;padding:11px 20px;border-radius:999px">Follow ${INSTAGRAM_HANDLE}</a></div>
</td></tr></table>
</td></tr>
<tr><td style="padding:18px 28px 26px;border-top:1px solid #e4e4e7;font-size:12px;line-height:1.6;color:#71717a">
Instant Production · Sector-69, Noida · <a href="${SITE}" style="color:#71717a">instantproduction.in</a> · <a href="${INSTAGRAM}" style="color:#71717a">Instagram ${INSTAGRAM_HANDLE}</a><br>
You are getting this because you created an artist profile on instantproduction.in.${unsubUrl ? ` <a href="${unsubUrl}" style="color:#71717a">Unsubscribe from the weekly email</a>.` : ''}<br>
To delete your profile, email <a href="mailto:${CONTACT_EMAIL}?subject=Delete%20my%20artist%20profile" style="color:#71717a">${CONTACT_EMAIL}</a> and tell us why.
</td></tr></table></td></tr></table></body></html>`;
}

/* One banner per artist type: public/images/newsletter/{key}-header.jpg (1200x500),
   brand palette (near-black charcoal, amber light). Types not listed here get
   an email without a banner until their art is added. */
const ART = {
  Actor: 'actor',
  'Content Creator': 'content-creator',
  Model: 'model',
  'Anchor / Host': 'anchor-host',
  'Voice-over Artist': 'voice-over',
  'Stand-up Comedian': 'stand-up',
  Dancer: 'dancer',
  Musician: 'musician',
  Other: 'other',
};
const LINES = {
  'Content Creator': 'Your next brand collab could be one post away.',
  Actor: 'Your next role is one audition away.',
  Model: 'Your next campaign is one shoot away.',
  'Anchor / Host': 'Your next stage is one booking away.',
  'Voice-over Artist': 'Your voice could be in the next big ad.',
  Dancer: 'Your next stage is waiting.',
  'Stand-up Comedian': 'Your next set is one booking away.',
  Musician: 'Your next gig is one track away.',
  Other: 'Your next gig is one message away.',
};
const art = (group, slot) => (ART[group] ? `${SITE}/images/newsletter/${ART[group]}-${slot}.jpg` : '');
const banner = (src, alt, radius = 12) =>
  src ? `<img src="${src}" alt="${esc(alt)}" width="544" style="width:100%;max-width:544px;height:auto;border-radius:${radius}px;display:block;border:0">` : '';

const button = (href, label) =>
  `<a href="${href}" style="display:inline-block;background:#f59e0b;color:#000;font-weight:600;text-decoration:none;padding:12px 22px;border-radius:999px">${esc(label)}</a>`;

export function welcomeEmail(p) {
  const first = esc(p.name.split(' ')[0]);
  const edit = `${SITE}/artist-edit?t=${p.editToken}`;
  return {
    subject: 'Your Instant Production artist profile is live',
    html: shell({
      preheader: 'Your profile link, and your private link to edit it.',
      unsubUrl: `${SITE}/api/artists?unsubscribe=${p.unsubToken}`,
      body: `${art(CATEGORIES.includes(p.categoryGroup) ? p.categoryGroup : 'Other', 'header') ? `<div style="margin:0 0 22px">${banner(art(CATEGORIES.includes(p.categoryGroup) ? p.categoryGroup : 'Other', 'header'), 'Welcome to Instant Production')}</div>` : ''}<h1 style="font-size:22px;margin:0 0 12px">Welcome, ${first}.</h1>
<p style="line-height:1.7;margin:0 0 16px">Your artist profile is live. Share it with brands, casting teams and your audience:</p>
<p style="margin:0 0 20px">${button(`${SITE}/artists/${p.slug}`, 'View my profile')}</p>
<p style="line-height:1.7;margin:0 0 8px"><strong>Your private edit link.</strong> Keep this email: anyone with this link can change your profile.</p>
<p style="margin:0 0 20px;word-break:break-all"><a href="${edit}" style="color:#b45309">${edit}</a></p>
<p style="line-height:1.7;margin:0">Every week we will email you new articles from our blog that matter for your work. When a project fits you, our team will call or WhatsApp you on ${esc(p.phone)}.</p>`,
    }),
  };
}

export function editLinkEmail(p) {
  const edit = `${SITE}/artist-edit?t=${p.editToken}`;
  return {
    subject: 'Your link to edit your Instant Production profile',
    html: shell({
      preheader: 'Use this link to update your artist profile.',
      unsubUrl: `${SITE}/api/artists?unsubscribe=${p.unsubToken}`,
      body: `<h1 style="font-size:22px;margin:0 0 12px">Edit your artist profile</h1>
<p style="line-height:1.7;margin:0 0 18px">Someone, hopefully you, asked for the link to edit the Instant Production artist profile for this email address.</p>
<p style="margin:0 0 18px">${button(edit, 'Edit my profile')}</p>
<p style="line-height:1.7;margin:0;color:#52525b;font-size:14px">Did not ask for this? Ignore this email. Nothing changes unless the link is used.</p>`,
    }),
  };
}

/* Words that mark a post as useful for each kind of artist, matched against
   the post's category, tags, keywords and title. "Other" gets every post. */
const CREATOR_WORDS = ['instagram', 'youtube', 'reel', 'shorts', 'creator', 'influencer', 'social', 'content', 'ugc', 'linkedin', 'organic', 'reach', 'hook', 'algorithm', 'audience', 'collab'];
const FIELD_WORDS = {
  'Content Creator': CREATOR_WORDS,
  Actor: ['video', 'film', 'shoot', 'video production', 'casting', 'talent', 'storytelling', 'script', 'commercial', 'acting', 'actor'],
  Model: ['shoot', 'photo', 'product', 'beauty', 'fashion', 'campaign', 'catalog', 'd2c', 'visual', 'model'],
  'Anchor / Host': ['anchor', 'host', 'presenter', 'fintech', 'finance', 'explainer', 'video', 'webinar', 'live', 'talking head'],
  'Voice-over Artist': ['voice', 'audio', 'podcast', 'dubbing', 'narration', 'explainer', 'sound', 'ai video'],
  Dancer: [...CREATOR_WORDS, 'dance', 'music', 'event'],
  'Stand-up Comedian': [...CREATOR_WORDS, 'comedy', 'humour', 'humor', 'event', 'show'],
  Musician: [...CREATOR_WORDS, 'music', 'audio', 'jingle', 'sound', 'song'],
};

function postsFor(group, posts, details) {
  const base = FIELD_WORDS[group];
  if (!base) return posts;
  // The artist's own niche or style words sharpen the match, e.g. a finance creator.
  const own = (details?.types || []).flatMap((t) => t.toLowerCase().split(/[\s/()…,]+/)).filter((w) => w.length > 3);
  const words = [...base, ...own];
  return posts.filter((p) => {
    const hay = [p.category, p.title, ...(p.tags || []), ...(p.keywords || [])].join(' ').toLowerCase();
    return words.some((w) => hay.includes(w));
  });
}

export function newsletterEmail(p, picked, extra) {
  const card = (post) => `<tr><td style="padding:0 0 22px">
<a href="${SITE}/blog/${post.slug}?utm_source=artist-newsletter&amp;utm_medium=email" style="text-decoration:none;color:#18181b">
${post.cover ? `<img src="${SITE}${post.cover}" alt="" width="544" style="width:100%;max-width:544px;border-radius:12px;display:block;margin:0 0 10px">` : ''}
<span style="font-size:11px;letter-spacing:.15em;text-transform:uppercase;color:#b45309">${esc(post.category)}</span><br>
<strong style="font-size:18px;line-height:1.4">${esc(post.title)}</strong></a>
<p style="margin:6px 0 0;line-height:1.6;color:#52525b;font-size:14px">${esc(post.excerpt)}</p></td></tr>`;
  const first = esc(p.name.split(' ')[0]);
  const group = CATEGORIES.includes(p.categoryGroup) ? p.categoryGroup : 'Other';
  const lead = picked.length ? picked : extra;
  const who = group === 'Other' ? 'artists' : `${p.category}s`;
  const topCards = lead.slice(0, 2);
  const restCards = lead.slice(2);
  const header = art(group, 'header');
  return {
    subject: lead.length === 1 ? `This week for ${who}: ${lead[0].title}` : `This week for ${who}: ${lead.length} new reads from Instant Production`,
    html: shell({
      preheader: lead[0].title,
      unsubUrl: `${SITE}/api/artists?unsubscribe=${p.unsubToken}`,
      body: `${header ? `<div style="margin:0 0 22px">${banner(header, `This week for ${who}`)}</div>` : ''}
<p style="font-size:11px;letter-spacing:.2em;text-transform:uppercase;color:#b45309;margin:0 0 6px;font-weight:700">This week for ${esc(who)}</p>
<p style="line-height:1.7;margin:0 0 20px">Hi ${first}, here is what we published this week${picked.length ? ` that matters for ${esc(who)}` : ''}.</p>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0">${topCards.map(card).join('')}</table>
${header ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:4px 0 26px">
<tr><td style="padding:14px 4px 0;text-align:center"><strong style="font-size:17px;color:#18181b">${esc(LINES[group])}</strong><br>
<span style="font-size:14px;color:#52525b">Keep your profile sharp so we can put you forward. <a href="${SITE}/artist-edit?t=${p.editToken}" style="color:#b45309">Update my profile</a></span></td></tr></table>` : ''}
${restCards.length ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0">${restCards.map(card).join('')}</table>` : ''}
${picked.length && extra.length ? `<p style="font-size:13px;color:#71717a;margin:4px 0 12px">Also new on the blog</p><table role="presentation" width="100%" cellspacing="0" cellpadding="0">${extra.map(card).join('')}</table>` : ''}
${header ? '' : `<p style="line-height:1.7;margin:12px 0 0;font-size:14px;color:#52525b">Keep your profile fresh so we can put you forward for the right projects: <a href="${SITE}/artist-edit?t=${p.editToken}" style="color:#b45309">update my profile</a> · <a href="${SITE}/artists/${p.slug}" style="color:#b45309">view my profile</a>.</p>`}`,
    }),
  };
}

async function mailOne(req, res) {
  const kind = String(req.query.mail);
  const email = str(req.query.email, 160).toLowerCase();
  const idx = email ? await readJson(emailKey(email)) : null;
  const priv = idx && SLUG_RE.test(idx.slug) ? await findPrivate(idx.slug) : null;
  if (!priv) return send(res, 200, { send: false, reason: 'no profile for this email' });
  const p = priv.data;

  if (kind === 'edit-link') {
    const state = (await readJson(`artists/mailstate/${p.slug}.json`)) || {};
    if (state.editLinkAt && Date.now() - Date.parse(state.editLinkAt) < 10 * 60 * 1000) {
      return send(res, 200, { send: false, reason: 'edit link sent in the last 10 minutes' });
    }
    await put(`artists/mailstate/${p.slug}.json`, json({ ...state, editLinkAt: new Date().toISOString() }), { ...WRITE, allowOverwrite: true });
    return send(res, 200, { send: true, to: p.email, ...editLinkEmail(p) });
  }
  if (kind === 'welcome') {
    if (Date.now() - Date.parse(p.createdAt) > 24 * 3600 * 1000) return send(res, 200, { send: false, reason: 'not a new sign-up' });
    return send(res, 200, { send: true, to: p.email, ...welcomeEmail(p) });
  }
  return send(res, 400, { error: 'Unknown mail kind' });
}

async function newsletter(req, res) {
  const days = Math.min(Math.max(parseInt(req.query.days || '7', 10) || 7, 1), 31);
  const since = new Date(Date.now() - days * 864e5).toISOString().slice(0, 10);
  let feed = [];
  try {
    const r = await fetch(`${SITE}/blog-feed.json`, { cache: 'no-store' });
    feed = r.ok ? await r.json() : [];
  } catch {
    feed = [];
  }
  const fresh = feed.filter((p) => p.publishAt >= since).sort((a, b) => (a.publishAt < b.publishAt ? 1 : -1));
  if (!fresh.length) return send(res, 200, { posts: 0, count: 0, emails: [], note: `No posts published since ${since}.` });

  const privs = (await allPrivate()).filter((p) => p.newsletter !== false && p.email && p.unsubToken);
  const only = str(req.query.to, 160).toLowerCase();
  const emails = privs
    .filter((p) => !only || p.email === only)
    .map((p) => {
      const group = CATEGORIES.includes(p.categoryGroup) ? p.categoryGroup : 'Other';
      const picked = postsFor(group, fresh, p.details).slice(0, 5);
      const extra = fresh.filter((x) => !picked.includes(x)).slice(0, picked.length ? 2 : 3);
      return { to: p.email, category: group, matched: picked.length, ...newsletterEmail(p, picked, extra) };
    });
  return send(res, 200, { posts: fresh.length, since, count: emails.length, emails });
}

/* ----------------------------------------------------------- handler */

export default async function handler(req, res) {
  try {
    const q = req.query;
    if (req.method === 'POST' && q.action === 'upload') return await uploadHandshake(req, res);
    if (req.method === 'POST' && q.action === 'signup') return await signup(req, res);
    if (req.method === 'POST' && q.action === 'update') return await update(req, res);
    if (req.method === 'POST' && q.action === 'edit-link') return await requestEditLink(req, res);
    if (req.method === 'POST' && q.action === 'book') return await book(req, res);
    if (req.method === 'GET' && q.unsubscribe) return await unsubscribe(req, res);
    if (req.method === 'GET' && q.edit) return await getForEdit(req, res);

    if (q.admin || q.stats || q.mail || q.newsletter || q.bookings) {
      if (!(await canAdmin(req))) return send(res, 401, { error: 'Sign in to /admin first.' });
      if (req.method === 'GET' && q.stats) return await stats(req, res);
      if (req.method === 'GET' && q.bookings) return await bookings(req, res);
      if (req.method === 'GET' && q.mail) return await mailOne(req, res);
      if (req.method === 'GET' && q.newsletter) return await newsletter(req, res);
      if (req.method === 'GET' && q.admin) return await adminList(req, res);
      if (req.method === 'DELETE' && q.admin) return await adminDelete(req, res);
    }

    if (req.method === 'GET' && q.slug) return await getProfile(req, res);
    return send(res, 405, { error: 'Method not allowed' });
  } catch (e) {
    console.error('artists api error', e);
    if (e.storage) return send(res, 503, { error: 'Vercel has blocked the website file storage, so artist records cannot be read right now. Nothing is deleted. See Vercel → Storage → Blob for the reason (usually the free plan limit).' });
    return send(res, 500, { error: 'Something went wrong. Please try again.' });
  }
}
