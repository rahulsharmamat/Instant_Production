import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { FiCheckCircle, FiImage, FiLink, FiPlus, FiX } from 'react-icons/fi';
import { FaYoutube, FaGoogleDrive, FaInstagram } from 'react-icons/fa6';
import PageHero from '../components/PageHero';
import ShareProfile from '../components/ShareProfile';
import { useSeo } from '../lib/seo';
import { ARTIST_TYPES, CATEGORIES, EXPERIENCE, LANGUAGES, checkDetails } from '../data/artistFields';

const SOCIALS = [
  { key: 'instagram', label: 'Instagram', ph: 'instagram.com/yourhandle' },
  { key: 'youtube', label: 'YouTube', ph: 'youtube.com/@yourchannel' },
  { key: 'linkedin', label: 'LinkedIn', ph: 'linkedin.com/in/yourname' },
  { key: 'x', label: 'X (Twitter)', ph: 'x.com/yourhandle' },
  { key: 'facebook', label: 'Facebook', ph: 'facebook.com/yourpage' },
  { key: 'other', label: 'Other (Moj, Josh, website…)', ph: 'https://' },
];
const MAX_PHOTOS = 6;
const MAX_PHOTO_MB = 10;
const CONTACT_EMAIL = 'instantproduction.in@gmail.com';

const CONSENT_TEXT =
  'I confirm the details, photos and videos I have submitted are mine and accurate, and that I am 18 or older (or the parent/guardian of the artist). ' +
  'I give Instant Production consent to store and use them to publish my artist profile on instantproduction.in, to share my profile with brands, ' +
  'clients and production partners to get me work, and to contact me by phone call, WhatsApp, SMS or email about work opportunities, ' +
  'including a weekly email with new Instant Production articles relevant to my field (I can unsubscribe from that email at any time). ' +
  'I can edit my profile at any time, and can ask for it to be deleted by emailing Instant Production with my reason.';

