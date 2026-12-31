export type ModelProfileIconKey = 'shieldCheck' | 'gauge' | 'globe' | 'cpu' | 'shield';

export interface ModelProfileMeta {
  title: string;
  tag: string;
  iconKey: ModelProfileIconKey;
}

interface ProfileSpec {
  title: string;
  category: string;
  iconKey: ModelProfileIconKey;
}

const PROFILE_SPECS: Record<string, ProfileSpec> = {
  'whisper-small-en-q5_1': {
    title: 'Developer & Technical Precision',
    category: 'English • Code & Docs',
    iconKey: 'shieldCheck',
  },
  'whisper-base-en-q5_1': {
    title: 'Instant Everyday Chat & Notes',
    category: 'English • Low Latency',
    iconKey: 'gauge',
  },
  'whisper-base-q5_1': {
    title: 'Indic & Multi-Language',
    category: 'Multilingual • Balanced',
    iconKey: 'globe',
  },
  'whisper-tiny-q5_1': {
    title: 'Ultra-Low Power Battery Saver',
    category: 'English • Minimal Battery',
    iconKey: 'cpu',
  },
  'distil-whisper-small-en': {
    title: 'Fast Long Dictations (6× Speed)',
    category: 'English • Long-Form',
    iconKey: 'gauge',
  },
  'distil-whisper-medium-en': {
    title: 'Studio Maximum Accuracy',
    category: 'English • High Accuracy',
    iconKey: 'shield',
  },
};

/** Maps a speech model record to a purpose-first display title and human-readable tag. */
export function getModelProfileMeta(model: {
  id: string;
  name: string;
  size_bytes: number;
  ram_estimate_mb: number;
}): ModelProfileMeta {
  const sizeMb = Math.round(model.size_bytes / (1024 * 1024));
  const spec = PROFILE_SPECS[model.id];

  if (spec) {
    return {
      title: spec.title,
      tag: `${spec.category} • ${sizeMb} MB • ~${model.ram_estimate_mb} MB RAM`,
      iconKey: spec.iconKey,
    };
  }

  return {
    title: model.name,
    tag: `${sizeMb} MB • ~${model.ram_estimate_mb} MB RAM`,
    iconKey: 'globe',
  };
}
