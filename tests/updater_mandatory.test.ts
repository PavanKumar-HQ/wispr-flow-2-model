import test from 'node:test';
import assert from 'node:assert/strict';
import { compareSemver, isUpdateRequired, executeMandatoryUpdate } from '../src/lib/updaterCore.ts';

test('compareSemver and isUpdateRequired detect newer versions accurately', () => {
  assert.equal(compareSemver('0.1.6', '0.1.0'), 1);
  assert.equal(compareSemver('0.1.6', '0.1.6'), 0);
  assert.equal(compareSemver('0.1.5', '0.1.6'), -1);
  assert.equal(isUpdateRequired('0.1.0', '0.1.6'), true);
  assert.equal(isUpdateRequired('0.1.6', 'v0.1.6'), false);
});

test('executeMandatoryUpdate keeps available=true even if downloadAndInstall fails', async () => {
  let detectedVersion = '';
  const res = await executeMandatoryUpdate({
    checkFn: async () => ({
      available: true,
      version: '0.1.6',
      body: 'New release',
      downloadAndInstall: async () => {
        throw new Error('Unsigned bundle cannot auto-replace');
      },
    }),
    relaunchFn: async () => {},
    onDetected: (v) => {
      detectedVersion = v;
    },
  });

  assert.equal(detectedVersion, '0.1.6');
  assert.equal(res.available, true);
  assert.equal(res.version, '0.1.6');
  assert.equal(res.downloaded, false);
  assert.match(res.error ?? '', /Unsigned bundle/);
});

test('executeMandatoryUpdate downloads, installs, and triggers relaunch on success', async () => {
  let relaunched = false;
  const res = await executeMandatoryUpdate({
    checkFn: async () => ({
      available: true,
      version: '0.1.6',
      body: 'Fixes',
      downloadAndInstall: async (cb) => {
        cb?.({ event: 'Started', data: { contentLength: 100 } });
        cb?.({ event: 'Progress', data: { chunkLength: 100 } });
        cb?.({ event: 'Finished', data: {} });
      },
    }),
    relaunchFn: async () => {
      relaunched = true;
    },
  });

  assert.equal(res.available, true);
  assert.equal(res.downloaded, true);
  assert.equal(relaunched, true);
});
