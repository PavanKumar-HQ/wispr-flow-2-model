import test from 'node:test';
import assert from 'node:assert/strict';
import { getModelProfileMeta } from '../src/lib/modelProfiles.ts';

const SAMPLE_MODELS = [
  { id: 'whisper-small-en-q5_1', name: 'Small EN', size_bytes: 190 * 1024 * 1024, ram_estimate_mb: 390 },
  { id: 'whisper-base-en-q5_1', name: 'Base EN', size_bytes: 57 * 1024 * 1024, ram_estimate_mb: 130 },
  { id: 'whisper-base-q5_1', name: 'Base Multi', size_bytes: 59 * 1024 * 1024, ram_estimate_mb: 180 },
  { id: 'whisper-tiny-q5_1', name: 'Tiny', size_bytes: 32 * 1024 * 1024, ram_estimate_mb: 120 },
  { id: 'distil-whisper-small-en', name: 'Distil Small', size_bytes: 166 * 1024 * 1024, ram_estimate_mb: 350 },
  { id: 'distil-whisper-medium-en', name: 'Distil Medium', size_bytes: 400 * 1024 * 1024, ram_estimate_mb: 750 },
];

test('all known speech profiles use purpose-based titles and hide technical model IDs', () => {
  for (const model of SAMPLE_MODELS) {
    const meta = getModelProfileMeta(model);
    assert.ok(meta.title.length > 0, `Missing title for ${model.id}`);
    assert.doesNotMatch(meta.title, /whisper|distil|q5_1/i, `Technical model name leaked in title: ${meta.title}`);
    assert.doesNotMatch(meta.tag, /whisper|distil|q5_1/i, `Technical model ID leaked in tag: ${meta.tag}`);
    assert.match(meta.tag, /MB/, `Expected size info in tag for ${model.id}`);
  }
});
