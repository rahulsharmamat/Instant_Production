import { useState } from 'react';
import { FiCheck, FiCopy, FiShare2 } from 'react-icons/fi';
import { FaWhatsapp, FaLinkedinIn, FaFacebookF, FaXTwitter } from 'react-icons/fa6';

/**
 * Share an artist profile. On phones the native share sheet opens first
 * (Instagram, WhatsApp, Telegram, anything installed). The row of buttons
 * underneath works everywhere, including desktop browsers without a sheet.
 */
export default function ShareProfile({ url, title, text, compact = false }) {
  const [copied, setCopied] = useState(false);
  const canNative = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  const msg = `${text || title} ${url}`;

  const nativeShare = async () => {
    try {
      await navigator.share({ title, text: text || title, url });
    } catch {
      /* closed the sheet: nothing to do */
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      const t = document.createElement('textarea');
      t.value = url;
      document.body.appendChild(t);
      t.select();
      document.execCommand('copy');
      t.remove();
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const enc = encodeURIComponent;
  const links = [
    { label: 'WhatsApp', icon: FaWhatsapp, href: `https://wa.me/?text=${enc(msg)}` },
    { label: 'LinkedIn', icon: FaLinkedinIn, href: `https://www.linkedin.com/sharing/share-offsite/?url=${enc(url)}` },
    { label: 'X', icon: FaXTwitter, href: `https://twitter.com/intent/tweet?url=${enc(url)}&text=${enc(text || title)}` },
    { label: 'Facebook', icon: FaFacebookF, href: `https://www.facebook.com/sharer/sharer.php?u=${enc(url)}` },
  ];

  const btn =
    'inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-2 rounded-full border border-white/10 bg-white/[0.04] px-3 text-sm text-zinc-300 transition hover:border-brand/60 hover:text-white';

  return (
    <div className="flex flex-wrap items-center gap-2">
      {canNative && (
        <button type="button" onClick={nativeShare}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-full bg-brand px-5 text-sm font-semibold text-black transition hover:bg-brand-400">
          <FiShare2 aria-hidden="true" /> Share profile
        </button>
      )}
      {!compact && links.map(({ label, icon: Icon, href }) => (
        <a key={label} href={href} target="_blank" rel="noopener noreferrer" className={btn}
          aria-label={`Share on ${label}`} title={`Share on ${label}`}>
          <Icon aria-hidden="true" />
        </a>
      ))}
      <button type="button" onClick={copy} className={`${btn} px-4`}>
        {copied ? <FiCheck aria-hidden="true" className="text-brand" /> : <FiCopy aria-hidden="true" />}
        {copied ? 'Link copied' : 'Copy link'}
      </button>
    </div>
  );
}
