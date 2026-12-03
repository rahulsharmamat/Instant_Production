/**
 * /api/artists: artist sign-up, public profiles and the admin list.
 *
 *   POST ?action=upload   Vercel Blob presigned-upload handshake for photos and
 *                         the intro video. The browser uploads straight to Blob;
 *                         nothing large passes through this function.
 *   POST ?action=signup   JSON body. Validates every required field, then writes
 *                         the profile. Returns {slug, url}.
 *   GET  ?slug=...        The public profile. Never includes email or phone.
 *   DELETE ?admin=1&slug= Removes a profile, its contact record and its media
 *                         (for removal requests). Same auth as the admin list.
 *   GET  ?admin=1         Every sign-up WITH contact details. Needs
 *                         Authorization: Bearer <GitHub token> for an account
 *                         that can push to the site repo (the /admin sign-in).
 *
 * STORAGE: the project's Vercel Blob store (BLOB_STORE_ID, authenticated with
 * Vercel OIDC, so no token lives anywhere). Layout:
 *   artists/media/...                  photos and videos (public URLs)
 *   artists/profiles/{slug}.json       public profile
 *   artists/private/{slug}-{random}.json   contact details + consent record.
 *        The random part is 32 hex chars and is never sent to a browser; only
 *        this function, listing the folder with its own credential, can find it.
 *   artists/emails/{hmac}.json         one-account-per-email guard
 */

import crypto from 'node:crypto';
import { put, head, list, del } from '@vercel/blob';
import { handleUploadPresigned } from '@vercel/blob/client';
import { issueSignedToken } from '@vercel/blob';

const REPO = 'rahulsharmamat/Instant_Production';
const SITE = 'https://instantproduction.in';

export const CATEGORIES = [
  'Content Creator',
  'Actor',
  'Model',
  'Anchor / Host',
  'Voice-over Artist',
  'Other',
];

const SOCIAL_KEYS = ['instagram', 'youtube', 'linkedin', 'x', 'facebook', 'other'];
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const VIDEO_TYPES = ['video/mp4', 'video/quicktime', 'video/webm'];
const MAX_PHOTO = 10 * 1024 * 1024;
const MAX_VIDEO = 200 * 1024 * 1024;
const RESERVED = new Set(['join', 'signup', 'sign-up', 'admin', 'api', 'new']);

/* ------------------------------------------------------------ helpers */

function send(res, status, body) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.status(status).json(body);
}

const str = (v, max = 200) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').slice(0, max) : '');
const text = (v, max = 2000) =>
  typeof v === 'string' ? v.replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, max) : '';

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

/* Media must be a file this flow uploaded into our own store. */
function ownMedia(url, kind) {
  if (typeof url !== 'string') return false;
  try {
    const u = new URL(url);
    return (
      u.protocol === 'https:' &&
      /\.public\.blob\.vercel-storage\.com$/.test(u.hostname) &&
      u.pathname.startsWith(`/artists/media/${kind}/`)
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

function emailKey(email) {
  const secret = process.env.BLOB_STORE_ID || 'instant-production';
  return crypto.createHmac('sha256', secret).update(email.toLowerCase()).digest('hex').slice(0, 40);
}

async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') return JSON.parse(req.body || '{}');
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) : {};
}

/* -------------------------------------------------------- validation */

function validate(b) {
  const errors = {};
  const out = {};

  out.category = CATEGORIES.includes(b.category) ? b.category : '';
  if (!out.category) errors.category = 'Choose what kind of artist you are.';
  out.categoryOther = out.category === 'Other' ? str(b.categoryOther, 60) : '';
  if (out.category === 'Other' && !out.categoryOther) errors.categoryOther = 'Tell us what you do.';

  out.firstName = str(b.firstName, 60);
  out.lastName = str(b.lastName, 60);
  if (!out.firstName) errors.firstName = 'First name is required.';
  if (!out.lastName) errors.lastName = 'Last name is required.';
  out.stageName = str(b.stageName, 80);

  out.email = str(b.email, 160).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(out.email)) errors.email = 'Enter a valid email address.';

  const phoneDigits = String(b.phone || '').replace(/[^\d+]/g, '');
  const digits = phoneDigits.replace(/\D/g, '');
  out.phone = phoneDigits.startsWith('+') ? `+${digits}` : digits.length === 10 ? `+91${digits}` : `+${digits}`;
  if (digits.length < 10 || digits.length > 15) errors.phone = 'Enter a valid mobile number with country code.';

  out.city = str(b.city, 80);
  if (!out.city) errors.city = 'City is required.';

  out.about = text(b.about, 1500);
  if (out.about.length < 50) errors.about = 'Write at least 50 characters about yourself.';

  const photos = Array.isArray(b.photos) ? b.photos.filter((u) => ownMedia(u, 'photo')) : [];
  out.photos = [...new Set(photos)].slice(0, 6);
  if (out.photos.length < 1) errors.photos = 'Upload at least one profile photo.';

  const links = (Array.isArray(b.workLinks) ? b.workLinks : []).map(httpUrl).filter((x) => x !== '');
  if (links.some((x) => x === null)) errors.workLinks = 'One of your work links is not a valid web address.';
  out.workLinks = [...new Set(links.filter(Boolean))].slice(0, 8);
  if (out.workLinks.length < 1 && !errors.workLinks) errors.workLinks = 'Add at least one link to your work.';

  // Optional: intro video, as an upload or a link.
  out.introVideo = ownMedia(b.introVideo, 'video') ? b.introVideo : '';
  const vlink = httpUrl(b.introVideoLink);
  if (vlink === null) errors.introVideoLink = 'The intro video link is not a valid web address.';
  out.introVideoLink = vlink || '';

  // Optional: social profiles.
  out.social = {};
  const social = b.social && typeof b.social === 'object' ? b.social : {};
  for (const k of SOCIAL_KEYS) {
    const v = httpUrl(social[k]);
    if (v === null) errors[`social.${k}`] = 'Not a valid web address.';
    else if (v) out.social[k] = v;
  }

  out.languages = str(b.languages, 160);
  out.skills = str(b.skills, 300);

  if (b.consent !== true) errors.consent = 'You need to give consent to create a profile.';

  return { data: out, errors };
}

