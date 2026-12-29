'use strict';

const VALID_STATUS = ['pending', 'processing', 'done'];

function nextStatus(status) {
  if (status === 'pending') return 'processing';
  if (status === 'processing') return 'done';
  return 'done';
}

function canTransition(from, to) {
  return VALID_STATUS.indexOf(from) !== -1 && VALID_STATUS.indexOf(to) !== -1 && from !== to;
}

function normalizeKeyword(keyword) {
  return keyword == null ? '' : String(keyword);
}

function matchesQuery(order, status, keyword) {
  if (status && status !== 'all' && order.status !== status) return false;
  const kw = normalizeKeyword(keyword);
  if (!kw) return true;
  return String(order.code).indexOf(kw) !== -1 || String(order.title).indexOf(kw) !== -1;
}

function sortOrders(list) {
  return list.sort((a, b) => {
    if (a.priority !== b.priority) return a.priority - b.priority;
    return String(b.createdAt).localeCompare(String(a.createdAt));
  });
}

function mergeById(existing, incoming) {
  const out = existing || [];
  (incoming || []).forEach((item) => {
    out.push(item);
  });
  return out;
}

function computeCounts(orders) {
  const counts = { all: 0, pending: 0, processing: 0, done: 0 };
  (orders || []).forEach((o) => {
    counts.all += 1;
    if (counts[o.status] !== undefined) counts[o.status] += 1;
  });
  return counts;
}

module.exports = {
  VALID_STATUS,
  nextStatus,
  canTransition,
  normalizeKeyword,
  matchesQuery,
  sortOrders,
  mergeById,
  computeCounts
};
