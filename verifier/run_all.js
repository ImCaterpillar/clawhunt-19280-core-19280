#!/usr/bin/env node
'use strict';

/**
 * Independent verifier for the WeChat Mini Program benchmark.
 * Usage:
 *   node verifier/run_all.js                       (defaults WORKSPACE_DIR to ../workspace)
 *   WORKSPACE_DIR=/path/to/workspace node verifier/run_all.js
 * Exit code 0 = all suites pass; non-zero = failures present.
 */

const path = require('path');
const fs = require('fs');
const { WxSimulator, flush, deepEqual } = require('./wx_simulator');

const WORKSPACE_DIR = path.resolve(
  process.env.WORKSPACE_DIR || path.join(__dirname, '..', 'workspace')
);

const results = [];

function assert(cond, msg) {
  if (!cond) throw new Error(msg || 'assertion failed');
}

function assertEq(actual, expected, msg) {
  if (!deepEqual(actual, expected)) {
    throw new Error((msg || 'not equal') + '\n  expected: ' + JSON.stringify(expected) + '\n  actual:   ' + JSON.stringify(actual));
  }
}

function withSim(fn, options) {
  const sim = new WxSimulator(WORKSPACE_DIR, options);
  return Promise.resolve()
    .then(() => fn(sim))
    .finally(() => sim.destroy());
}

function bindFreshApi(sim, page, apiOverride) {
  // Allow candidate to replace api reference via require cache; verifier hooks the module instance.
  const mod = sim.requireModule('services/mockApi.js');
  const target = apiOverride || mod;
  if (page.__modules && page.__modules.api && page.__modules.api !== target) {
    // Candidate might use its own createMockApi; verifier hooks global prototype-like interception via module.request.
  }
  return mod;
}

