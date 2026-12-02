const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');

const source = fs.readFileSync(require.resolve('../runtime/scripts/gemini-direct.js'), 'utf8');

async function readQuota(payload) {
  const response = Object.assign(new EventEmitter(), { statusCode: 200 });
  let output;
  let exitCode = 0;
  await vm.runInNewContext(source, {
    require(name) {
      if (name === 'path') return require('node:path');
      if (name === 'fs') return { readFileSync: () => '{"access_token":"fixture"}' };
      assert.equal(name, 'https');
      return { request(_options, handleResponse) {
        return Object.assign(new EventEmitter(), {
          setTimeout() {},
          write() {},
          end() {
            setImmediate(() => {
              handleResponse(response);
              response.emit('data', JSON.stringify(payload));
              response.emit('end');
            });
          },
        });
      } };
    },
    Buffer, URL,
    process: { env: { USERPROFILE: '/fixture', GEMINI_CLIENT_ID: 'fixture' },
      exit(code) { exitCode = code; } },
    console: { log(value) { output = JSON.parse(value); } },
  });
  return { output, exitCode };
}

test('Gemini reports exhausted and full quota from explicit fractions', async () => {
  const buckets = [
    { modelId: 'gemini-pro', remainingFraction: 0 },
    { modelId: 'gemini-flash', remainingFraction: 1 },
    { modelId: 'gemini-unknown' },
    { modelId: 'gemini-invalid', remainingFraction: 1.5 },
  ];
  const { output, exitCode } = await readQuota({ buckets });

  assert.equal(exitCode, 0);
  assert.equal(output.ok, true);
  assert.equal(output.remaining_pct, 0);
  assert.equal(output.models_count, 2);
  assert.equal(output.quota_lines, 'pro: 0% (?)\nflash: 100% (?)');
});

test('Gemini reports unavailable quota when no bucket has a valid fraction', async () => {
  for (const payload of [{}, { buckets: [] }, { buckets: [
    { modelId: 'gemini-pro', remainingFraction: '0.5' },
    { modelId: 'gemini-flash', remainingFraction: -0.2 },
  ] }]) {
    const { output, exitCode } = await readQuota(payload);
    assert.equal(exitCode, 1);
    assert.equal(output.ok, false);
    assert.equal(output.remaining_pct, undefined);
  }
});
