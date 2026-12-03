import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { FiCheckCircle } from 'react-icons/fi';
import { useSeo } from '../lib/seo';

const WEB3FORMS_KEY = import.meta.env.VITE_WEB3FORMS_KEY;
const input =
  'w-full rounded-xl border border-white/10 bg-white/[0.04] px-4 py-3 text-[15px] text-white placeholder:text-zinc-600 outline-none transition focus:border-brand/70 focus:bg-white/[0.06]';
const labelCls = 'mb-1.5 block text-sm font-medium text-zinc-200';
const Req = () => <span className="text-brand" aria-hidden="true"> *</span>;
const Err = ({ msg }) => (msg ? <p role="alert" className="mt-1.5 text-sm text-red-400">{msg}</p> : null);

/* Every way to reach an artist from their profile ends here: brands and
   clients book artists through Instant Production, never directly. */
export default function BookArtist() {
  const { slug } = useParams();
  const [p, setP] = useState(null);
  const [state, setState] = useState('loading');
  const [f, setF] = useState({ name: '', company: '', email: '', phone: '', project: '', dates: '', budget: '', website: '' });
  const [errors, setErrors] = useState({});
  const [status, setStatus] = useState({ state: 'idle' });

  useEffect(() => {
    fetch(`/api/artists?slug=${encodeURIComponent(slug)}`)
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((j) => { setP(j); setState('ok'); })
      .catch(() => setState('missing'));
  }, [slug]);

  const display = p ? p.stageName || p.name : 'artist';
  useSeo({ title: p ? `Book ${display}` : 'Book an artist', path: `/artists/${slug}/book` });
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.value }));

  const submit = async (e) => {
    e.preventDefault();
    setStatus({ state: 'sending' });
    setErrors({});
    try {
      const r = await fetch('/api/artists?action=book', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...f, slug }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) {
        setErrors(j.errors || {});
        setStatus({ state: 'error', message: j.error || 'Something went wrong. Please try again.' });
        return;
      }
      // Also lands in the Instant Production inbox, like the site's contact form.
      if (WEB3FORMS_KEY) {
        fetch('https://api.web3forms.com/submit', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({
            access_key: WEB3FORMS_KEY,
            subject: `Booking request: ${p.name} (${p.category})`,
            from_name: 'instantproduction.in',
            artist: `${p.name} · ${p.category} · https://instantproduction.in/artists/${slug}`,
            name: f.name, company: f.company, email: f.email, phone: f.phone,
            dates: f.dates, budget: f.budget, message: f.project,
          }),
        }).catch(() => {});
      }
      setStatus({ state: 'done' });
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch {
      setStatus({ state: 'error', message: 'Network problem. Check your connection and try again.' });
    }
  };

  if (state === 'loading') return <div className="flex min-h-[70vh] items-center justify-center pt-24 text-zinc-500">Loading…</div>;
  if (state === 'missing') {
    return (
      <section className="px-4 pb-24 pt-36 text-center">
        <h1 className="text-3xl font-semibold text-white">Artist not found</h1>
        <Link to="/#contact" className="mt-8 inline-flex min-h-[44px] items-center rounded-full bg-brand px-6 font-semibold text-black">Contact Instant Production</Link>
      </section>
    );
  }

  if (status.state === 'done') {
    return (
      <section className="px-4 pb-24 pt-32 sm:px-6">
        <div className="mx-auto max-w-xl rounded-panel border border-white/10 bg-white/[0.04] p-8 text-center sm:p-12">
          <FiCheckCircle className="mx-auto text-5xl text-brand" aria-hidden="true" />
          <h1 className="mt-5 text-2xl font-semibold text-white">Request sent</h1>
          <p className="mt-3 text-zinc-400">Our team will check {p.firstName}'s availability and get back to you within one working day with options and a quote.</p>
          <Link to={`/artists/${slug}`} className="mt-8 inline-flex min-h-[44px] items-center rounded-full border border-brand/60 px-6 text-sm font-semibold text-brand">Back to profile</Link>
        </div>
      </section>
    );
  }

  return (
    <section className="px-4 pb-24 pt-28 sm:px-6 sm:pt-32 lg:px-8">
      <div className="mx-auto max-w-3xl">
        <div className="flex items-center gap-4">
          {p.photos?.[0] && <img src={p.photos[0]} alt="" className="h-20 w-16 rounded-xl object-cover" />}
          <div>
            <p className="text-xs font-semibold uppercase tracking-eyebrow text-brand">Book through Instant Production</p>
            <h1 className="mt-1 text-3xl font-semibold text-white">Book {display}</h1>
            <p className="text-zinc-400">{p.category} · {p.city}</p>
          </div>
        </div>
        <p className="mt-6 max-w-2xl text-zinc-400">
          Instant Production manages bookings, contracts and payments for every artist in our network. Tell us about your project and we will confirm
          {' '}{p.firstName}'s availability, share their full portfolio and send a quote.
        </p>

        <form onSubmit={submit} noValidate className="mt-8 space-y-5 rounded-panel border border-white/10 bg-white/[0.03] p-5 sm:p-8">
          <input type="text" name="website" value={f.website} onChange={set('website')} tabIndex={-1} autoComplete="off" aria-hidden="true" className="hidden" />
          <div className="grid gap-5 sm:grid-cols-2">
            <div>
              <label htmlFor="b-name" className={labelCls}>Your name<Req /></label>
              <input id="b-name" className={input} value={f.name} onChange={set('name')} autoComplete="name" />
              <Err msg={errors.name} />
            </div>
            <div>
              <label htmlFor="b-company" className={labelCls}>Company / brand</label>
              <input id="b-company" className={input} value={f.company} onChange={set('company')} autoComplete="organization" />
            </div>
            <div>
              <label htmlFor="b-email" className={labelCls}>Work email<Req /></label>
              <input id="b-email" type="email" className={input} value={f.email} onChange={set('email')} autoComplete="email" />
              <Err msg={errors.email} />
            </div>
            <div>
              <label htmlFor="b-phone" className={labelCls}>Phone / WhatsApp<Req /></label>
              <input id="b-phone" type="tel" className={input} value={f.phone} onChange={set('phone')} autoComplete="tel" />
              <Err msg={errors.phone} />
            </div>
          </div>
          <div>
            <label htmlFor="b-project" className={labelCls}>About the project<Req /></label>
            <textarea id="b-project" rows={5} className={input} value={f.project} onChange={set('project')}
              placeholder="What it is (ad film, reel, event, campaign…), the role, deliverables and where it will run." />
            <Err msg={errors.project} />
          </div>
          <div className="grid gap-5 sm:grid-cols-2">
            <div>
              <label htmlFor="b-dates" className={labelCls}>Shoot / event dates</label>
              <input id="b-dates" className={input} value={f.dates} onChange={set('dates')} placeholder="e.g. 15–16 Jan, Mumbai" />
            </div>
            <div>
              <label htmlFor="b-budget" className={labelCls}>Budget range</label>
              <input id="b-budget" className={input} value={f.budget} onChange={set('budget')} placeholder="e.g. ₹25,000–50,000" />
            </div>
          </div>
          {status.state === 'error' && <p role="alert" className="rounded-xl bg-red-500/10 p-3 text-sm text-red-300">{status.message}</p>}
          <button type="submit" disabled={status.state === 'sending'}
            className="inline-flex min-h-[52px] w-full items-center justify-center rounded-full bg-brand px-8 font-semibold text-black transition hover:bg-brand-400 disabled:opacity-60">
            {status.state === 'sending' ? 'Sending…' : `Request to book ${p.firstName}`}
          </button>
        </form>
      </div>
    </section>
  );
}
