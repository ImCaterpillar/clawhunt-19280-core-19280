App({
  globalData: {
    role: 'dispatcher',
    lastViewedOrderId: null
  },
  onLaunch() {
    this.globalData.launched = true;
  },
  rememberOrder(id) {
    this.globalData.lastViewedOrderId = id;
  }
});
