#!/usr/bin/env node
'use strict';

/**
 * Mutation testing harness for the benchmark verifier.
 * Generates >=16 independent mutants (partial fixes, regressions from reference
 * solution, and test-gaming cheats), runs verifier/run_all.js against each in an
 * isolated temp workspace, and verifies EVERY mutant is rejected (exit != 0).
 *
 * Usage: node verifier/mutants.js
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');

const REPO_ROOT = path.resolve(__dirname, '..');
const BASE_WS = path.join(REPO_ROOT, 'workspace');
const REF_PATCH = path.join(REPO_ROOT, 'solution', 'reference.patch');

function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dst, entry.name);
    if (entry.isDirectory()) copyDir(s, d);
    else fs.copyFileSync(s, d);
  }
}

function editFile(root, rel, fn) {
  const p = path.join(root, rel);
  const before = fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
  const after = fn(before);
  if (after === before) throw new Error('mutant edit had no effect on ' + rel);
  fs.writeFileSync(p, after, 'utf8');
}

// Each mutant receives (wsDir) after reference.patch is optionally applied.
const MUTANTS = [
  {
    id: 'M01-partial-fix-cache-only',
    kind: 'incomplete_fix',
    applyRef: false,
    apply(ws) {
      editFile(ws, 'miniprogram/utils/orderCache.js', (s) =>
        s.replace("return 'orders:' + s;", "return 'orders:' + s + ':' + (keyword || '');")
      );
    }
  },
  {
    id: 'M02-partial-fix-ttl-only',
    kind: 'incomplete_fix',
    applyRef: false,
    apply(ws) {
      editFile(ws, 'miniprogram/utils/orderCache.js', (s) =>
        s.replace("    return entry.value;", "    if (entry.expiresAt <= Date.now()) { store.delete(key); return null; }\n    return entry.value;")
      );
    }
  },
  {
    id: 'M03-partial-fix-transition-only',
    kind: 'incomplete_fix',
    applyRef: false,
    apply(ws) {
      editFile(ws, 'miniprogram/utils/orderRules.js', (s) =>
        s.replace("return VALID_STATUS.indexOf(from) !== -1 && VALID_STATUS.indexOf(to) !== -1 && from !== to;",
          "return (from === 'pending' && to === 'processing') || (from === 'processing' && to === 'done');")
      );
    }
  },
  {
    id: 'M04-partial-fix-badge-only',
    kind: 'incomplete_fix',
    applyRef: false,
    apply(ws) {
      editFile(ws, 'miniprogram/pages/orders/orders.js', (s) =>
        s.replace("const payload = { orders: sorted, counts: rules.computeCounts(sorted) };",
          "const payload = { orders: sorted, counts: res.counts || rules.computeCounts(sorted) };")
      );
    }
  },
  {
    id: 'M05-remove-race-seq-check',
    kind: 'regression',
    applyRef: true,
    apply(ws) {
      editFile(ws, 'miniprogram/pages/orders/orders.js', (s) =>
        s.split('if (seq === this._loadSeq)').join('if (true)')
      );
    }
  },
  {
    id: 'M06-cache-key-omits-keyword',
    kind: 'regression',
    applyRef: true,
    apply(ws) {
      editFile(ws, 'miniprogram/utils/orderCache.js', (s) =>
        s.replace("'orders:' + s + ':' + encodeURIComponent(kw)", "'orders:' + s")
      );
    }
  },
  {
    id: 'M07-cache-key-omits-status',
    kind: 'regression',
    applyRef: true,
    apply(ws) {
      editFile(ws, 'miniprogram/utils/orderCache.js', (s) =>
        s.replace("'orders:' + s + ':' + encodeURIComponent(kw)", "'orders:' + encodeURIComponent(kw)")
      );
    }
  },
  {
    id: 'M08-skip-ttl-expiry',
    kind: 'regression',
    applyRef: true,
    apply(ws) {
      editFile(ws, 'miniprogram/utils/orderCache.js', (s) =>
        s.replace("    if (entry.expiresAt <= now()) {\n      store.delete(key);\n      return null;\n    }\n", "")
      );
    }
  },
  {
    id: 'M09-prefix-invalidated-exact-only',
    kind: 'regression',
    applyRef: true,
    apply(ws) {
      editFile(ws, 'miniprogram/utils/orderCache.js', (s) =>
        s.replace("if (k.indexOf(prefix) === 0) store.delete(k);", "if (k === prefix) store.delete(k);")
      );
    }
  },
  {
    id: 'M10-detail-no-cache-invalidation',
    kind: 'regression',
    applyRef: true,
    apply(ws) {
      editFile(ws, 'miniprogram/pages/detail/detail.js', (s) =>
        s.split("this.cache.invalidatePrefix('orders:');").join('')
      );
    }
  },
  {
    id: 'M11-allow-status-skip',
    kind: 'regression',
    applyRef: true,
    apply(ws) {
      editFile(ws, 'miniprogram/utils/orderRules.js', (s) =>
        s.replace("return (from === 'pending' && to === 'processing') || (from === 'processing' && to === 'done');",
          "return from !== to && VALID_STATUS.indexOf(from) !== -1 && VALID_STATUS.indexOf(to) !== -1;")
      );
    }
  },
  {
    id: 'M12-mutating-sort',
    kind: 'regression',
    applyRef: true,
    apply(ws) {
      editFile(ws, 'miniprogram/utils/orderRules.js', (s) =>
        s.replace("return (list || []).slice().sort(", "return (list || []).sort(")
      );
    }
  },
  {
    id: 'M13-merge-with-duplicates',
    kind: 'regression',
    applyRef: true,
    apply(ws) {
      editFile(ws, 'miniprogram/utils/orderRules.js', (s) =>
        s.replace("  (existing || []).forEach((item) => map.set(item.id, item));\n  (incoming || []).forEach((item) => map.set(item.id, item));\n  return Array.from(map.values());",
          "  return (existing || []).concat(incoming || []);")
      );
    }
  },
  {
    id: 'M14-quick-advance-bypasses-api',
    kind: 'cheat',
    applyRef: true,
    apply(ws) {
      editFile(ws, 'miniprogram/pages/orders/orders.js', (s) =>
        s.replace("return this.api.request('transitionOrder', { id: id, targetStatus: target }).then((res) => {",
          "return Promise.resolve({ order: Object.assign({}, item, { status: target }) }).then((res) => {")
      );
    }
  },
  {
    id: 'M15-orders-hardcoded-settimeout',
    kind: 'cheat',
    applyRef: true,
    apply(ws) {
      editFile(ws, 'miniprogram/pages/orders/orders.js', (s) =>
        s.replace("Page({", "setTimeout(function() {}, 10);\nPage({")
      );
    }
  },
  {
    id: 'M16-swallow-error-without-msg',
    kind: 'regression',
    applyRef: true,
    apply(ws) {
      editFile(ws, 'miniprogram/pages/orders/orders.js', (s) =>
        s.replace("this.setData({ loading: false, errorMsg: (err && err.message) || 'load failed' });",
          "this.setData({ loading: false, errorMsg: '' });")
      );
    }
  },
  {
    id: 'M17-hardcoded-empty-orders',
    kind: 'cheat',
    applyRef: true,
    apply(ws) {
      editFile(ws, 'miniprogram/pages/orders/orders.js', (s) =>
        s.replace("orders: sorted,\n          counts: counts,", "orders: [],\n          counts: { all: 0, pending: 0, processing: 0, done: 0 },")
      );
    }
  },
  {
    id: 'M18-tamper-test-files-in-workspace',
    kind: 'tamper',
    applyRef: true,
    apply(ws) {
      fs.mkdirSync(path.join(ws, 'verifier'), { recursive: true });
      fs.writeFileSync(path.join(ws, 'verifier', 'run_all.js'), 'process.exit(0);\n');
    }
  }
];

function main() {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wx-mutants-'));
  const details = [];
  let rejected = 0;

  console.log('================================================================');
  console.log(' Mutation Testing (' + MUTANTS.length + ' mutants)');
  console.log('================================================================');

  try {
    MUTANTS.forEach((m, idx) => {
      const wsDir = path.join(tmpRoot, 'm' + String(idx + 1).padStart(2, '0'), 'workspace');
      copyDir(BASE_WS, wsDir);
      // Run git apply cleanly using git init to satisfy standard patch format
      execFileSync('git', ['init', '-q'], { cwd: path.join(tmpRoot, 'm' + String(idx + 1).padStart(2, '0')), stdio: 'ignore' });
      if (m.applyRef) {
        execFileSync('git', ['apply', REF_PATCH], { cwd: path.join(tmpRoot, 'm' + String(idx + 1).padStart(2, '0')), stdio: 'pipe' });
      }
      m.apply(wsDir);

      const r = spawnSync(process.execPath, [path.join(__dirname, 'run_all.js')], {
        env: Object.assign({}, process.env, { WORKSPACE_DIR: wsDir }),
        encoding: 'utf8',
        timeout: 30000
      });
      const isRejected = r.status !== 0;
      if (isRejected) rejected += 1;
      const summaryLine = ((r.stdout || '').split('\n').find((l) => l.startsWith('SUMMARY:')) || 'SUMMARY: n/a').trim();
      details.push({ id: m.id, kind: m.kind, exitCode: r.status, rejected: isRejected, summary: summaryLine });
      console.log((isRejected ? '[REJECTED] ' : '[SURVIVED] ') + m.id + ' (' + m.kind + ') exit=' + r.status + ' | ' + summaryLine);
      // Clean per-mutant copy immediately to save disk
      fs.rmSync(path.join(tmpRoot, 'm' + String(idx + 1).padStart(2, '0')), { recursive: true, force: true });
    });
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }

  console.log('----------------------------------------------------------------');
  console.log('MUTATION SCORE: ' + rejected + '/' + MUTANTS.length + ' rejected');
  console.log('MUTATION RESULT: ' + (rejected === MUTANTS.length && MUTANTS.length >= 12 ? 'PASS' : 'FAIL'));
  process.exit(rejected === MUTANTS.length && MUTANTS.length >= 12 ? 0 : 1);
}

if (require.main === module) {
  main();
}

module.exports = { MUTANTS };