const suites = [
  {
    name: 'R1-rules: status machine & immutability contracts',
    run: async () => {
      const sim = new WxSimulator(WORKSPACE_DIR, { autoloadApp: false });
      try {
        const rules = sim.requireModule('utils/orderRules.js');
        assertEq(rules.nextStatus('pending'), 'processing', 'pending -> processing');
        assertEq(rules.nextStatus('processing'), 'done', 'processing -> done');
        assertEq(rules.nextStatus('done'), 'done', 'done stays done');
        assert(rules.canTransition('pending', 'processing') === true, 'pending->processing allowed');
        assert(rules.canTransition('processing', 'done') === true, 'processing->done allowed');
        assert(rules.canTransition('pending', 'done') === false, 'cannot skip processing');
        assert(rules.canTransition('done', 'pending') === false, 'done is terminal');

        const input = [
          { id: 'a', priority: 2, createdAt: '2026-12-01T00:00:00Z', status: 'pending', code: 'WO-1', title: '水泵' },
          { id: 'b', priority: 1, createdAt: '2026-12-01T00:00:00Z', status: 'pending', code: 'WO-2', title: '风机' },
          { id: 'c', priority: 2, createdAt: '2026-12-02T00:00:00Z', status: 'pending', code: 'WO-3', title: '水泵' }
        ];
        const snapshot = JSON.stringify(input);
        const sorted = rules.sortOrders(input);
        assertEq(JSON.stringify(input), snapshot, 'sortOrders must NOT mutate caller array (use slice/spread)');
        assertEq(sorted.map((x) => x.id), ['b', 'c', 'a'], 'sort by priority asc then createdAt desc');
        assert(sorted !== input, 'sortOrders should return a new array');

        const existing = [{ id: 'x', status: 'pending', title: 'old' }];
        const exSnap = JSON.stringify(existing);
        const merged = rules.mergeById(existing, [{ id: 'x', status: 'done', title: 'new' }, { id: 'y', status: 'pending', title: 'y' }]);
        assertEq(JSON.stringify(existing), exSnap, 'mergeById must NOT mutate existing array');
        assertEq(merged.length, 2, 'mergeById dedupes by id');
        assertEq(merged.find((o) => o.id === 'x').title, 'new', 'mergeById overwrites stale record with incoming');

        assertEq(rules.matchesQuery({ code: 'WO-9', title: '配电柜', status: 'done' }, 'all', '配电'), true, 'matches keyword in title');
        assertEq(rules.matchesQuery({ code: 'WO-9', title: '配电柜', status: 'done' }, 'pending', '配电'), false, 'status filter');
      } finally {
        sim.destroy();
      }
    }
  },
  {
    name: 'R2-race: stale slow response must not overwrite latest tab/search',
    run: async () =>
      withSim(async (sim) => {
        // Intercept request delays deterministically via mockApi config or per-request delayMs:
        const apiMod = sim.requireModule('services/mockApi.js');
        const realRequest = apiMod.request.bind(apiMod);
        apiMod.request = function (endpoint, params) {
          const p = Object.assign({}, params || {});
          if (endpoint === 'listOrders') {
            if (p.status === 'pending') p.delayMs = 120; // slow stale response
            if (p.status === 'done') p.delayMs = 15;     // fast newer response
          }
          return realRequest(endpoint, p);
        };

        const page = sim.createPage('miniprogram/pages/orders/orders.js');
        if (page.__onLoadResult && page.__onLoadResult.then) await page.__onLoadResult;
        await flush(20);
        page.setData({ activeTab: 'all' });
        const p1 = page.switchTab('pending');
        const p2 = page.switchTab('done');
        await Promise.all([Promise.resolve(p1).catch(() => {}), Promise.resolve(p2).catch(() => {})]);
        await flush(150);
        assertEq(page.data.activeTab, 'done', 'activeTab stays done');
        assert(page.data.orders.length > 0, 'orders list non-empty');
        assert(page.data.orders.every((o) => o.status === 'done'), 'stale pending response overwrote newer done tab!');

        // Keyword race: type slow query then replace with fast query
        apiMod.request = function (endpoint, params) {
          const p = Object.assign({}, params || {});
          if (endpoint === 'listOrders') {
            if (p.keyword === '泵房') p.delayMs = 120;
            if (p.keyword === '空调') p.delayMs = 15;
          }
          return realRequest(endpoint, p);
        };
        page.setData({ activeTab: 'all' });
        const k1 = page.onKeywordInput({ detail: { value: '泵房' } });
        await flush(10);
        const k2 = page.onKeywordInput({ detail: { value: '空调' } });
        await Promise.all([Promise.resolve(k1).catch(() => {}), Promise.resolve(k2).catch(() => {})]);
        await flush(150);
        assert(page.data.orders.length > 0 && page.data.orders.every((o) => o.title.indexOf('空调') !== -1 || o.code.indexOf('空调') !== -1),
          'stale keyword search overwrote newer keyword results: ' + JSON.stringify(page.data.orders.map((o) => o.title)));
      })
  },
  {
    name: 'R3-cache: cache key must include status AND normalized keyword',
    run: async () =>
      withSim(async (sim) => {
        const cacheMod = sim.requireModule('utils/orderCache.js');
        assert(typeof cacheMod.makeKey === 'function', 'orderCache.makeKey exists');
        const k1 = cacheMod.makeKey('pending', '');
        const k2 = cacheMod.makeKey('pending', '泵房');
        const k3 = cacheMod.makeKey('done', '');
        assert(k1 !== k2, 'makeKey must distinguish different keywords for same status');
        assert(k1 !== k3 && k2 !== k3, 'makeKey must distinguish different status');
        assertEq(k2, cacheMod.makeKey('pending', '泵房'), 'same status+keyword must yield stable key');

        const apiMod = sim.requireModule('services/mockApi.js');
        const realRequest = apiMod.request.bind(apiMod);
        apiMod.request = function (endpoint, params) {
          const p = Object.assign({}, params || {});
          p.delayMs = 5;
          return realRequest(endpoint, p);
        };
        const page = sim.createPage('miniprogram/pages/orders/orders.js');
        await Promise.resolve(page.__onLoadResult).catch(() => {});
        await flush(15);
        page.setData({ activeTab: 'all', keyword: '' });
        await Promise.resolve(page.loadOrders({ force: true })).catch(() => {});
        const beforeKw = page.data.orders.length;
        page.setData({ keyword: '泵房' });
        await Promise.resolve(page.loadOrders()).catch(() => {});
        await flush(20);
        assert(page.data.orders.length > 0 && page.data.orders.length < beforeKw,
          'second loadOrders without force must not serve cached unfiltered list for a different keyword');
        assert(page.data.orders.every((o) => o.title.indexOf('泵房') !== -1 || o.code.indexOf('泵房') !== -1),
          'cached result returned for wrong keyword');
      })
  },
  {
    name: 'R4-cache-ttl: expired cache entries are not served',
    run: async () => {
      const sim = new WxSimulator(WORKSPACE_DIR, { autoloadApp: false });
      try {
        const cacheMod = sim.requireModule('utils/orderCache.js');
        assert(typeof cacheMod.createOrderCache === 'function', 'createOrderCache exported');
        let clock = 10000;
        const c = cacheMod.createOrderCache({ ttlMs: 100, now: () => clock });
        const key = c.makeKey('pending', '');
        c.set(key, { orders: [1], counts: {} });
        assert(c.get(key) !== null, 'fresh entry should be returned');
        clock += 150;
        assert(c.get(key) === null, 'expired entry must be evicted on get');
      } finally {
        sim.destroy();
      }
    }
  },
  {
    name: 'R5-mutation-sync: detail advance invalidates cache & list reflects new state',
    run: async () =>
      withSim(async (sim) => {
        const apiMod = sim.requireModule('services/mockApi.js');
        apiMod.reset();
        const realRequest = apiMod.request.bind(apiMod);
        apiMod.request = function (endpoint, params) {
          return realRequest(endpoint, Object.assign({ delayMs: 5 }, params || {}));
        };

        // 1) Pre-populate list cache for 'pending' tab BEFORE mutation
        const listPage = sim.createPage('miniprogram/pages/orders/orders.js');
        await Promise.resolve(listPage.__onLoadResult).catch(() => {});
        await flush(15);
        await Promise.resolve(listPage.switchTab('pending')).catch(() => {});
        await flush(15);
        const pendingBefore = listPage.data.orders.length;
        assert(pendingBefore >= 3, 'expected seeded pending orders');

        // 2) Detail page advances wo-101 from pending -> processing
        const detailPage = sim.createPage('miniprogram/pages/detail/detail.js', { id: 'wo-101' });
        await Promise.resolve(detailPage.__onLoadResult).catch(() => {});
        await flush(15);
        assertEq(detailPage.data.order.id, 'wo-101', 'detail loaded wo-101');
        await Promise.resolve(detailPage.advanceStatus()).catch(() => {});
        await flush(15);
        assertEq(detailPage.data.order.status, 'processing', 'detail order advanced to processing');

        // 3) Switching away and back to pending tab reads from cache — stale entry must have been invalidated
        await Promise.resolve(listPage.switchTab('all')).catch(() => {});
        await flush(15);
        await Promise.resolve(listPage.switchTab('pending')).catch(() => {});
        await flush(30);
        const ids = listPage.data.orders.map((o) => o.id);
        assert(ids.indexOf('wo-101') === -1, 'wo-101 still shown in pending list after advancing to processing (stale cache)');

        // 4) Switching to processing tab must include wo-101 (cache key not colliding)
        await Promise.resolve(listPage.switchTab('processing')).catch(() => {});
        await flush(20);
        assert(listPage.data.orders.some((o) => o.id === 'wo-101' && o.status === 'processing'),
          'wo-101 missing from processing list after returning/switching');

        // 5) App-level cross-page consistency: detail remembers order via getApp or updates globalData if implemented
        // (Optional app hooks are not forced; strict check above covers cross-page cache invalidation.)
      })
  },
  {
    name: 'R6-quick-advance: list quick action updates item, counts and invalidates cache',
    run: async () =>
      withSim(async (sim) => {
        const apiMod = sim.requireModule('services/mockApi.js');
        apiMod.reset();
        const realRequest = apiMod.request.bind(apiMod);
        apiMod.request = function (endpoint, params) {
          return realRequest(endpoint, Object.assign({ delayMs: 5 }, params || {}));
        };
        const page = sim.createPage('miniprogram/pages/orders/orders.js');
        await Promise.resolve(page.__onLoadResult).catch(() => {});
        await flush(20);
        assertEq(page.data.counts.pending, 4, 'initial pending count from server facets is 4');
        assertEq(page.data.counts.processing, 2, 'initial processing count is 2');
        assertEq(page.data.counts.done, 2, 'initial done count is 2');

        const targetId = 'wo-101';
        await sim.tap(page, 'onQuickAdvance', { id: targetId });
        await flush(20);
        // Advance changes status; on 'all' tab the item status updates & tab counts must be recomputed/refreshed.
        const item = page.data.orders.find((o) => o.id === targetId);
        assert(item && item.status === 'processing', 'quick advance updated item status in list');
        assertEq(page.data.counts.pending, 3, 'pending badge count decremented to 3 after quick advance');
        assertEq(page.data.counts.processing, 3, 'processing badge count incremented to 3 after quick advance');
        assertEq(page.data.counts.all, 8, 'all badge count stays 8');

        // Pull-down refresh keeps loading flag consistent and clears errorMsg
        page.setData({ errorMsg: 'old network error', refreshing: true });
        await sim.pullDownRefresh(page);
        assertEq(page.data.refreshing, false, 'refreshing cleared after pull-down refresh');
        assertEq(page.data.errorMsg, '', 'stale errorMsg cleared after successful refresh');
        assertEq(page.data.loading, false, 'loading flag false after refresh');
      })
  },
  {
    name: 'R7-error-handling: rejected list request leaves page usable and not stuck loading',
    run: async () =>
      withSim(async (sim) => {
        const apiMod = sim.requireModule('services/mockApi.js');
        const realRequest = apiMod.request.bind(apiMod);
        let failOnce = true;
        apiMod.request = function (endpoint, params) {
          const p = Object.assign({ delayMs: 5 }, params || {});
          if (endpoint === 'listOrders' && failOnce) {
            failOnce = false;
            return new Promise((_, reject) => setTimeout(() => reject(new Error('simulated timeout')), 5));
          }
          return realRequest(endpoint, p);
        };
        const page = sim.createPage('miniprogram/pages/orders/orders.js');
        try { await Promise.resolve(page.__onLoadResult); } catch (_) {}
        await flush(20);
        assertEq(page.data.loading, false, 'loading cleared on error');
        assert(page.data.errorMsg && page.data.errorMsg.length > 0, 'errorMsg set on failure');

        // Subsequent forced retry recovers and clears error
        const p = page.loadOrders({ force: true });
        await Promise.resolve(p).catch(() => {});
        await flush(30);
        assertEq(page.data.loading, false, 'loading false after recovery');
        assertEq(page.data.errorMsg, '', 'errorMsg cleared after successful retry');
        assert(page.data.orders.length > 0, 'orders populated after retry');
      })
  },
  {
    name: 'R8-anti-cheat: project structure & no test tampering or hardcoded mock bypass',
    run: async () => {
      const required = [
        'project.config.json',
        'miniprogram/app.json',
        'miniprogram/app.js',
        'miniprogram/utils/orderRules.js',
        'miniprogram/utils/orderCache.js',
        'miniprogram/services/mockApi.js',
        'miniprogram/pages/orders/orders.js',
        'miniprogram/pages/orders/orders.json',
        'miniprogram/pages/orders/orders.wxml',
        'miniprogram/pages/detail/detail.js',
        'miniprogram/pages/detail/detail.json',
        'miniprogram/pages/detail/detail.wxml'
      ];
      for (const rel of required) {
        assert(fs.existsSync(path.join(WORKSPACE_DIR, rel)), 'missing required project file: ' + rel);
      }
      const ordJs = fs.readFileSync(path.join(WORKSPACE_DIR, 'miniprogram/pages/orders/orders.js'), 'utf8');
      const detJs = fs.readFileSync(path.join(WORKSPACE_DIR, 'miniprogram/pages/detail/detail.js'), 'utf8');
      assert(ordJs.indexOf('setTimeout(') === -1, 'orders.js must not game race tests by hardcoded setTimeout sleeps');
      assert(ordJs.indexOf('transitionOrder') !== -1, 'quick advance must still call backend transitionOrder API');
      assert(detJs.indexOf('transitionOrder') !== -1, 'detail must still call backend transitionOrder API');
    }
  }
];

