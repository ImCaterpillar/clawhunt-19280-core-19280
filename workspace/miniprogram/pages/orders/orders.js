'use strict';

const api = require('../../services/mockApi');
const rules = require('../../utils/orderRules');
const cache = require('../../utils/orderCache');

Page({
  data: {
    activeTab: 'all',
    keyword: '',
    orders: [],
    counts: { all: 0, pending: 0, processing: 0, done: 0 },
    loading: false,
    errorMsg: '',
    refreshing: false
  },

  onLoad() {
    const app = typeof getApp === 'function' ? getApp() : null;
    this.cache = cache;
    this.api = api;
    this._loadSeq = 0;
    this._initialReady = this.loadOrders();
    return this._initialReady;
  },

  onShow() {
    if (this._shownOnce) {
      return this.loadOrders({ force: true });
    }
    this._shownOnce = true;
  },

  onPullDownRefresh() {
    return this.loadOrders({ force: true }).then(() => {
      this.setData({ refreshing: false });
    });
  },

  onTabTap(e) {
    const tab = (e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.tab) || (e && e.tab);
    return this.switchTab(tab);
  },

  onKeywordInput(e) {
    const kw = (e && e.detail && e.detail.value !== undefined) ? e.detail.value : '';
    this.setData({ keyword: kw });
    return Promise.resolve();
  },

  onSearchConfirm() {
    return this.loadOrders({ force: true });
  },

  onClearKeyword() {
    this.setData({ keyword: '' });
    return this.loadOrders({ force: true });
  },

  switchTab(tab) {
    this.setData({ activeTab: tab });
    return this.loadOrders();
  },

  buildCacheKey(status, keyword) {
    return cache.makeKey(status, keyword);
  },

  loadOrders(opts) {
    const options = opts || {};
    const status = this.data.activeTab || 'all';
    const keyword = this.data.keyword || '';
    const key = this.buildCacheKey(status, keyword);
    if (!options.force) {
      const cached = this.cache.get(key);
      if (cached) {
        this.setData({
          orders: cached.orders,
          counts: cached.counts,
          loading: false,
          errorMsg: ''
        });
        return Promise.resolve(cached.orders);
      }
    }

    this.setData({ loading: true, errorMsg: '' });
    return this.api.request('listOrders', { status: status, keyword: keyword, page: 1, pageSize: 50 }).then((res) => {
      const filtered = res.list.filter((o) => rules.matchesQuery(o, status, keyword));
      const sorted = rules.sortOrders(filtered.slice());
      const payload = { orders: sorted, counts: rules.computeCounts(sorted) };
      this.cache.set(key, payload);
      this.setData({
        orders: sorted,
        counts: payload.counts,
        loading: false,
        errorMsg: ''
      });
      return sorted;
    }).catch((err) => {
      this.setData({ loading: false, errorMsg: (err && err.message) || 'load failed' });
      throw err;
    });
  },

  onOrderTap(e) {
    const id = (e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.id) || (e && e.id);
    const app = typeof getApp === 'function' ? getApp() : null;
    if (app && app.rememberOrder) app.rememberOrder(id);
    return id;
  },

  onQuickAdvance(e) {
    const id = (e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.id) || (e && e.id);
    const item = this.data.orders.find((o) => o.id === id);
    if (!item) return Promise.resolve(null);
    const target = rules.nextStatus(item.status);
    if (item.status === target) return Promise.resolve(item);
    return this.api.request('transitionOrder', { id: id, targetStatus: target }).then((res) => {
      const updated = res.order;
      const nextList = this.data.orders.map((o) => (o.id === id ? updated : o));
      this.setData({ orders: nextList });
      return updated;
    });
  }
});

module.exports = {};
