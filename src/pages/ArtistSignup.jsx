import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { FiCheckCircle, FiImage, FiLink, FiPlus, FiUploadCloud, FiVideo, FiX } from 'react-icons/fi';
import PageHero from '../components/PageHero';
import ShareProfile from '../components/ShareProfile';
import { useSeo } from '../lib/seo';

const CATEGORIES = ['Content Creator', 'Actor', 'Model', 'Anchor / Host', 'Voice-over Artist', 'Other'];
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
const MAX_VIDEO_MB = 50;

const CONSENT_TEXT =
  'I confirm the details, photos and videos I have submitted are mine and accurate, and that I am 18 or older (or the parent/guardian of the artist). ' +
  'I give Instant Production consent to store and use them to publish my artist profile on instantproduction.in, to share my profile with brands, ' +
  'clients and production partners to get me work, and to contact me by phone call, WhatsApp, SMS or email about work opportunities. ' +
  'I can ask for my profile to be removed at any time by writing to Instant Production.';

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

async function uploadFile(file, kind, onProgress) {
  if (kind === 'photo') file = await shrinkPhoto(file);
  const { uploadPresigned } = await import('@vercel/blob/client');
  const ext = (file.name.split('.').pop() || (kind === 'video' ? 'mp4' : 'jpg')).toLowerCase().replace(/[^a-z0-9]/g, '');
  const res = await uploadPresigned(`artists/media/${kind}/${kind}.${ext}`, file, {
    access: 'public',
    handleUploadUrl: '/api/artists?action=upload',
    clientPayload: kind,
    contentType: file.type,
    onUploadProgress: ({ percentage }) => onProgress && onProgress(percentage),
  });
  return res.url;
}

