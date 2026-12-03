// Artist types and the follow-up questions each one must answer.
// Shared by the sign-up form (src/pages/ArtistSignup.jsx) and the API
// (api/artists.js), so the form and the server always agree on what is
// required. Every follow-up below is mandatory for its type.

export const EXPERIENCE = ['Fresher', 'Experienced'];

export const LANGUAGES = [
  'Hindi', 'English', 'Punjabi', 'Marathi', 'Gujarati', 'Bengali',
  'Tamil', 'Telugu', 'Kannada', 'Malayalam', 'Urdu', 'Bhojpuri',
];

export const ARTIST_TYPES = {
  'Content Creator': {
    typesLabel: 'Your content niche',
    typesHint: 'Pick everything you regularly create.',
    types: ['Comedy', 'Lifestyle', 'Fashion', 'Beauty', 'Food', 'Travel', 'Tech', 'Finance', 'Fitness', 'Education', 'Gaming', 'Parenting', 'Relationships', 'Motivation'],
    languages: false,
  },
  Actor: {
    typesLabel: 'What kind of acting',
    typesHint: 'Pick every kind you have done or want to do.',
    types: ['Theatre', 'Commercial / Ads', 'Film', 'TV / OTT / Web series', 'Short films', 'Dubbing'],
    languages: true,
    languagesLabel: 'Languages you can act in',
  },
  Model: {
    typesLabel: 'What kind of modelling',
    typesHint: 'Pick every kind you do.',
    types: ['Print', 'Ramp / Runway', 'Commercial', 'Fashion', 'E-commerce / Catalogue', 'Fitness', 'Hand / Parts'],
    languages: false,
  },
  'Anchor / Host': {
    typesLabel: 'What kind of hosting',
    typesHint: 'Pick every kind you do.',
    types: ['Events / Stage', 'Corporate', 'TV / News', 'Digital / YouTube', 'Finance / Fintech', 'Weddings', 'Sports'],
    languages: true,
    languagesLabel: 'Languages you can host in',
  },
  'Voice-over Artist': {
    typesLabel: 'What kind of voice work',
    typesHint: 'Pick every kind you do.',
    types: ['Ads / Commercials', 'Dubbing', 'Explainers / E-learning', 'Audiobooks', 'Animation / Characters', 'IVR / Announcements', 'Podcasts'],
    languages: true,
    languagesLabel: 'Languages you record in',
  },
  Dancer: {
    typesLabel: 'Your dance styles',
    typesHint: 'Pick every style you perform.',
    types: ['Bollywood', 'Hip-hop', 'Contemporary', 'Classical (Kathak, Bharatanatyam…)', 'Folk', 'Freestyle', 'Choreography'],
    languages: false,
  },
  'Stand-up Comedian': {
    typesLabel: 'What kind of comedy',
    typesHint: 'Pick every kind you perform.',
    types: ['Stand-up', 'Improv', 'Sketch / Skits', 'Hosting / MC', 'Corporate shows', 'Roasts'],
    languages: true,
    languagesLabel: 'Languages you perform in',
  },
  Musician: {
    typesLabel: 'What you do in music',
    typesHint: 'Pick everything that applies.',
    types: ['Singer', 'Instrumentalist', 'Composer / Producer', 'Rapper', 'Band', 'DJ', 'Jingles'],
    languages: false,
  },
  Other: {
    typesLabel: null,
    types: [],
    languages: false,
    describe: true,
  },
};

export const CATEGORIES = Object.keys(ARTIST_TYPES);

/* Validates and cleans the follow-up answers for one artist type.
   Returns { details, errors }. Errors are keyed details.experience,
   details.types, details.languages. */
export function checkDetails(category, raw) {
  const spec = ARTIST_TYPES[category];
  const errors = {};
  const src = raw && typeof raw === 'object' ? raw : {};
  const clean = (v, max) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').slice(0, max) : '');
  const details = { experience: '', types: [], typesOther: '', languages: [], languagesOther: '' };
  if (!spec) return { details, errors };

  details.experience = EXPERIENCE.includes(src.experience) ? src.experience : '';
  if (!details.experience) errors['details.experience'] = 'Choose fresher or experienced.';

  if (spec.types.length) {
    const picked = Array.isArray(src.types) ? src.types.filter((t) => spec.types.includes(t)) : [];
    details.types = [...new Set(picked)];
    details.typesOther = clean(src.typesOther, 80);
    if (!details.types.length && !details.typesOther) errors['details.types'] = `${spec.typesLabel}: pick at least one, or write your own.`;
  }

  if (spec.languages) {
    const picked = Array.isArray(src.languages) ? src.languages.filter((t) => LANGUAGES.includes(t)) : [];
    details.languages = [...new Set(picked)];
    details.languagesOther = clean(src.languagesOther, 80);
    if (!details.languages.length && !details.languagesOther) errors['details.languages'] = `${spec.languagesLabel}: pick at least one.`;
  }
  return { details, errors };
}

/* Short labels for display, e.g. ["Experienced", "Theatre", "Hindi"]. */
export function detailTags(details) {
  if (!details) return [];
  const t = [...(details.types || [])];
  if (details.typesOther) t.push(...details.typesOther.split(',').map((s) => s.trim()).filter(Boolean));
  return t;
}
