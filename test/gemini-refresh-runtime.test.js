const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');

const source = fs.readFileSync(require.resolve('../runtime/scripts/gemini-direct.js'), 'utf8');

function readWithRefresh(body) {
  const responses = [
    [401, '{}'], [200, body], [200, '{"buckets":[{"modelId":"gemini-pro","remainingFraction":0.25}]}'],
  ];
  const writes = [];
  const requests = [];
  let output;
  let exitCode = 0;
  return new Promise((resolve, reject) => {
    vm.runInNewContext(source, {
      require(name) {
        if (name === 'path') return require('node:path');
        if (name === 'fs') return {
          readFileSync: () => '{"access_token":"old-fixture","refresh_token":"refresh-fixture"}',
          writeFileSync: (_path, data) => writes.push(JSON.parse(data)),
        };
        assert.equal(name, 'https');
        return { request(options, handleResponse) {
          requests.push(options.hostname);
          const [statusCode, raw] = responses.shift();
          const response = Object.assign(new EventEmitter(), { statusCode });
          return Object.assign(new EventEmitter(), {
            setTimeout() {},
            write() {},
            end() {
              setImmediate(() => {
                try {
                  handleResponse(response);
                  response.emit('data', raw);
                  response.emit('end');
                } catch (error) {
                  reject(error);
                }
              });
            },
          });
        } };
      },
      Buffer, URL, URLSearchParams,
      process: { env: { USERPROFILE: '/fixture', GEMINI_CLIENT_ID: 'fixture' },
        exit(code) { exitCode = code; } },
      console: { log(value) { output = JSON.parse(value); } },
    }).then(() => resolve({ output, exitCode, writes, requests }), reject);
  });
}

test('malformed Gemini refresh JSON returns a structured failure without updating credentials', async () => {
  const { output, exitCode, writes, requests } = await readWithRefresh('{');

  assert.equal(exitCode, 1);
  assert.equal(output.ok, false);
  assert.match(output.error, /refresh/i);
  assert.deepEqual(writes, []);
  assert.equal(requests.length, 2);
});

test('Gemini refresh requires a nonempty string token before replacing stored credentials', async () => {
  for (const body of ['{}', '{"access_token":" "}', '{"access_token":48}', 'null']) {
    const { output, exitCode, writes, requests } = await readWithRefresh(body);
    assert.deepEqual(writes, []);
    assert.equal(exitCode, 1);
    assert.equal(output.ok, false);
    assert.equal(requests.length, 2);
  }
});

test('a valid Gemini refresh still stores the new token and retries quota', async () => {
  const { output, exitCode, writes, requests } = await readWithRefresh('{"access_token":"new-fixture"}');

  assert.equal(exitCode, 0);
  assert.equal(output.remaining_pct, 25);
  assert.equal(requests.length, 3);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].access_token, 'new-fixture');
  assert.equal(writes[0].refresh_token, 'refresh-fixture');
});