function videoHost(link) {
  try {
    const h = new URL(/^https?:\/\//i.test(link) ? link : `https://${link}`).hostname.replace(/^(www|m)\./, '');
    if (h === 'youtube.com' || h === 'youtu.be') return 'youtube';
    if (h === 'drive.google.com') return 'drive';
  } catch {
    /* not a URL */
  }
  return null;
}

const input =
  'w-full rounded-xl border border-white/10 bg-white/[0.04] px-4 py-3 text-[15px] text-white placeholder:text-zinc-600 outline-none transition focus:border-brand/70 focus:bg-white/[0.06]';
const labelCls = 'mb-1.5 block text-sm font-medium text-zinc-200';

function Req() {
  return <span className="text-brand" aria-hidden="true"> *</span>;
}
function Opt() {
  return <span className="ml-1 text-xs font-normal text-zinc-500">(optional)</span>;
}
function Err({ msg }) {
  return msg ? <p role="alert" className="mt-1.5 text-sm text-red-400">{msg}</p> : null;
}

/* Phone photos are often 5-10 MB. Shrink to 1600px on the long side as JPEG
   before upload: plenty for a profile, and it keeps the Blob store (1 GB on
   the current plan) from filling up. Falls back to the original on any error. */
async function shrinkPhoto(file) {
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((res) => canvas.toBlob(res, 'image/jpeg', 0.85));
    if (!blob || blob.size >= file.size) return file;
    return new File([blob], file.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' });
  } catch {
    return file;
  }
}

async function uploadPhoto(file, onProgress) {
  file = await shrinkPhoto(file);
  const { uploadPresigned } = await import('@vercel/blob/client');
  const ext = (file.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '');
  const res = await uploadPresigned(`artists/media/photo/photo.${ext}`, file, {
    access: 'public',
    handleUploadUrl: '/api/artists?action=upload',
    clientPayload: 'photo',
    contentType: file.type,
    onUploadProgress: ({ percentage }) => onProgress && onProgress(percentage),
  });
  return res.url;
}

function Chips({ options, value, onToggle, multi = true, label }) {
  return (
    <div className="flex flex-wrap gap-2" role={multi ? 'group' : 'radiogroup'} aria-label={label}>
      {options.map((o) => {
        const on = multi ? value.includes(o) : value === o;
        return (
          <button key={o} type="button" role={multi ? 'checkbox' : 'radio'} aria-checked={on} onClick={() => onToggle(o)}
            className={`min-h-[40px] rounded-full border px-3.5 text-sm transition ${
              on ? 'border-brand bg-brand/15 font-medium text-brand-300' : 'border-white/10 text-zinc-300 hover:border-white/30 hover:text-white'}`}>
            {o}
          </button>
        );
      })}
    </div>
  );
}

/* The follow-up questions for the chosen artist type. All are required. */
function TypeDetails({ category, details, setDetails, errors, errAttr }) {
  const spec = ARTIST_TYPES[category];
  if (!spec) return null;
  const toggle = (key) => (v) =>
    setDetails((d) => ({ ...d, [key]: d[key].includes(v) ? d[key].filter((x) => x !== v) : [...d[key], v] }));
  return (
    <div className="space-y-5 rounded-xl border border-brand/20 bg-brand/[0.04] p-4 sm:p-5">
      <div {...errAttr('details.experience')}>
        <span className={labelCls}>Experience<Req /></span>
        <Chips multi={false} label="Experience" options={EXPERIENCE} value={details.experience}
          onToggle={(v) => setDetails((d) => ({ ...d, experience: v }))} />
        <Err msg={errors['details.experience']} />
      </div>

      {spec.types.length > 0 && (
        <div {...errAttr('details.types')}>
          <span className={labelCls}>{spec.typesLabel}<Req /></span>
          <p className="mb-2 text-xs text-zinc-500">{spec.typesHint}</p>
          <Chips label={spec.typesLabel} options={spec.types} value={details.types} onToggle={toggle('types')} />
          <input className={`${input} mt-3`} value={details.typesOther} maxLength={80}
            onChange={(e) => setDetails((d) => ({ ...d, typesOther: e.target.value }))}
            placeholder="Something else? Type it here" aria-label={`${spec.typesLabel}, other`} />
          <Err msg={errors['details.types']} />
        </div>
      )}

      {spec.languages && (
        <div {...errAttr('details.languages')}>
          <span className={labelCls}>{spec.languagesLabel}<Req /></span>
          <Chips label={spec.languagesLabel} options={LANGUAGES} value={details.languages} onToggle={toggle('languages')} />
          <input className={`${input} mt-3`} value={details.languagesOther} maxLength={80}
            onChange={(e) => setDetails((d) => ({ ...d, languagesOther: e.target.value }))}
            placeholder="Another language? Type it here" aria-label={`${spec.languagesLabel}, other`} />
          <Err msg={errors['details.languages']} />
        </div>
      )}
    </div>
  );
}

/* Asks for the edit link by email when the artist has no (valid) link. */
function EditLinkRequest({ message }) {
  const [email, setEmail] = useState('');
  const [state, setState] = useState('idle');
  const submit = async (e) => {
    e.preventDefault();
    if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(email.trim())) return;
    setState('sending');
    await fetch('/api/artists?action=edit-link', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: email.trim() }),
    }).catch(() => {});
    setState('sent');
  };
  return (
    <section className="px-4 pb-24 pt-32 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-xl rounded-panel border border-white/10 bg-white/[0.04] p-8 sm:p-10">
        <h1 className="text-2xl font-semibold text-white">Edit your artist profile</h1>
        <p className="mt-3 text-zinc-400">
          {message || 'Enter the email you signed up with and we will email you a private link to edit your profile.'}
        </p>
        {state === 'sent' ? (
          <p className="mt-6 rounded-xl bg-brand/10 p-4 text-sm text-brand-300">
            If that email has an artist profile, the edit link is on its way. Check your inbox and spam folder in a few minutes.
          </p>
        ) : (
          <form onSubmit={submit} className="mt-6 flex flex-col gap-3 sm:flex-row">
            <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} className={input}
              placeholder="you@example.com" aria-label="Email address" autoComplete="email" />
            <button type="submit" disabled={state === 'sending'}
              className="min-h-[48px] shrink-0 rounded-full bg-brand px-6 font-semibold text-black disabled:opacity-60">
              {state === 'sending' ? 'Sending…' : 'Email me the link'}
            </button>
          </form>
        )}
        <p className="mt-6 text-sm text-zinc-500">
          Want your profile deleted? Email <a className="text-brand" href={`mailto:${CONTACT_EMAIL}?subject=Delete%20my%20artist%20profile`}>{CONTACT_EMAIL}</a> from
          the address you signed up with and tell us why.
        </p>
        <p className="mt-3 text-sm text-zinc-500">No profile yet? <Link to="/artist-signup" className="text-brand">Create one</Link>.</p>
      </div>
    </section>
  );
}