export default function ArtistSignup() {
  useSeo({
    title: 'Join as an Artist',
    description:
      'Content creators, actors, models, anchors and voice artists: create your free artist profile with Instant Production and get considered for brand campaigns, shoots and AI video work.',
    path: '/artist-signup',
  });

  const [f, setF] = useState({
    category: '', categoryOther: '', firstName: '', lastName: '', stageName: '', email: '', phone: '',
    city: '', about: '', languages: '', skills: '', introVideoLink: '', website: '',
  });
  const [workLinks, setWorkLinks] = useState(['']);
  const [social, setSocial] = useState({});
  const [photos, setPhotos] = useState([]); // {id, preview, url, progress, error}
  const [video, setVideo] = useState(null); // {name, url, progress, error}
  const [consent, setConsent] = useState(false);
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
      uploadFile(file, 'photo', (pc) => setPhotos((p) => p.map((x) => (x.id === id ? { ...x, progress: pc } : x))))
        .then((url) => setPhotos((p) => p.map((x) => (x.id === id ? { ...x, url, progress: 100 } : x))))
        .catch(() => setPhotos((p) => p.map((x) => (x.id === id ? { ...x, error: 'Upload failed. Remove and try again.' } : x))));
    });
  };

  const addVideo = (file) => {
    if (!file) return;
    if (!/^video\/(mp4|quicktime|webm)$/.test(file.type)) {
      setVideo({ name: file.name, error: 'Use an MP4, MOV or WebM video.' });
      return;
    }
    if (file.size > MAX_VIDEO_MB * 1024 * 1024) {
      setVideo({ name: file.name, error: `Video is over ${MAX_VIDEO_MB} MB. Paste a YouTube or Drive link instead.` });
      return;
    }
    setVideo({ name: file.name, progress: 0 });
    uploadFile(file, 'video', (pc) => setVideo((v) => v && { ...v, progress: pc }))
      .then((url) => setVideo((v) => v && { ...v, url, progress: 100 }))
      .catch(() => setVideo((v) => v && { ...v, error: 'Upload failed. Try again or paste a link instead.' }));
  };

  const uploading = photos.some((p) => !p.url && !p.error) || (video && !video.url && !video.error);

  const clientCheck = () => {
    const e = {};
    if (!f.category) e.category = 'Choose what kind of artist you are.';
    if (f.category === 'Other' && !f.categoryOther.trim()) e.categoryOther = 'Tell us what you do.';
    if (!f.firstName.trim()) e.firstName = 'First name is required.';
    if (!f.lastName.trim()) e.lastName = 'Last name is required.';
    if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(f.email.trim())) e.email = 'Enter a valid email address.';
    const d = f.phone.replace(/\D/g, '');
    if (d.length < 10 || d.length > 15) e.phone = 'Enter a valid mobile number with country code.';
    if (!f.city.trim()) e.city = 'City is required.';
    if (f.about.trim().length < 50) e.about = 'Write at least 50 characters about yourself.';
    if (!photos.some((p) => p.url)) e.photos = 'Upload at least one profile photo.';
    if (!workLinks.some((l) => l.trim())) e.workLinks = 'Add at least one link to your work.';
    if (!consent) e.consent = 'You need to give consent to create a profile.';
    return e;
  };

  const submit = async (ev) => {
    ev.preventDefault();
    if (uploading) {
      setStatus({ state: 'error', message: 'Wait for your uploads to finish.' });
      return;
    }
    const e = clientCheck();
    setErrors(e);
    if (Object.keys(e).length) {
      setStatus({ state: 'error', message: 'Please fill in the highlighted fields.' });
      const first = formRef.current?.querySelector('[data-err="true"]');
      first?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    setStatus({ state: 'sending' });
    try {
      const r = await fetch('/api/artists?action=signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...f,
          workLinks,
          social,
          photos: photos.filter((p) => p.url).map((p) => p.url),
          introVideo: video?.url || '',
          consent,
          consentText: CONSENT_TEXT,
        }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) {
        setErrors(j.errors || {});
        setStatus({ state: 'error', message: j.error || 'Something went wrong. Please try again.' });
        return;
      }
      setStatus({ state: 'done', slug: j.slug, url: j.url });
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
          <h1 className="mt-5 text-3xl font-semibold text-white">Your artist profile is live</h1>
          <p className="mx-auto mt-3 max-w-md text-zinc-400">
            Thanks, {f.firstName}. Our team will be in touch on {f.phone} or {f.email} when a project fits you.
            Share your profile so brands can find you.
          </p>
          {status.slug && (
            <>
              <div className="mt-8 flex justify-center">
                <ShareProfile url={status.url} title={`${name} on Instant Production`}
                  text={`Check out my artist profile on Instant Production`} />
              </div>
              <Link to={`/artists/${status.slug}`}
                className="mt-6 inline-flex min-h-[44px] items-center rounded-full border border-brand/60 px-6 text-sm font-semibold text-brand transition hover:bg-brand hover:text-black">
                View my profile
              </Link>
            </>
          )}
        </div>
      </section>
    );
  }

  const errAttr = (k) => ({ 'data-err': errors[k] ? 'true' : undefined, 'aria-invalid': errors[k] ? true : undefined });

  return (
    <>
      <PageHero
        eyebrow="For artists"
        title="Create your artist profile."
        intro="Content creators, actors, models, anchors and voice artists: join the Instant Production network. We match artists to brand films, AI video campaigns, shoots and creator programmes for clients across fintech, healthcare, beauty and D2C."
        crumbs={[{ label: 'Join as an Artist' }]}
      />

      <section className="px-4 pb-24 sm:px-6 lg:px-8">
        <form ref={formRef} onSubmit={submit} noValidate
          className="mx-auto max-w-3xl space-y-10 rounded-panel border border-white/10 bg-white/[0.03] p-5 sm:p-10">
          <p className="text-sm text-zinc-400">Fields marked <span className="text-brand">*</span> are required.</p>

          {/* honeypot */}
          <input type="text" name="website" value={f.website} onChange={set('website')} tabIndex={-1}
            autoComplete="off" aria-hidden="true" className="hidden" />

          {/* 1. Who you are */}
          <fieldset className="space-y-5">
            <legend className="mb-4 text-xs font-semibold uppercase tracking-[0.28em] text-brand">1 · About you</legend>

            <div {...errAttr('category')}>
              <span className={labelCls}>I am a<Req /></span>
              <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Artist type">
                {CATEGORIES.map((c) => (
                  <button key={c} type="button" role="radio" aria-checked={f.category === c}
                    onClick={() => setF((s) => ({ ...s, category: c }))}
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
                  <input className={input} placeholder="e.g. Dancer, Stand-up comic, Musician" value={f.categoryOther}
                    onChange={set('categoryOther')} aria-label="What kind of artist" maxLength={60} />
                  <Err msg={errors.categoryOther} />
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
                <input id="email" type="email" className={input} value={f.email} onChange={set('email')} autoComplete="email" required />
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

          {/* 2. Photos and video */}
          <fieldset className="space-y-5">
            <legend className="mb-4 text-xs font-semibold uppercase tracking-[0.28em] text-brand">2 · Photos and intro video</legend>

            <div {...errAttr('photos')}>
              <span className={labelCls}>Profile photos<Req /></span>
              <p className="mb-3 text-sm text-zinc-500">
                1 to {MAX_PHOTOS} photos, up to {MAX_PHOTO_MB} MB each. The first one is your main photo: a clear, well-lit headshot works best.
                Add a full-length shot and a natural photo too.
              </p>
              <div className="grid grid-cols-3 gap-3 sm:grid-cols-6">
                {photos.map((p, i) => (
                  <div key={p.id} className="relative aspect-[3/4] overflow-hidden rounded-xl border border-white/10 bg-white/5">
                    <img src={p.preview} alt="" className={`h-full w-full object-cover ${p.url ? '' : 'opacity-50'}`} />
                    {i === 0 && p.url && <span className="absolute left-1 top-1 rounded bg-brand px-1.5 text-[10px] font-semibold text-black">MAIN</span>}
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

            <div>
              <span className={labelCls}>Introduction video<Opt /></span>
              <p className="mb-3 text-sm text-zinc-500">
                A 30 to 90 second video of you introducing yourself, facing the camera. Upload it (MP4 or MOV, up to {MAX_VIDEO_MB} MB) or, for longer or bigger videos, paste a YouTube or Google Drive link.
              </p>
              {video ? (
                <div className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/[0.04] p-3 text-sm">
                  <FiVideo className="shrink-0 text-brand" aria-hidden="true" />
                  <span className="min-w-0 flex-1 truncate text-zinc-200">{video.name}</span>
                  <span className={video.error ? 'text-red-400' : 'text-zinc-400'}>
                    {video.error || (video.url ? 'Uploaded' : `${Math.round(video.progress || 0)}%`)}
                  </span>
                  <button type="button" onClick={() => setVideo(null)} className="rounded-full p-1 text-zinc-400 hover:text-white" aria-label="Remove video">
                    <FiX />
                  </button>
                </div>
              ) : (
                <label className="flex min-h-[64px] cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-white/20 text-sm text-zinc-400 transition hover:border-brand hover:text-brand">
                  <FiUploadCloud aria-hidden="true" /> Upload intro video
                  <input type="file" accept="video/mp4,video/quicktime,video/webm" className="sr-only"
                    onChange={(e) => { addVideo(e.target.files[0]); e.target.value = ''; }} />
                </label>
              )}
              <div className="mt-3" {...errAttr('introVideoLink')}>
                <input className={input} value={f.introVideoLink} onChange={set('introVideoLink')} inputMode="url"
                  placeholder="or paste a link: https://youtu.be/…" aria-label="Intro video link" />
                <Err msg={errors.introVideoLink} />
              </div>
            </div>
          </fieldset>

          {/* 3. Work */}
          <fieldset className="space-y-5">
            <legend className="mb-4 text-xs font-semibold uppercase tracking-[0.28em] text-brand">3 · Your work</legend>

            <div {...errAttr('about')}>
              <label htmlFor="about" className={labelCls}>Describe yourself and your work<Req /></label>
              <textarea id="about" rows={6} className={input} value={f.about} onChange={set('about')} maxLength={1500}
                placeholder="Who you are, what you do best, the brands, shows or projects you have worked on, and the kind of work you want next." />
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
                <label htmlFor="languages" className={labelCls}>Languages you speak<Opt /></label>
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

          {/* 4. Social */}
          <fieldset className="space-y-4">
            <legend className="mb-4 text-xs font-semibold uppercase tracking-[0.28em] text-brand">4 · Social media<span className="ml-2 normal-case tracking-normal text-zinc-500">(optional)</span></legend>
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

          {/* 5. Consent */}
          <fieldset {...errAttr('consent')}>
            <legend className="mb-4 text-xs font-semibold uppercase tracking-[0.28em] text-brand">5 · Consent</legend>
            <label className={`flex cursor-pointer gap-3 rounded-xl border p-4 ${errors.consent ? 'border-red-500/60' : 'border-white/10'} bg-white/[0.03]`}>
              <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)}
                className="mt-1 h-5 w-5 shrink-0 accent-amber-500" required />
              <span className="text-sm leading-6 text-zinc-300">{CONSENT_TEXT}<Req /></span>
            </label>
            <Err msg={errors.consent} />
          </fieldset>

          <div className="space-y-3">
            {status.state === 'error' && <p role="alert" className="rounded-xl bg-red-500/10 p-3 text-sm text-red-300">{status.message}</p>}
            <button type="submit" disabled={status.state === 'sending'}
              className="inline-flex min-h-[52px] w-full items-center justify-center rounded-full bg-brand px-8 text-base font-semibold text-black transition hover:bg-brand-400 disabled:opacity-60">
              {status.state === 'sending' ? 'Creating your profile…' : uploading ? 'Uploading… please wait' : 'Create my artist profile'}
            </button>
          </div>
        </form>
      </section>
    </>
  );
}