/* ----------------------------------------------------------- actions */

async function uploadHandshake(req, res) {
  const body = await readBody(req);
  try {
    const json = await handleUploadPresigned({
      body,
      request: req,
      getSignedToken: async (pathname, clientPayload) => {
        const kind = clientPayload === 'video' ? 'video' : 'photo';
        if (!pathname.startsWith(`artists/media/${kind}/`) || pathname.includes('..')) {
          throw new Error('Invalid upload path');
        }
        const allowedContentTypes = kind === 'video' ? VIDEO_TYPES : IMAGE_TYPES;
        const maximumSizeInBytes = kind === 'video' ? MAX_VIDEO : MAX_PHOTO;
        const validUntil = Date.now() + 30 * 60 * 1000;
        const token = await issueSignedToken({
          pathname,
          operations: ['put'],
          allowedContentTypes,
          maximumSizeInBytes,
          validUntil,
        });
        return {
          token,
          urlOptions: { allowedContentTypes, maximumSizeInBytes, addRandomSuffix: true, validUntil },
        };
      },
    });
    return send(res, 200, json);
  } catch (e) {
    return send(res, 400, { error: e.message || 'Upload could not start' });
  }
}

async function signup(req, res) {
  let body;
  try {
    body = await readBody(req);
  } catch {
    return send(res, 400, { error: 'Bad request' });
  }

  // Bots fill every field; people never see this one.
  if (body.website) return send(res, 200, { ok: true, slug: '', url: SITE });

  const { data, errors } = validate(body);
  if (Object.keys(errors).length) return send(res, 422, { error: 'Please fix the highlighted fields.', errors });

  const ekey = `artists/emails/${emailKey(data.email)}.json`;
  if (await exists(ekey)) {
    return send(res, 409, {
      error: 'This email already has an artist profile. Contact us to update it.',
      errors: { email: 'Already registered.' },
    });
  }

  const now = new Date().toISOString();
  const base = slugify(data.firstName, data.lastName);
  let slug = RESERVED.has(base) ? `${base}-artist` : base;
  for (let i = 0; i < 6 && (await exists(`artists/profiles/${slug}.json`)); i++) {
    slug = `${base}-${crypto.randomBytes(2).toString('hex')}`;
  }

  const profile = {
    slug,
    name: `${data.firstName} ${data.lastName}`,
    firstName: data.firstName,
    lastName: data.lastName,
    stageName: data.stageName,
    category: data.category === 'Other' ? data.categoryOther : data.category,
    city: data.city,
    about: data.about,
    photos: data.photos,
    introVideo: data.introVideo,
    introVideoLink: data.introVideoLink,
    workLinks: data.workLinks,
    social: data.social,
    languages: data.languages,
    skills: data.skills,
    createdAt: now,
  };

  const ua = str(req.headers['user-agent'], 200);
  const ip = str(String(req.headers['x-forwarded-for'] || '').split(',')[0], 60);
  const privateRecord = {
    slug,
    name: profile.name,
    email: data.email,
    phone: data.phone,
    category: profile.category,
    city: data.city,
    consent: {
      given: true,
      at: now,
      text: body.consentText ? text(body.consentText, 1200) : '',
      ip,
      userAgent: ua,
    },
    createdAt: now,
  };

  const json = (o) => JSON.stringify(o, null, 2);
  const opts = { access: 'public', contentType: 'application/json', addRandomSuffix: false, allowOverwrite: false };

  try {
    await put(`artists/profiles/${slug}.json`, json(profile), { ...opts, cacheControlMaxAge: 60 });
    await put(`artists/private/${slug}-${crypto.randomBytes(16).toString('hex')}.json`, json(privateRecord), opts);
    await put(ekey, json({ slug, at: now }), opts);
  } catch (e) {
    console.error('artist signup failed', e);
    return send(res, 500, { error: 'We could not save your profile. Please try again in a minute.' });
  }

  return send(res, 201, { ok: true, slug, url: `${SITE}/artists/${slug}` });
}