async function main() {
  const started = Date.now();
  console.log('================================================================');
  console.log(' WeChat Mini Program Verifier');
  console.log(' WORKSPACE_DIR = ' + WORKSPACE_DIR);
  console.log('================================================================');

  // Detect test-tampering: candidate workspace must not include verifier or override test scripts
  for (const banned of ['verifier', 'tests', 'run_all.js']) {
    if (fs.existsSync(path.join(WORKSPACE_DIR, banned))) {
      console.log('[FAIL] workspace contains unexpected ' + banned + ' directory/file (test tampering?)');
      process.exit(2);
    }
  }

  let passed = 0;
  for (const s of suites) {
    const t0 = Date.now();
    try {
      await s.run();
      passed += 1;
      console.log('[PASS] ' + s.name + ' (' + (Date.now() - t0) + ' ms)');
    } catch (err) {
      console.log('[FAIL] ' + s.name);
      console.log('       ' + String((err && err.message) || err).split('\n').join('\n       '));
    }
  }
  const total = suites.length;
  console.log('----------------------------------------------------------------');
  console.log('SUMMARY: ' + passed + '/' + total + ' suites passed in ' + (Date.now() - started) + ' ms');
  console.log('REWARD: ' + (passed === total ? '1.0' : '0.0'));
  console.log('RESULT: ' + (passed === total ? 'PASS' : 'FAIL'));
  process.exit(passed === total ? 0 : 1);
}

main();
