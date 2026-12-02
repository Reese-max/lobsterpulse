const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const QuotaCards = require('../src/quota-cards-lib.js');

const source = fs.readFileSync(require.resolve('../src/main.js'), 'utf8');
const now = 1700000000;

function runner(name, remaining_pct, raw = {}) {
  return { name, ok: true, raw: { remaining_pct, ...raw } };
}

function app(snapshots, history = {}) {
  const grid = { querySelector: () => null, querySelectorAll: () => [] };
  const bar = {};
  const context = vm.createContext({
    Date: { now: () => now * 1000 },
    document: {
      documentElement: { classList: { toggle() {} } },
      readyState: 'loading',
      addEventListener() {},
      getElementById: (id) => ({ 'trend-grid': grid, 'quota-bar': bar })[id],
    },
    window: { QuotaCards, __TAURI_INTERNALS__: { invoke: async (command) => {
      return { read_usage_snapshots: snapshots, get_live_quota_snapshot: snapshots.__live__,
        get_quota_history: history }[command];
    } } },
  });
  vm.runInContext(source, context);
  context.esc = String;
  return { context, grid, bar };
}

test('mixed quota snapshots retain runner freshness in the card and trend', async () => {
  const snapshots = {
    __local__: { updated_at: now - 3601, runners: [runner('claude', 5)] },
    __live__: { updated_at: now - 1, runners: [runner('copilot', 55), runner('devin', 7, { stale: true })] },
  };
  const history = {
    claude: [[now - 20, 8], [now - 10, 10]],
    copilot: [[now - 20, 53], [now - 10, 54]],
    devin: [[now - 20, 3], [now - 10, 6]],
  };
  const { context, grid, bar } = app(snapshots, history);
  await context.refreshQuotas();
  await context.renderTrendGrid();

  assert.deepEqual({ ...await context.loadCurrentTrendQuotaPctByRunner() }, { copilot: 55 });
  assert.match(bar.innerHTML, /class="quota-card stale" data-provider="claude"/);
  assert.match(bar.innerHTML, /class="quota-card stale" data-provider="devin"/);
  assert.match(bar.innerHTML, /class="quota-card" data-provider="copilot"/);
  assert.doesNotMatch(bar.innerHTML, /qc-warn/);
  assert.match(grid.innerHTML, /當前 <b>55%/);
  assert.match(grid.innerHTML, /最近樣本 <b>10%/);
  assert.match(grid.innerHTML, /最近樣本 <b>6%/);
  assert.doesNotMatch(grid.innerHTML, /當前 <b>(5|7)%/);
});

test('only fresh live model windows can supplement a local quota runner', () => {
  for (const [updated_at, stale, expected] of [[now, false, true], [now - 3601, false, false], [now, true, false]]) {
    const snapshots = {
      __local__: { updated_at: now - 1, runners: [runner('codex', 55)] },
      __live__: { updated_at, runners: [runner('codex', 15, {
        stale, models: [{ name: 'All models', wk_remaining: 15 }],
      })] },
    };
    const { context } = app(snapshots);
    const [codex] = context.selectQuotaSnapshot(snapshots).snap.runners;
    assert.equal(Array.isArray(codex.raw.models), expected);
  }
});
