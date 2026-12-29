'use strict';

const api = require('../../services/mockApi');
const rules = require('../../utils/orderRules');
const cache = require('../../utils/orderCache');

Page({
  data: {
    orderId: '',
    order: null,
    remark: '',
    saving: false,
    errorMsg: ''
  },

  onLoad(query) {
    const id = (query && query.id) || '';
    this.api = api;
    this.cache = cache;
    this.setData({ orderId: id });
    return this.loadDetail();
  },

  loadDetail() {
    if (!this.data.orderId) {
      this.setData({ errorMsg: 'missing order id' });
      return Promise.resolve(null);
    }
    this.setData({ errorMsg: '' });
    return this.api.request('getOrder', { id: this.data.orderId }).then((res) => {
      this.setData({ order: res.order, remark: res.order.remark || '' });
      return res.order;
    }).catch((err) => {
      this.setData({ errorMsg: (err && err.message) || 'load failed' });
      return null;
    });
  },

  onRemarkInput(e) {
    const value = (e && e.detail && e.detail.value !== undefined) ? e.detail.value : '';
    this.setData({ remark: value });
  },

  advanceStatus() {
    const order = this.data.order;
    if (!order || this.data.saving) return Promise.resolve(null);
    const target = rules.nextStatus(order.status);
    if (target === order.status) return Promise.resolve(order);
    this.setData({ saving: true });
    return this.api.request('transitionOrder', {
      id: order.id,
      targetStatus: target,
      remark: this.data.remark
    }).then((res) => {
      this.setData({ order: res.order, saving: false });
      return res.order;
    }).catch((err) => {
      this.setData({ saving: false, errorMsg: (err && err.message) || 'save failed' });
      throw err;
    });
  },

  submitRemark() {
    const order = this.data.order;
    if (!order || this.data.saving) return Promise.resolve(null);
    this.setData({ saving: true });
    return this.api.request('transitionOrder', {
      id: order.id,
      targetStatus: order.status,
      remark: this.data.remark
    }).then((res) => {
      this.setData({ order: res.order, saving: false });
      return res.order;
    });
  }
});

module.exports = {};
