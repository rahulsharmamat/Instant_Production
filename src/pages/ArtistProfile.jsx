import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { FiLock, FiMapPin } from 'react-icons/fi';
import { FaInstagram, FaYoutube, FaLinkedinIn, FaXTwitter, FaFacebookF, FaGlobe } from 'react-icons/fa6';
import ShareProfile from '../components/ShareProfile';
import { SITE_URL, useSeo } from '../lib/seo';
import { detailTags } from '../data/artistFields';

const SOCIAL = {
  instagram: { label: 'Instagram', icon: FaInstagram },
  youtube: { label: 'YouTube', icon: FaYoutube },
  linkedin: { label: 'LinkedIn', icon: FaLinkedinIn },
  x: { label: 'X', icon: FaXTwitter },
  facebook: { label: 'Facebook', icon: FaFacebookF },
  other: { label: 'Website', icon: FaGlobe },
};


export default function ArtistProfile() {
  const { slug } = useParams();
  const [p, setP] = useState(null);
  const [state, setState] = useState('loading');
  const [active, setActive] = useState(0);

  useEffect(() => {
    let off = false;
    setState('loading');
    fetch(`/api/artists?slug=${encodeURIComponent(slug)}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
      .then((j) => { if (!off) { setP(j); setState('ok'); setActive(0); } })
      .catch(() => { if (!off) setState('missing'); });
    return () => { off = true; };
  }, [slug]);

  const display = p ? p.stageName || p.name : '';
  useSeo({
    title: p ? `${display}, ${p.category}` : 'Artist profile',
    description: p ? `${p.category} based in ${p.city}.${p.about ? ` ${p.about.slice(0, 140)}` : ''}` : undefined,
    path: `/artists/${slug}`,
  });

  if (state === 'loading') {
    return <div className="flex min-h-[70vh] items-center justify-center pt-24 text-zinc-500">Loading profile…</div>;
  }

  if (state === 'missing') {
    return (
      <section className="px-4 pb-24 pt-36 text-center sm:px-6">
        <h1 className="text-3xl font-semibold text-white">Profile not found</h1>
        <p className="mt-3 text-zinc-400">This artist profile does not exist or has been removed.</p>
        <Link to="/artist-signup" className="mt-8 inline-flex min-h-[44px] items-center rounded-full bg-brand px-6 font-semibold text-black">
          Create your own artist profile
        </Link>
      </section>
    );
  }

  const url = `${SITE_URL}/artists/${p.slug}`;
  const bookUrl = `/artists/${p.slug}/book`;

  return (
    <section className="px-4 pb-24 pt-28 sm:px-6 sm:pt-32 lg:px-8">
      <div className="mx-auto grid max-w-6xl gap-10 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
        {/* gallery */}
        <div>
          <div className="aspect-[4/5] overflow-hidden rounded-panel border border-white/10 bg-white/5">
            <img src={p.photos[active]} alt={`${display}, photo ${active + 1}`} className="h-full w-full object-cover" />
          </div>
          {p.photos.length > 1 && (
            <div className="mt-3 grid grid-cols-6 gap-2">
              {p.photos.map((ph, i) => (
                <button key={ph} type="button" onClick={() => setActive(i)} aria-label={`Show photo ${i + 1}`}
                  className={`aspect-square overflow-hidden rounded-lg border-2 ${i === active ? 'border-brand' : 'border-transparent opacity-70 hover:opacity-100'}`}>
                  <img src={ph} alt="" className="h-full w-full object-cover" loading="lazy" />
                </button>
              ))}
            </div>
          )}
        </div>

        {/* details */}
        <div>
          <p className="text-xs font-semibold uppercase tracking-eyebrow text-brand">{p.category}</p>
          <h1 className="mt-3 text-4xl font-semibold leading-tight text-white sm:text-5xl">{display}</h1>
          {p.stageName && <p className="mt-1 text-zinc-400">{p.name}</p>}
          <p className="mt-3 flex items-center gap-1.5 text-zinc-400"><FiMapPin aria-hidden="true" /> {p.city}
            {p.details?.experience && <span className="ml-2 rounded-full border border-white/10 px-2.5 py-0.5 text-xs text-zinc-300">{p.details.experience}</span>}</p>
          {detailTags(p.details).length > 0 && (
            <div className="mt-4 flex flex-wrap gap-2">
              {detailTags(p.details).map((t) => (
                <span key={t} className="rounded-full bg-brand/10 px-3 py-1 text-xs font-medium text-brand-300">{t}</span>
              ))}
            </div>
          )}
          {(p.details?.languages?.length > 0 || p.details?.languagesOther) && (
            <p className="mt-3 text-sm text-zinc-400">
              Works in: {[...(p.details.languages || []), p.details.languagesOther].filter(Boolean).join(', ')}
            </p>
          )}

          <Link to={bookUrl} className="mt-6 inline-flex min-h-[48px] items-center rounded-full bg-brand px-6 font-semibold text-black transition hover:bg-brand-400">
            Book {p.firstName} through Instant Production
          </Link>
          <div className="mt-4">
            <ShareProfile url={url} title={`${display} | Instant Production`} text={`${display}, ${p.category}, on Instant Production`} />
          </div>

          {p.about && <p className="mt-8 whitespace-pre-line leading-8 text-zinc-300">{p.about}</p>}

          {(p.languages || p.skills) && (
            <dl className="mt-8 grid gap-4 sm:grid-cols-2">
              {p.languages && (
                <div className="rounded-card border border-white/10 bg-white/[0.03] p-4">
                  <dt className="text-xs uppercase tracking-[0.2em] text-zinc-500">Languages</dt>
                  <dd className="mt-1 text-zinc-200">{p.languages}</dd>
                </div>
              )}
              {p.skills && (
                <div className="rounded-card border border-white/10 bg-white/[0.03] p-4">
                  <dt className="text-xs uppercase tracking-[0.2em] text-zinc-500">Skills</dt>
                  <dd className="mt-1 text-zinc-200">{p.skills}</dd>
                </div>
              )}
            </dl>
          )}

          {p.introVideoEmbed && (
            <div className="mt-10">
              <h2 className="text-lg font-semibold text-white">Introduction</h2>
              <div className="mt-3 aspect-video overflow-hidden rounded-card border border-white/10 bg-black">
                <iframe src={p.introVideoEmbed} title={`${display} introduction`} className="h-full w-full" loading="lazy"
                  allow="accelerometer; encrypted-media; picture-in-picture" allowFullScreen />
              </div>
            </div>
          )}

          {(p.work || []).length > 0 && (
            <div className="mt-10">
              <h2 className="text-lg font-semibold text-white">Work and projects</h2>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                {p.work.filter((w) => w.kind === 'video').map((w) => (
                  <div key={w.embed} className="aspect-video overflow-hidden rounded-xl border border-white/10 bg-black">
                    <iframe src={w.embed} title={`${display} work sample`} className="h-full w-full" loading="lazy"
                      allow="accelerometer; encrypted-media; picture-in-picture" allowFullScreen />
                  </div>
                ))}
              </div>
              {p.work.some((w) => w.kind === 'link') && (
                <ul className="mt-3 space-y-2">
                  {p.work.filter((w) => w.kind === 'link').map((w, i) => (
                    <li key={i}>
                      <Link to={bookUrl}
                        className="flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3 text-sm text-zinc-200 transition hover:border-brand/60">
                        <span className="flex items-center gap-2"><FiLock className="text-zinc-500" aria-hidden="true" /> {w.platform} work sample</span>
                        <span className="text-xs text-brand">Request via Instant Production</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {(p.socialPlatforms || []).filter((k) => SOCIAL[k]).length > 0 && (
            <div className="mt-10">
              <h2 className="text-lg font-semibold text-white">Active on</h2>
              <div className="mt-3 flex flex-wrap gap-2">
                {p.socialPlatforms.filter((k) => SOCIAL[k]).map((k) => {
                  const { label, icon: Icon } = SOCIAL[k];
                  return (
                    <Link key={k} to={bookUrl} title={`Book ${p.firstName} through Instant Production`}
                      className="inline-flex min-h-[44px] items-center gap-2 rounded-full border border-white/10 px-4 text-sm text-zinc-200 transition hover:border-brand/60 hover:text-white">
                      <Icon aria-hidden="true" /> {label}
                    </Link>
                  );
                })}
              </div>
              <p className="mt-2 text-xs text-zinc-500">All bookings and collaborations go through Instant Production.</p>
            </div>
          )}

          <div className="mt-12 rounded-panel border border-brand/30 bg-brand/[0.06] p-6">
            <h2 className="text-lg font-semibold text-white">Want to work with {p.firstName}?</h2>
            <p className="mt-2 text-sm text-zinc-400">Instant Production manages bookings for artists in our network. Tell us about your project.</p>
            <div className="mt-4 flex flex-wrap gap-3">
              <Link to={bookUrl} className="inline-flex min-h-[44px] items-center rounded-full bg-brand px-5 text-sm font-semibold text-black">
                Book this artist
              </Link>
              <Link to="/artist-signup" className="inline-flex min-h-[44px] items-center rounded-full border border-white/15 px-5 text-sm text-zinc-200 hover:text-white">
                Create your own profile
              </Link>
            </div>
            <p className="mt-4 text-xs text-zinc-500">
              Is this your profile? <Link to="/artist-edit" className="text-brand">Edit it</Link>.
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
