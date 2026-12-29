'use strict';

/**
 * Zero-dependency WeChat Mini Program runtime simulator.
 * Supports:
 *  - Isolated CommonJS module loading per simulator instance (workspace-local modules only)
 *  - Page(opts) / App(opts) registration and lifecycle invocation (onLaunch/onLoad/onShow/onPullDownRefresh)
 *  - this.setData(patch) supporting nested path keys ('a.b[0].c') and full-object merge
 *  - Data deep-clone isolation (views never alias backend/store objects)
 *  - Event dispatch helpers (tap, input, pullDownRefresh) and cross-page App.globalData sharing
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function deepClone(v) {
  if (v === undefined || v === null || typeof v !== 'object') return v;
  return JSON.parse(JSON.stringify(v));
}

function deepEqual(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

function parsePath(p) {
  const tokens = [];
  String(p).replace(/([^.[\]]+)|\[(\d+)\]/g, (_, prop, idx) => {
    tokens.push(prop !== undefined ? prop : Number(idx));
    return '';
  });
  return tokens;
}

function setPath(target, keyPath, value) {
  const tokens = parsePath(keyPath);
  if (tokens.length === 0) return;
  let cur = target;
  for (let i = 0; i < tokens.length - 1; i += 1) {
    const t = tokens[i];
    const nextT = tokens[i + 1];
    if (cur[t] === undefined || cur[t] === null) {
      cur[t] = typeof nextT === 'number' ? [] : {};
    }
    cur = cur[t];
  }
  cur[tokens[tokens.length - 1]] = deepClone(value);
}

class WxSimulator {
  constructor(workspaceDir, options) {
    const opts = options || {};
    this.workspaceDir = path.resolve(workspaceDir);
    this.miniRoot = path.join(this.workspaceDir, 'miniprogram');
    this.modules = new Map();
    this.pageRegistry = {};
    this.appOptions = null;
    this.appInstance = null;
    this.pages = [];
    this.timers = new Set();
    this.wxCalls = [];

    const self = this;
    this.sandbox = {
      console: console,
      setTimeout: function (fn, ms) {
        const id = setTimeout(function () {
          self.timers.delete(id);
          fn();
        }, ms);
        self.timers.add(id);
        return id;
      },
      clearTimeout: function (id) {
        self.timers.delete(id);
        clearTimeout(id);
      },
      Promise: Promise,
      Date: Date,
      JSON: JSON,
      Math: Math,
      Map: Map,
      Set: Set,
      Object: Object,
      Array: Array,
      String: String,
      Number: Number,
      Boolean: Boolean,
      Error: Error,
      RegExp: RegExp,
      Page: function (optsObj) {
        self.pageRegistry[currentPagePath || '__default__'] = optsObj;
        self.lastPageOptions = optsObj;
      },
      App: function (optsObj) {
        self.appOptions = optsObj;
      },
      getApp: function () {
        return self.getApp();
      },
      wx: {
        showToast: function (o) { self.wxCalls.push({ method: 'showToast', options: o }); },
        navigateTo: function (o) { self.wxCalls.push({ method: 'navigateTo', options: o }); },
        stopPullDownRefresh: function () { self.wxCalls.push({ method: 'stopPullDownRefresh' }); },
        setNavigationBarTitle: function (o) { self.wxCalls.push({ method: 'setNavigationBarTitle', options: o }); }
      }
    };
    let currentPagePath = null;
    this._loadPageFactory = function (absPath) {
      const rel = path.relative(this.miniRoot, absPath).replace(/\\/g, '/');
      currentPagePath = rel;
      const exportsObj = self._require(absPath, path.dirname(absPath));
      currentPagePath = null;
      return self.lastPageOptions || exportsObj;
    };

    if (opts.autoloadApp !== false) {
      this._loadApp();
    }
  }

  _resolve(request, baseDir) {
    if (!request.startsWith('.') && !path.isAbsolute(request)) {
      throw new Error('External module not allowed in offline sandbox: ' + request);
    }
    let full = path.resolve(baseDir, request);
    if (!full.startsWith(this.workspaceDir)) {
      throw new Error('Module escapes workspace: ' + request);
    }
    if (fs.existsSync(full) && fs.statSync(full).isDirectory()) {
      full = path.join(full, 'index.js');
    } else if (!fs.existsSync(full)) {
      if (fs.existsSync(full + '.js')) full += '.js';
      else if (fs.existsSync(full + '.json')) full += '.json';
    }
    return full;
  }

  _require(absPath, baseDir) {
    const resolved = this._resolve(absPath, baseDir || this.miniRoot);
    if (this.modules.has(resolved)) {
      return this.modules.get(resolved).exports;
    }
    const mod = { exports: {} };
    this.modules.set(resolved, mod);
    if (resolved.endsWith('.json')) {
      mod.exports = JSON.parse(fs.readFileSync(resolved, 'utf8'));
      return mod.exports;
    }
    const code = fs.readFileSync(resolved, 'utf8');
    const context = vm.createContext(this.sandbox);
    const wrapper = vm.runInContext('(function(require, module, exports, __filename, __dirname) {\n' + code + '\n})', context, { filename: resolved });
    const localRequire = (req) => this._require(this._resolve(req, path.dirname(resolved)), path.dirname(resolved));
    wrapper(localRequire, mod, mod.exports, resolved, path.dirname(resolved));
    return mod.exports;
  }

  requireModule(relPath) {
    return this._require(path.resolve(this.miniRoot, relPath), this.miniRoot);
  }

  _loadApp() {
    const appJs = path.join(this.miniRoot, 'app.js');
    if (!fs.existsSync(appJs)) return;
    this._require(appJs, this.miniRoot);
    if (this.appOptions) {
      this.getApp();
    }
  }

  getApp() {
    if (!this.appInstance && this.appOptions) {
      this.appInstance = Object.assign({}, this.appOptions);
      this.appInstance.globalData = deepClone(this.appOptions.globalData || {});
      if (typeof this.appInstance.onLaunch === 'function') {
        this.appInstance.onLaunch();
      }
    }
    return this.appInstance;
  }

  createPage(relJsPath, query) {
    this.lastPageOptions = null;
    const abs = path.resolve(this.workspaceDir, relJsPath);
    this._loadPageFactory(abs);
    const options = this.lastPageOptions;
    if (!options) throw new Error('Page() was not called in ' + relJsPath);

    const sim = this;
    const instance = {};
    Object.keys(options).forEach((k) => {
      if (k !== 'data') instance[k] = options[k];
    });
    instance.data = deepClone(options.data || {});
    instance.__history = [];
    instance.__alive = true;
    instance.setData = function (patch) {
      if (!patch || typeof patch !== 'object') return;
      const applied = {};
      Object.keys(patch).forEach((k) => {
        setPath(instance.data, k, patch[k]);
        applied[k] = deepClone(patch[k]);
      });
      instance.__history.push(applied);
      if (typeof sim.onSetData === 'function') sim.onSetData(instance, applied);
    };

    // Re-bind workspace require('.../mockApi') to per-instance hooks if needed by tests via page.__modules
    instance.__modules = {
      api: this.requireModule('services/mockApi.js'),
      cache: this.requireModule('utils/orderCache.js'),
      rules: requireModuleRules(this)
    };
    function requireModuleRules(s) { return s.requireModule('utils/orderRules.js'); }

    this.pages.push(instance);
    if (typeof instance.onLoad === 'function') {
      instance.__onLoadResult = instance.onLoad(deepClone(query || {}));
    }
    if (typeof instance.onShow === 'function') {
      instance.__onShowResult = instance.onShow();
    }
    return instance;
  }

  async callEvent(page, methodName, eventPayload) {
    if (typeof page[methodName] !== 'function') {
      throw new Error('Page handler missing: ' + methodName);
    }
    const ret = page[methodName](eventPayload);
    if (ret && typeof ret.then === 'function') return ret;
    return Promise.resolve(ret);
  }

  async tap(page, handlerName, dataset, detail) {
    return this.callEvent(page, handlerName, {
      currentTarget: { dataset: dataset || {} },
      detail: detail || {}
    });
  }

  async pullDownRefresh(page) {
    if (typeof page.onPullDownRefresh === 'function') {
      const r = page.onPullDownRefresh();
      if (r && typeof r.then === 'function') await r;
    }
    await flush(30);
  }

  destroy() {
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
    this.pages.forEach((p) => { p.__alive = false; });
  }
}

function flush(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms === undefined ? 30 : ms));
}

module.exports = {
  WxSimulator,
  flush,
  deepClone,
  deepEqual,
  setPath,
  parsePath
};
