'use strict';

/**
 * Offline mock backend for facility work orders.
 * Contract:
 *  request('listOrders', { status, keyword, page, pageSize, delayMs })
 *    -> { list, total, counts, serverTime }
 *       `counts` is the status distribution of orders matching `keyword`
 *       across ALL statuses (ignoring `status` filter) — use it for tab badges.
 *  request('getOrder', { id, delayMs }) -> { order, serverTime }
 *  request('transitionOrder', { id, targetStatus, remark, delayMs }) -> { order, serverTime }
 */

const SEED_ORDERS = [
  { id: 'wo-101', code: 'WO-2026-101', title: '3号泵房压力巡检', status: 'pending', priority: 1, createdAt: '2026-12-20T08:00:00Z', assignee: '林工', location: 'B1泵房', remark: '' },
  { id: 'wo-102', code: 'WO-2026-102', title: '空调机房滤网更换', status: 'pending', priority: 3, createdAt: '2026-12-21T08:00:00Z', assignee: '周工', location: '2F机房', remark: '' },
  { id: 'wo-103', code: 'WO-2026-103', title: '配电柜红外测温', status: 'processing', priority: 2, createdAt: '2026-12-21T09:00:00Z', assignee: '陈工', location: '配电室', remark: '' },
  { id: 'wo-104', code: 'WO-2026-104', title: '冷却水塔补水阀检修', status: 'processing', priority: 1, createdAt: '2026-12-20T10:00:00Z', assignee: '林工', location: '屋面', remark: '' },
  { id: 'wo-105', code: 'WO-2026-105', title: '消防末端试水', status: 'done', priority: 2, createdAt: '2026-12-19T07:00:00Z', assignee: '吴工', location: '5F走道', remark: '正常' },
  { id: 'wo-106', code: 'WO-2026-106', title: '地下车库排风机异响', status: 'pending', priority: 2, createdAt: '2026-12-22T08:00:00Z', assignee: '郑工', location: 'B2车库', remark: '' },
  { id: 'wo-107', code: 'WO-2026-107', title: '生活水泵轴承保养', status: 'done', priority: 3, createdAt: '2026-12-18T06:00:00Z', assignee: '周工', location: 'B1泵房', remark: '已保养' },
  { id: 'wo-108', code: 'WO-2026-108', title: '电梯机房空调清洗', status: 'pending', priority: 4, createdAt: '2026-12-19T12:00:00Z', assignee: '郑工', location: '机房层', remark: '' }
];

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function createMockApi(config) {
  const cfg = config || {};
  const latency = cfg.latency || {};
  let db = clone(SEED_ORDERS);
  const calls = [];

  function delayFor(endpoint, params) {
    if (params && typeof params.delayMs === 'number') return params.delayMs;
    if (typeof cfg.delayFor === 'function') return cfg.delayFor(endpoint, params);
    if (latency[endpoint] !== undefined) return latency[endpoint];
    return 5;
  }

  function request(endpoint, params) {
    const p = params || {};
    calls.push({ endpoint: endpoint, params: clone(p) });
    const ms = Math.max(0, delayFor(endpoint, p));
    return new Promise((resolve, reject) => {
      setTimeout(() => {
        if (cfg.failNext && cfg.failNext[endpoint]) {
          cfg.failNext[endpoint] -= 1;
          reject(new Error('network error: ' + endpoint));
          return;
        }
        if (endpoint === 'listOrders') {
          const kw = p.keyword ? String(p.keyword).trim().toLowerCase() : '';
          const kwRows = kw
            ? db.filter((o) => o.code.toLowerCase().indexOf(kw) !== -1 || o.title.toLowerCase().indexOf(kw) !== -1)
            : db.slice();
          const counts = { all: kwRows.length, pending: 0, processing: 0, done: 0 };
          kwRows.forEach((o) => { if (counts[o.status] !== undefined) counts[o.status] += 1; });
          const rows = (p.status && p.status !== 'all') ? kwRows.filter((o) => o.status === p.status) : kwRows;
          rows.sort((a, b) => {
            if (a.priority !== b.priority) return a.priority - b.priority;
            return String(b.createdAt).localeCompare(String(a.createdAt));
          });
          const page = p.page || 1;
          const pageSize = p.pageSize || 20;
          resolve({
            list: clone(rows.slice((page - 1) * pageSize, page * pageSize)),
            total: rows.length,
            counts: counts,
            serverTime: Date.now()
          });
          return;
        }
        if (endpoint === 'getOrder') {
          const found = db.find((o) => o.id === p.id);
          if (!found) {
            reject(new Error('order not found: ' + p.id));
            return;
          }
          resolve({ order: clone(found), serverTime: Date.now() });
          return;
        }
        if (endpoint === 'transitionOrder') {
          const found = db.find((o) => o.id === p.id);
          if (!found) {
            reject(new Error('order not found: ' + p.id));
            return;
          }
          if (p.targetStatus !== found.status) {
            const allowed = (found.status === 'pending' && p.targetStatus === 'processing') ||
              (found.status === 'processing' && p.targetStatus === 'done');
            if (!allowed) {
              reject(new Error('invalid status transition: ' + found.status + '->' + p.targetStatus));
              return;
            }
          }
          found.status = p.targetStatus;
          if (p.remark !== undefined) found.remark = p.remark;
          resolve({ order: clone(found), serverTime: Date.now() });
          return;
        }
        reject(new Error('unknown endpoint: ' + endpoint));
      }, ms);
    });
  }

  function reset() {
    db = clone(SEED_ORDERS);
    calls.length = 0;
  }

  return {
    request,
    reset,
    getCalls: () => calls.slice()
  };
}

const defaultApi = createMockApi();

module.exports = Object.assign(defaultApi, {
  createMockApi,
  SEED_ORDERS: clone(SEED_ORDERS)
});