export function ArtistEdit() {
  const [params] = useSearchParams();
  const token = params.get('t') || '';
  const [state, setState] = useState(token ? 'loading' : 'nolink');
  const [profile, setProfile] = useState(null);

  useSeo({ title: 'Edit your artist profile', path: '/artist-edit' });

  useEffect(() => {
    if (!token) return;
    fetch(`/api/artists?edit=${encodeURIComponent(token)}`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((j) => { setProfile(j); setState('ok'); })
      .catch(() => setState('bad'));
  }, [token]);

  if (state === 'nolink') return <EditLinkRequest />;
  if (state === 'bad') return <EditLinkRequest message="This edit link is not valid any more. Enter your email and we will send you a new one." />;
  if (state === 'loading') return <div className="flex min-h-[70vh] items-center justify-center pt-24 text-zinc-500">Loading your profile…</div>;
  return <ArtistForm mode="edit" token={token} initial={profile} />;
}

export default function ArtistSignup() {
  useSeo({
    title: 'Join as an Artist',
    description:
      'Content creators, actors, models, anchors and voice artists: create your free artist profile with Instant Production and get considered for brand campaigns, shoots and AI video work.',
    path: '/artist-signup',
  });
  return <ArtistForm mode="signup" />;
}

function ArtistForm({ mode, token, initial }) {
  const editing = mode === 'edit';
  const [f, setF] = useState(() => ({
    category: initial?.categoryGroup || initial?.category || '',
    categoryOther: initial?.categoryOther || '',
    firstName: initial?.firstName || '', lastName: initial?.lastName || '', stageName: initial?.stageName || '',
    email: initial?.email || '', phone: initial?.phone || '', city: initial?.city || '', about: initial?.about || '',
    languages: initial?.languages || '', skills: initial?.skills || '', introVideoLink: initial?.introVideoLink || '', website: '',
  }));
  const [details, setDetails] = useState(() => ({
    experience: initial?.details?.experience || '',
    types: initial?.details?.types || [],
    typesOther: initial?.details?.typesOther || '',
    languages: initial?.details?.languages || [],
    languagesOther: initial?.details?.languagesOther || '',
  }));
  const [videoSource, setVideoSource] = useState(() => videoHost(initial?.introVideoLink || '') || 'youtube');
  const [workLinks, setWorkLinks] = useState(initial?.workLinks?.length ? initial.workLinks : ['']);
  const [social, setSocial] = useState(initial?.social || {});
  const [photos, setPhotos] = useState(() => (initial?.photos || []).map((url, i) => ({ id: `p${i}`, preview: url, url }))); // {id, preview, url, progress, error}
  const [consent, setConsent] = useState(false);
  const [newsletter, setNewsletter] = useState(initial ? initial.newsletter !== false : true);
  const [errors, setErrors] = useState({});
  const [status, setStatus] = useState({ state: 'idle' });
  const formRef = useRef(null);

  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.value }));

  const addPhotos = (files) => {
    const room = MAX_PHOTOS - photos.length;
    [...files].slice(0, room).forEach((file) => {
      const id = Math.random().toString(36).slice(2);
      const preview = URL.createObjectURL(file);
      if (!/^image\/(jpeg|png|webp)$/.test(file.type)) {
        setPhotos((p) => [...p, { id, preview, error: 'Use a JPG, PNG or WebP photo.' }]);
        return;
      }
      if (file.size > MAX_PHOTO_MB * 1024 * 1024) {
        setPhotos((p) => [...p, { id, preview, error: `Photo is over ${MAX_PHOTO_MB} MB.` }]);
        return;
      }
      setPhotos((p) => [...p, { id, preview, progress: 0 }]);
      uploadPhoto(file, (pc) => setPhotos((p) => p.map((x) => (x.id === id ? { ...x, progress: pc } : x))))
        .then((url) => setPhotos((p) => p.map((x) => (x.id === id ? { ...x, url, progress: 100 } : x))))
        .catch(() => setPhotos((p) => p.map((x) => (x.id === id ? { ...x, error: 'Upload failed. Remove and try again.' } : x))));
    });
  };

  const makeMain = (id) => setPhotos((ps) => [...ps.filter((x) => x.id === id), ...ps.filter((x) => x.id !== id)]);
  const uploading = photos.some((p) => !p.url && !p.error);

  const clientCheck = () => {
    const e = {};
    if (!f.category) e.category = 'Choose what kind of artist you are.';
    if (f.category === 'Other' && !f.categoryOther.trim()) e.categoryOther = 'Tell us what you do.';
    if (f.category) Object.assign(e, checkDetails(f.category, details).errors);
    if (!f.firstName.trim()) e.firstName = 'First name is required.';
    if (!f.lastName.trim()) e.lastName = 'Last name is required.';
    if (!editing && !/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(f.email.trim())) e.email = 'Enter a valid email address.';
    const d = f.phone.replace(/\D/g, '');
    if (d.length < 10 || d.length > 15) e.phone = 'Enter a valid mobile number with country code.';
    if (!f.city.trim()) e.city = 'City is required.';
    if (f.about.trim().length < 50) e.about = 'Write at least 50 characters about yourself.';
    if (!photos.some((p) => p.url)) e.photos = 'Upload at least one profile photo.';
    if (!workLinks.some((l) => l.trim())) e.workLinks = 'Add at least one link to your work.';
    if (f.introVideoLink.trim() && !videoHost(f.introVideoLink.trim())) e.introVideoLink = 'Use a YouTube or Google Drive link.';
    if (!editing && !consent) e.consent = 'You need to give consent to create a profile.';
    return e;
  };

  const submit = async (ev) => {
    ev.preventDefault();
    if (uploading) {
      setStatus({ state: 'error', message: 'Wait for your photos to finish uploading.' });
      return;
    }
    const e = clientCheck();
    setErrors(e);
    if (Object.keys(e).length) {
      setStatus({ state: 'error', message: 'Please fill in the highlighted fields.' });
      formRef.current?.querySelector('[data-err="true"]')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    setStatus({ state: 'sending' });
    const payload = {
      ...f,
      workLinks,
      social,
      details,
      photos: photos.filter((p) => p.url).map((p) => p.url),
    };
    let url = '/api/artists?action=signup';
    if (editing) {
      url = '/api/artists?action=update';
      Object.assign(payload, { token, newsletter });
    } else {
      let utm = '';
      try { utm = new URLSearchParams(window.location.search).get('utm_source') || sessionStorage.getItem('ip_utm') || ''; } catch { /* ignore */ }
      Object.assign(payload, { consent, consentText: CONSENT_TEXT, utmSource: utm, referrer: document.referrer });
    }
    try {
      const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) {
        setErrors(j.errors || {});
        setStatus({ state: 'error', message: j.error || 'Something went wrong. Please try again.' });
        return;
      }
      setStatus({ state: 'done', slug: j.slug, url: j.url, editUrl: j.editUrl });
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch {
      setStatus({ state: 'error', message: 'Network problem. Check your connection and try again.' });
    }
  };

  if (status.state === 'done') {
    const name = f.stageName || `${f.firstName} ${f.lastName}`;
    return (
      <section className="px-4 pb-24 pt-32 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-2xl rounded-panel border border-white/10 bg-white/[0.04] p-8 text-center sm:p-12">
          <FiCheckCircle className="mx-auto text-5xl text-brand" aria-hidden="true" />
          <h1 className="mt-5 text-3xl font-semibold text-white">{editing ? 'Your changes are saved' : 'Your artist profile is live'}</h1>
          <p className="mx-auto mt-3 max-w-md text-zinc-400">
            {editing
              ? 'Your public profile shows the new details within a minute.'
              : `Thanks, ${f.firstName}. Our team will be in touch on ${f.phone} or ${f.email} when a project fits you. Share your profile so brands can find you.`}
          </p>
          {status.slug && (
            <>
              <div className="mt-8 flex justify-center">
                <ShareProfile url={status.url} title={`${name} on Instant Production`} text="Check out my artist profile on Instant Production" />
              </div>
              <Link to={`/artists/${status.slug}`}
                className="mt-6 inline-flex min-h-[44px] items-center rounded-full border border-brand/60 px-6 text-sm font-semibold text-brand transition hover:bg-brand hover:text-black">
                View my profile
              </Link>
            </>
          )}
          <a href="https://www.instagram.com/instantproduction.in?utm_source=artist-signup" target="_blank" rel="noopener noreferrer"
            className="mt-8 flex items-center gap-4 rounded-xl border border-white/10 bg-gradient-to-r from-[#f58529]/15 via-[#dd2a7b]/15 to-[#8134af]/15 p-4 text-left transition hover:border-white/30">
            <FaInstagram className="shrink-0 text-3xl text-[#dd2a7b]" aria-hidden="true" />
            <span>
              <span className="block font-semibold text-white">Follow @instantproduction.in for new gigs</span>
              <span className="block text-sm text-zinc-400">Casting calls, brand shoots and creator campaigns go up on our Instagram first.</span>
            </span>
          </a>
          {status.editUrl && (
            <div className="mt-8 rounded-xl border border-white/10 bg-black/30 p-4 text-left">
              <p className="text-sm font-medium text-white">Your private edit link</p>
              <p className="mt-1 text-xs text-zinc-400">Bookmark it. We have also emailed it to you. Anyone with this link can change your profile.</p>
              <a href={status.editUrl} className="mt-2 block break-all text-sm text-brand">{status.editUrl}</a>
            </div>
          )}
        </div>
      </section>
    );
  }

  const errAttr = (k) => ({ 'data-err': errors[k] ? 'true' : undefined, 'aria-invalid': errors[k] ? true : undefined });

  return (
    <>
      {editing ? (
        <PageHero eyebrow="For artists" title="Edit your artist profile."
          intro="Update your photos, links and details. Changes show on your public profile within a minute."
          crumbs={[{ label: 'Edit artist profile' }]} />
      ) : (
        <PageHero
          eyebrow="For artists"
          title="Create your artist profile."
          intro="Content creators, actors, models, anchors and voice artists: join the Instant Production network. We match artists to brand films, AI video campaigns, shoots and creator programmes for clients across fintech, healthcare, beauty and D2C."
          crumbs={[{ label: 'Join as an Artist' }]}
        />
      )}

      <section className="px-4 pb-24 sm:px-6 lg:px-8">
        <form ref={formRef} onSubmit={submit} noValidate
          className="mx-auto max-w-3xl space-y-10 rounded-panel border border-white/10 bg-white/[0.03] p-5 sm:p-10">
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-zinc-400">
            <p>Fields marked <span className="text-brand">*</span> are required.</p>
            {!editing && <Link to="/artist-edit" className="text-brand hover:text-brand-300">Already signed up? Edit my profile</Link>}
          </div>

          <input type="text" name="website" value={f.website} onChange={set('website')} tabIndex={-1}
            autoComplete="off" aria-hidden="true" className="hidden" />

          <fieldset className="space-y-5">
            <legend className="mb-4 text-xs font-semibold uppercase tracking-[0.28em] text-brand">1 · About you</legend>

            <div {...errAttr('category')}>
              <span className={labelCls}>I am a<Req /></span>
              <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Artist type">
                {CATEGORIES.map((c) => (
                  <button key={c} type="button" role="radio" aria-checked={f.category === c}
                    onClick={() => {
                      if (c !== f.category) setDetails((d) => ({ ...d, types: [], typesOther: '', languages: d.languages, languagesOther: d.languagesOther }));
                      setF((s) => ({ ...s, category: c }));
                    }}
                    className={`min-h-[44px] rounded-full border px-4 text-sm transition ${
                      f.category === c ? 'border-brand bg-brand font-medium text-black'
                        : 'border-white/10 text-zinc-300 hover:border-white/30 hover:text-white'}`}>
                    {c}
                  </button>
                ))}
              </div>
              <Err msg={errors.category} />
              {f.category === 'Other' && (
                <div className="mt-3" {...errAttr('categoryOther')}>
                  <input className={input} placeholder="What do you do? e.g. Magician, Influencer manager, Photographer" value={f.categoryOther}
                    onChange={set('categoryOther')} aria-label="What kind of artist" maxLength={60} />
                  <Err msg={errors.categoryOther} />
                </div>
              )}
              {f.category && (
                <div className="mt-4">
                  <TypeDetails category={f.category} details={details} setDetails={setDetails} errors={errors} errAttr={errAttr} />
                </div>
              )}
            </div>

            <div className="grid gap-5 sm:grid-cols-2">
              <div {...errAttr('firstName')}>
                <label htmlFor="firstName" className={labelCls}>First name<Req /></label>
                <input id="firstName" className={input} value={f.firstName} onChange={set('firstName')} autoComplete="given-name" maxLength={60} required />
                <Err msg={errors.firstName} />
              </div>
              <div {...errAttr('lastName')}>
                <label htmlFor="lastName" className={labelCls}>Last name<Req /></label>
                <input id="lastName" className={input} value={f.lastName} onChange={set('lastName')} autoComplete="family-name" maxLength={60} required />
                <Err msg={errors.lastName} />
              </div>
            </div>

            <div>
              <label htmlFor="stageName" className={labelCls}>Stage / screen name<Opt /></label>
              <input id="stageName" className={input} value={f.stageName} onChange={set('stageName')} maxLength={80}
                placeholder="If you are known by another name" />
            </div>

            <div className="grid gap-5 sm:grid-cols-2">
              <div {...errAttr('email')}>
                <label htmlFor="email" className={labelCls}>Email address<Req /></label>
                <input id="email" type="email" className={`${input} ${editing ? 'opacity-60' : ''}`} value={f.email} onChange={set('email')}
                  autoComplete="email" required readOnly={editing} />
                {editing && <p className="mt-1.5 text-xs text-zinc-500">To change your email, write to {CONTACT_EMAIL}.</p>}
                <Err msg={errors.email} />
              </div>
              <div {...errAttr('phone')}>
                <label htmlFor="phone" className={labelCls}>Mobile number (WhatsApp)<Req /></label>
                <input id="phone" type="tel" className={input} value={f.phone} onChange={set('phone')} autoComplete="tel"
                  placeholder="+91 98765 43210" required />
                <Err msg={errors.phone} />
              </div>
            </div>
            <p className="-mt-2 text-xs text-zinc-500">Your email and mobile number stay private. They are never shown on your public profile.</p>

            <div {...errAttr('city')}>
              <label htmlFor="city" className={labelCls}>City<Req /></label>
              <input id="city" className={input} value={f.city} onChange={set('city')} autoComplete="address-level2"
                placeholder="e.g. Mumbai" maxLength={80} required />
              <Err msg={errors.city} />
            </div>
          </fieldset>

          <fieldset className="space-y-5">
            <legend className="mb-4 text-xs font-semibold uppercase tracking-[0.28em] text-brand">2 · Photos and intro video</legend>

            <div {...errAttr('photos')}>
              <span className={labelCls}>Profile photos<Req /></span>
              <p className="mb-3 text-sm text-zinc-500">
                1 to {MAX_PHOTOS} photos, up to {MAX_PHOTO_MB} MB each. The first one is your main photo: a clear, well-lit headshot works best.
                Add a full-length shot and a natural photo too.{photos.length > 1 ? ' Tap a photo to make it your main one.' : ''}
              </p>
              <div className="grid grid-cols-3 gap-3 sm:grid-cols-6">
                {photos.map((p, i) => (
                  <div key={p.id} className="relative aspect-[3/4] overflow-hidden rounded-xl border border-white/10 bg-white/5">
                    <button type="button" onClick={() => p.url && makeMain(p.id)} className="h-full w-full" aria-label={i === 0 ? 'Main photo' : 'Make this the main photo'}>
                      <img src={p.preview} alt="" className={`h-full w-full object-cover ${p.url ? '' : 'opacity-50'}`} />
                    </button>
                    {i === 0 && p.url && <span className="pointer-events-none absolute left-1 top-1 rounded bg-brand px-1.5 text-[10px] font-semibold text-black">MAIN</span>}
                    {!p.url && !p.error && (
                      <span className="absolute inset-x-0 bottom-0 bg-black/70 py-1 text-center text-xs text-white">{Math.round(p.progress || 0)}%</span>
                    )}
                    {p.error && <span className="absolute inset-x-0 bottom-0 bg-red-600/90 p-1 text-center text-[10px] leading-tight text-white">{p.error}</span>}
                    <button type="button" onClick={() => setPhotos((ps) => ps.filter((x) => x.id !== p.id))}
                      className="absolute right-1 top-1 rounded-full bg-black/70 p-1 text-white hover:bg-black" aria-label="Remove photo">
                      <FiX size={14} />
                    </button>
                  </div>
                ))}
                {photos.length < MAX_PHOTOS && (
                  <label className="flex aspect-[3/4] cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-white/20 text-zinc-400 transition hover:border-brand hover:text-brand">
                    <FiImage size={22} aria-hidden="true" />
                    <span className="text-xs">Add photo</span>
                    <input type="file" accept="image/jpeg,image/png,image/webp" multiple className="sr-only"
                      onChange={(e) => { addPhotos(e.target.files); e.target.value = ''; }} />
                  </label>
                )}
              </div>
              <Err msg={errors.photos} />
            </div>

            <div {...errAttr('introVideoLink')}>
              <span className={labelCls}>Introduction video link<Opt /></span>
              <p className="mb-3 text-sm text-zinc-500">
                A 30 to 90 second video of you introducing yourself, facing the camera. Upload it to YouTube or Google Drive and paste the link here.
              </p>
              <div className="mb-3 flex flex-wrap gap-2" role="radiogroup" aria-label="Where your video is">
                {[{ k: 'youtube', label: 'YouTube', Icon: FaYoutube }, { k: 'drive', label: 'Google Drive', Icon: FaGoogleDrive }].map(({ k, label, Icon }) => (
                  <button key={k} type="button" role="radio" aria-checked={videoSource === k} onClick={() => setVideoSource(k)}
                    className={`inline-flex min-h-[44px] items-center gap-2 rounded-full border px-4 text-sm transition ${
                      videoSource === k ? 'border-brand bg-brand font-medium text-black' : 'border-white/10 text-zinc-300 hover:border-white/30 hover:text-white'}`}>
                    <Icon aria-hidden="true" /> {label}
                  </button>
                ))}
              </div>
              <input className={input} value={f.introVideoLink} onChange={set('introVideoLink')} inputMode="url" aria-label="Intro video link"
                placeholder={videoSource === 'youtube' ? 'https://youtu.be/… or https://youtube.com/shorts/…' : 'https://drive.google.com/file/d/…'} />
              <p className="mt-1.5 text-xs text-zinc-500">
                {videoSource === 'youtube'
                  ? 'Public or Unlisted both work. Private videos cannot be watched by anyone else.'
                  : 'In Drive, click Share, set General access to "Anyone with the link", then copy the link.'}
              </p>
              <Err msg={errors.introVideoLink} />
            </div>
          </fieldset>

          <fieldset className="space-y-5">
            <legend className="mb-4 text-xs font-semibold uppercase tracking-[0.28em] text-brand">3 · Your work</legend>

            <div {...errAttr('about')}>
              <label htmlFor="about" className={labelCls}>Describe yourself and your work<Req /></label>
              <textarea id="about" rows={6} className={input} value={f.about} onChange={set('about')} maxLength={1500}
                placeholder="Who you are, what you do best, the brands, shows or projects you have worked on, and the kind of work you want next." />
              <p className="mt-1.5 text-xs text-zinc-500">Phone numbers, emails, handles and links are hidden on your public profile.</p>
              <div className="mt-1 flex justify-between text-xs text-zinc-500">
                <Err msg={errors.about} />
                <span className="ml-auto">{f.about.trim().length}/1500 (min 50)</span>
              </div>
            </div>

            <div {...errAttr('workLinks')}>
              <span className={labelCls}>Links to your work or projects<Req /></span>
              <p className="mb-3 text-sm text-zinc-500">Showreel, portfolio, ads, short films, best-performing posts, IMDb, Google Drive folders.</p>
              <div className="space-y-2">
                {workLinks.map((l, i) => (
                  <div key={i} className="flex gap-2">
                    <div className="relative flex-1">
                      <FiLink className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-zinc-500" aria-hidden="true" />
                      <input className={`${input} pl-10`} value={l} inputMode="url" placeholder="https://"
                        aria-label={`Work link ${i + 1}`}
                        onChange={(e) => setWorkLinks((w) => w.map((x, j) => (j === i ? e.target.value : x)))} />
                    </div>
                    {workLinks.length > 1 && (
                      <button type="button" onClick={() => setWorkLinks((w) => w.filter((_, j) => j !== i))}
                        className="rounded-xl border border-white/10 px-3 text-zinc-400 hover:text-white" aria-label="Remove link">
                        <FiX />
                      </button>
                    )}
                  </div>
                ))}
              </div>
              {workLinks.length < 8 && (
                <button type="button" onClick={() => setWorkLinks((w) => [...w, ''])}
                  className="mt-3 inline-flex items-center gap-1.5 text-sm text-brand hover:text-brand-300">
                  <FiPlus aria-hidden="true" /> Add another link
                </button>
              )}
              <Err msg={errors.workLinks} />
            </div>

            <div className="grid gap-5 sm:grid-cols-2">
              <div>
                <label htmlFor="languages" className={labelCls}>Other languages you speak<Opt /></label>
                <input id="languages" className={input} value={f.languages} onChange={set('languages')} maxLength={160}
                  placeholder="Hindi, English, Punjabi" />
              </div>
              <div>
                <label htmlFor="skills" className={labelCls}>Skills<Opt /></label>
                <input id="skills" className={input} value={f.skills} onChange={set('skills')} maxLength={300}
                  placeholder="Comedy, dance, anchoring, editing" />
              </div>
            </div>
          </fieldset>

          <fieldset className="space-y-4">
            <legend className="mb-4 text-xs font-semibold uppercase tracking-[0.28em] text-brand">4 · Social media<span className="ml-2 normal-case tracking-normal text-zinc-500">(optional)</span></legend>
            <p className="text-sm text-zinc-500">Your profile shows which platforms you are active on, but never the links. Brands who want to work with you book through Instant Production, so every enquiry comes through us.</p>
            <div className="grid gap-4 sm:grid-cols-2">
              {SOCIALS.map((s) => (
                <div key={s.key} {...errAttr(`social.${s.key}`)}>
                  <label htmlFor={`s-${s.key}`} className={labelCls}>{s.label}</label>
                  <input id={`s-${s.key}`} className={input} inputMode="url" placeholder={s.ph} value={social[s.key] || ''}
                    onChange={(e) => setSocial((o) => ({ ...o, [s.key]: e.target.value }))} />
                  <Err msg={errors[`social.${s.key}`]} />
                </div>
              ))}
            </div>
          </fieldset>

          {editing ? (
            <fieldset className="space-y-4">
              <legend className="mb-4 text-xs font-semibold uppercase tracking-[0.28em] text-brand">5 · Emails</legend>
              <label className="flex cursor-pointer gap-3 rounded-xl border border-white/10 bg-white/[0.03] p-4">
                <input type="checkbox" checked={newsletter} onChange={(e) => setNewsletter(e.target.checked)} className="mt-1 h-5 w-5 shrink-0 accent-amber-500" />
                <span className="text-sm leading-6 text-zinc-300">Send me the weekly email with new Instant Production articles for my field.</span>
              </label>
              <p className="text-sm text-zinc-500">
                Want your profile deleted? Email <a className="text-brand" href={`mailto:${CONTACT_EMAIL}?subject=Delete%20my%20artist%20profile`}>{CONTACT_EMAIL}</a> from
                your registered email address and tell us why. We will remove it and confirm.
              </p>
            </fieldset>
          ) : (
            <fieldset {...errAttr('consent')}>
              <legend className="mb-4 text-xs font-semibold uppercase tracking-[0.28em] text-brand">5 · Consent</legend>
              <label className={`flex cursor-pointer gap-3 rounded-xl border p-4 ${errors.consent ? 'border-red-500/60' : 'border-white/10'} bg-white/[0.03]`}>
                <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)}
                  className="mt-1 h-5 w-5 shrink-0 accent-amber-500" required />
                <span className="text-sm leading-6 text-zinc-300">{CONSENT_TEXT}<Req /></span>
              </label>
              <Err msg={errors.consent} />
            </fieldset>
          )}

          <div className="space-y-3">
            {status.state === 'error' && <p role="alert" className="rounded-xl bg-red-500/10 p-3 text-sm text-red-300">{status.message}</p>}
            <button type="submit" disabled={status.state === 'sending'}
              className="inline-flex min-h-[52px] w-full items-center justify-center rounded-full bg-brand px-8 text-base font-semibold text-black transition hover:bg-brand-400 disabled:opacity-60">
              {status.state === 'sending' ? (editing ? 'Saving…' : 'Creating your profile…') : uploading ? 'Uploading… please wait' : editing ? 'Save changes' : 'Create my artist profile'}
            </button>
          </div>
        </form>
      </section>
    </>
  );
}