async function getProfile(req, res) {
  const slug = String(req.query.slug || '').toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{0,80}$/.test(slug)) return send(res, 404, { error: 'Not found' });
  const p = await readJson(`artists/profiles/${slug}.json`);
  if (!p || p.hidden) return send(res, 404, { error: 'Not found' });
  res.setHeader('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=300');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  return res.status(200).json(p);
}

async function canAdmin(req) {
  const auth = String(req.headers.authorization || '');
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (!token) return false;
  try {
    const r = await fetch(`https://api.github.com/repos/${REPO}`, {
      headers: { Authorization: `Bearer ${token}`, 'User-Agent': 'instant-production-admin', Accept: 'application/vnd.github+json' },
    });
    if (!r.ok) return false;
    const j = await r.json();
    return Boolean(j.permissions && (j.permissions.push || j.permissions.admin));
  } catch {
    return false;
  }
}

async function adminList(req, res) {
  if (!(await canAdmin(req))) return send(res, 401, { error: 'Sign in to /admin first.' });
  const blobs = [];
  let cursor;
  do {
    const page = await list({ prefix: 'artists/private/', cursor, limit: 1000 });
    blobs.push(...page.blobs);
    cursor = page.hasMore ? page.cursor : undefined;
  } while (cursor);

  const rows = await Promise.all(
    blobs.map(async (b) => {
      try {
        const r = await fetch(b.url, { cache: 'no-store' });
        const priv = await r.json();
        const pub = (await readJson(`artists/profiles/${priv.slug}.json`)) || {};
        return { ...pub, ...priv, profileUrl: `${SITE}/artists/${priv.slug}` };
      } catch {
        return null;
      }
    }),
  );
  const artists = rows.filter(Boolean).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  return send(res, 200, { count: artists.length, artists });
}

async function adminDelete(req, res) {
  if (!(await canAdmin(req))) return send(res, 401, { error: 'Sign in to /admin first.' });
  const slug = String(req.query.slug || '').toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{0,80}$/.test(slug)) return send(res, 400, { error: 'Bad slug' });
  const doomed = [];
  const pub = await readJson(`artists/profiles/${slug}.json`);
  if (pub) {
    doomed.push(`artists/profiles/${slug}.json`, ...(pub.photos || []));
    if (pub.introVideo) doomed.push(pub.introVideo);
  }
  const page = await list({ prefix: `artists/private/${slug}-` });
  for (const b of page.blobs) {
    if (!/^artists\/private\/[a-z0-9-]+-[0-9a-f]{32}\.json$/.test(b.pathname)) continue;
    if (b.pathname.slice(`artists/private/${slug}-`.length).includes('-')) continue; // a longer slug
    try {
      const priv = await (await fetch(b.url, { cache: 'no-store' })).json();
      if (priv.email) doomed.push(`artists/emails/${emailKey(priv.email)}.json`);
    } catch { /* still delete the record */ }
    doomed.push(b.url);
  }
  if (!doomed.length) return send(res, 404, { error: 'Not found' });
  await del(doomed);
  return send(res, 200, { ok: true, deleted: doomed.length });
}

/* ----------------------------------------------------------- handler */

export default async function handler(req, res) {
  try {
    if (req.method === 'POST' && req.query.action === 'upload') return await uploadHandshake(req, res);
    if (req.method === 'POST' && req.query.action === 'signup') return await signup(req, res);
    if (req.method === 'GET' && req.query.admin) return await adminList(req, res);
    if (req.method === 'DELETE' && req.query.admin) return await adminDelete(req, res);
    if (req.method === 'GET' && req.query.slug) return await getProfile(req, res);
    return send(res, 405, { error: 'Method not allowed' });
  } catch (e) {
    console.error('artists api error', e);
    return send(res, 500, { error: 'Something went wrong. Please try again.' });
  }
}
