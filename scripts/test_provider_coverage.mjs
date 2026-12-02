import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";

const require = createRequire(import.meta.url);
const { build } = require("../src/provider-coverage.js");
const registry = JSON.parse(readFileSync(new URL("../src/provider-capabilities.json", import.meta.url), "utf8"));
const now = 1_780_000_000;
const enabled = { providers: Object.fromEntries(registry.providers.map(p => [p.id, { enabled: true }])) };
const detected = Object.fromEntries(registry.providers.filter(p => p.scope === "local_cli").map(p => [p.id, true]));

test("K0 receipt guard rejects invalid timestamps and incomplete exclusions", () => {
  const result = spawnSync("python", ["-X", "utf8", "-B", "-"], {
    cwd: new URL("..", import.meta.url),
    encoding: "utf8",
    input: `
import copy
import sys

sys.path.insert(0, 'scripts')
import k0_measure as measure
import k0_target_baseline_check as guard

registry = copy.deepcopy(measure.REGISTRY)
registry['providers'][-1]['lifecycle'] = 'deprecated'
receipt = measure.build_coverage_receipt('', {}, {}, None, registry=registry,
                                         timestamp='2026-09-26T12:00:00+0000')
assert guard.validate_receipt(receipt, registry) == []
problems = []
for timestamp in ('not-a-date', '2026-09-26T12:00:00', 123, True):
    invalid = {**receipt, 'timestamp': timestamp}
    if not any('timestamp' in error for error in guard.validate_receipt(invalid, registry)):
        problems.append(f'accepted timestamp {timestamp!r}')
for name, exclusions in (('registered', None), ('live_emitting', [None]),
                         ('live_emitting', receipt['dimensions']['live_emitting']['exclusions'] * 2)):
    invalid = copy.deepcopy(receipt)
    dimension = invalid['dimensions'][name]
    if exclusions is None:
        del dimension['exclusions']
    else:
        dimension['exclusions'] = exclusions
    try:
        errors = guard.validate_receipt(invalid, registry)
    except (AttributeError, TypeError) as error:
        problems.append(f'{name} exclusions raised {type(error).__name__}')
    else:
        if not any('exclusions' in error for error in errors):
            problems.append(f'accepted {name} exclusions {exclusions!r}')
assert not problems, '\\n'.join(problems)
`,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
});

test("registered is not live; disabled, external and unsupported stay visible", () => {
  const config = structuredClone(enabled);
  config.providers.mimo.enabled = false;
  const host = { ...detected, codex: false };
  const coverage = build(registry, config, { provider_totals: {}, sessions: [] }, {}, host, now);
  assert.equal(coverage.dimensions.registered.numerator, 13);
  assert.equal(coverage.dimensions.configured.numerator, 12);
  assert.equal(coverage.dimensions.liveEmitting.numerator, 0);
  assert.equal(coverage.dimensions.nonzeroSessions.numerator, 0);
  assert.equal(coverage.dimensions.quotaObservable.numerator, 0);
  assert.equal(coverage.rows.find(r => r.id === "mimo").healthStatus, "NOT_CONFIGURED");
  assert.equal(coverage.rows.find(r => r.id === "codex").healthStatus, "UNSUPPORTED_ON_THIS_HOST");
  assert.equal(coverage.rows.find(r => r.id === "irisx_bot").quotaStatus, "EXTERNAL_DEPENDENCY");
});

test("recent OpenAB hook is live while stale quota is not observable", () => {
  const state = {
    provider_totals: { irisx_bot: { events_total: 2, last_event_at: new Date((now - 10) * 1000).toISOString() } },
    sessions: [{ provider: "irisx_bot" }],
  };
  const snapshots = { irisx_bot: { updated_at: now - 90000,
    runners: [{ name: "claude", ok: true }] } };
  const coverage = build(registry, enabled, state, snapshots, detected, now);
  assert.equal(coverage.rows.find(r => r.id === "irisx_bot").healthStatus, "LIVE_EMITTING");
  assert.equal(coverage.rows.find(r => r.id === "irisx_bot").quotaStatus, "STALE");
  assert.equal(coverage.dimensions.liveEmitting.numerator, 1);
  assert.equal(coverage.dimensions.nonzeroSessions.numerator, 1);
  assert.equal(coverage.dimensions.quotaObservable.numerator, 0);
});

test("unavailable state and snapshots remain unknown, not zero coverage", () => {
  const coverage = build(registry, enabled, null, null, detected, now, false);
  assert.equal(coverage.dimensions.liveEmitting.numerator, null);
  assert.equal(coverage.dimensions.nonzeroSessions.numerator, null);
  assert.equal(coverage.dimensions.quotaObservable.numerator, null);
  assert.equal(coverage.rows.find(r => r.id === "cicx").healthStatus, "UNAVAILABLE");
});

test("unreadable snapshot files make quota coverage unknown without hiding healthy rows", () => {
  const snapshots = {
    __unavailable__: ["__local__", "irisx_bot"],
    cicx: { updated_at: now, runners: [{ name: "codex", ok: true }] },
  };
  const coverage = build(registry, enabled, { provider_totals: {}, sessions: [] }, snapshots, detected, now);
  const status = (id) => coverage.rows.find(row => row.id === id).quotaStatus;
  assert.equal(coverage.dimensions.quotaObservable.numerator, null);
  assert.equal(status("codex"), "UNAVAILABLE");
  assert.equal(status("irisx_bot"), "UNAVAILABLE");
  assert.equal(status("cicx"), "FRESH");
  assert.equal(status("mimo"), "EXTERNAL_DEPENDENCY");
});

test("deprecated provider requires explicit exclusion rather than disappearing", () => {
  const next = structuredClone(registry);
  next.providers.find(p => p.id === "mimo").lifecycle = "deprecated";
  const coverage = build(next, enabled, { provider_totals: {}, sessions: [] }, {}, detected, now);
  assert.equal(coverage.dimensions.registered.denominator, 13);
  assert.equal(coverage.dimensions.liveEmitting.denominator, 12);
  assert.deepEqual(coverage.dimensions.liveEmitting.exclusions,
    [{ id: "mimo", reason: "lifecycle:deprecated" }]);
});

test("quota coverage requires a successful runner and a valid observation timestamp", () => {
  for (const snapshot of [
    { updated_at: now, runners: [] },
    { updated_at: now, runners: [{ name: "codex", ok: false }] },
    { updated_at: now, runners: [{ name: "codex", ok: "true" }] },
    { updated_at: now + 10, runners: [{ name: "codex", ok: true }] },
  ]) {
    const coverage = build(registry, enabled, { provider_totals: {}, sessions: [] },
      { __local__: snapshot, irisx_bot: snapshot }, detected, now);
    assert.equal(coverage.dimensions.quotaObservable.numerator, 0, JSON.stringify(snapshot));
    assert.notEqual(coverage.rows.find(r => r.id === "irisx_bot").quotaStatus, "FRESH");
  }
  const snapshot = { updated_at: now - 10, runners: [{ name: "codex", ok: true }] };
  const coverage = build(registry, enabled, { provider_totals: {}, sessions: [] },
    { __local__: snapshot, irisx_bot: snapshot }, detected, now);
  assert.equal(coverage.dimensions.quotaObservable.numerator, 2);
});


test("future health timestamps never become live coverage or change other dimensions", () => {
  for (const lastEvent of [now + 10, new Date((now + 10) * 1000).toISOString()]) {
    const state = {
      provider_totals: { codex: { events_total: 1, last_event_at: lastEvent } },
      sessions: [{ provider: "codex" }],
    };
    const coverage = build(registry, enabled, state, {}, detected, now);
    const codex = coverage.rows.find(r => r.id === "codex");
    assert.equal(codex.live, false, String(lastEvent));
    assert.equal(codex.eventAgeSeconds, null);
    assert.notEqual(codex.healthStatus, "LIVE_EMITTING");
    assert.equal(coverage.dimensions.liveEmitting.numerator, 0);
    assert.equal(coverage.dimensions.liveEmitting.denominator, 13);
    assert.equal(coverage.dimensions.registered.numerator, 13);
    assert.equal(coverage.dimensions.configured.numerator, 13);
    assert.equal(coverage.dimensions.nonzeroSessions.numerator, 1);
    assert.equal(state.provider_totals.codex.last_event_at, lastEvent);
  }
  const recent = build(registry, enabled, {
    provider_totals: { codex: { events_total: 1, last_event_at: now - 10 } },
    sessions: [],
  }, {}, detected, now);
  assert.equal(recent.rows.find(r => r.id === "codex").healthStatus, "LIVE_EMITTING");
  assert.equal(recent.rows.find(r => r.id === "codex").eventAgeSeconds, 10);
  assert.equal(recent.dimensions.liveEmitting.numerator, 1);
});
