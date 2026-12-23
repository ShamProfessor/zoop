/* 素材管理器 */
(function () {
  var PLL = (window.PLL = window.PLL || {});
  var seq = 1;

  function PhotoStore() {
    this.items = [];
    this.coverId = null;
  }

  PhotoStore.prototype.loadUrl = function (url, name, keepUrl, isDemo) {
    var self = this;
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.onload = function () {
        var item = {
          id: "p" + seq++,
          name: name || "照片",
          img: img,
          url: keepUrl ? url : "",
          locked: false,
          demo: !!isDemo,
          w: img.naturalWidth,
          h: img.naturalHeight,
          thumb: makeThumb(img)
        };
        self.items.push(item);
        resolve(item);
      };
      img.onerror = function () {
        reject(new Error("图片加载失败：" + (name || "")));
      };
      img.src = url;
    });
  };

  PhotoStore.prototype.addFiles = function (files) {
    var self = this;
    var batch = new PhotoStore();
    var target = self.items;
    var list = [];
    for (var i = 0; i < files.length; i++) list.push(files[i]);
    var jobs = list.map(function (f) {
      if (!f.type || f.type.indexOf("image/") !== 0) {
        return Promise.resolve(null);
      }
      var url = URL.createObjectURL(f);
      return batch.loadUrl(url, f.name, true).catch(function () {
        try {
          URL.revokeObjectURL(url);
        } catch (e) {}
        return null;
      });
    });
    return Promise.all(jobs).then(function (res) {
      // 解码完成的先后顺序不应改变用户选图的顺序。
      if (target !== self.items) {
        batch.clear();
        return [];
      }
      var added = res.filter(Boolean);
      added.forEach(function (item) { self.items.push(item); });
      return added;
    });
  };

  PhotoStore.prototype.remove = function (id) {
    for (var i = 0; i < this.items.length; i++) {
      if (this.items[i].id === id) {
        var it = this.items[i];
        if (it.url) {
          try {
            URL.revokeObjectURL(it.url);
          } catch (e) {}
        }
        this.items.splice(i, 1);
        return true;
      }
    }
    return false;
  };

  PhotoStore.prototype.replace = function (id, file) {
    var self = this;
    var url = URL.createObjectURL(file);
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.onload = function () {
        var item = self.get(id);
        if (!item) { URL.revokeObjectURL(url); return resolve(null); }
        if (item.url) {
          try {
            URL.revokeObjectURL(item.url);
          } catch (e) {}
        }
        item.img = img;
        item.url = url;
        item.w = img.naturalWidth;
        item.h = img.naturalHeight;
        item.thumb = makeThumb(img);
        item.name = file.name || item.name;
        resolve(item);
      };
      img.onerror = function () {
        URL.revokeObjectURL(url);
        reject(new Error("替换失败"));
      };
      img.src = url;
    });
  };

  PhotoStore.prototype.get = function (id) {
    for (var i = 0; i < this.items.length; i++) {
      if (this.items[i].id === id) return this.items[i];
    }
    return null;
  };

  PhotoStore.prototype.moveBy = function (id, delta) {
    var idx = -1;
    for (var i = 0; i < this.items.length; i++) {
      if (this.items[i].id === id) idx = i;
    }
    var to = idx + delta;
    if (idx < 0 || to < 0 || to >= this.items.length) return false;
    var tmp = this.items[idx];
    this.items[idx] = this.items[to];
    this.items[to] = tmp;
    return true;
  };

  PhotoStore.prototype.moveTo = function (from, to) {
    if (from === to || from < 0 || to < 0) return false;
    if (from >= this.items.length || to >= this.items.length) return false;
    var it = this.items.splice(from, 1)[0];
    this.items.splice(to, 0, it);
    return true;
  };

  PhotoStore.prototype.shuffle = function (rnd) {
    var free = [];
    var slots = [];
    for (var i = 0; i < this.items.length; i++) {
      if (this.items[i].locked) continue;
      free.push(this.items[i]);
      slots.push(i);
    }
    for (var k = free.length - 1; k > 0; k--) {
      var j = Math.floor(rnd() * (k + 1));
      var tmp = free[k];
      free[k] = free[j];
      free[j] = tmp;
    }
    for (var s = 0; s < slots.length; s++) {
      this.items[slots[s]] = free[s];
    }
    return this.items.slice();
  };

  PhotoStore.prototype.setLock = function (id, locked) {
    var it = this.get(id);
    if (it) it.locked = !!locked;
  };

  PhotoStore.prototype.clear = function () {
    for (var i = 0; i < this.items.length; i++) {
      if (this.items[i].url) {
        try {
          URL.revokeObjectURL(this.items[i].url);
        } catch (e) {}
      }
    }
    this.items = [];
  };

  PhotoStore.prototype.removeDemo = function () {
    var kept = [];
    for (var i = 0; i < this.items.length; i++) {
      var it = this.items[i];
      if (it.demo) {
        if (it.url) {
          try {
            URL.revokeObjectURL(it.url);
          } catch (e) {}
        }
      } else {
        kept.push(it);
      }
    }
    this.items = kept;
    return kept;
  };

  function makeThumb(img) {
    var w = 150;
    var h = 190;
    var c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    var ctx = c.getContext("2d");
    PLL.util.drawCover(ctx, img, 0, 0, w, h, 1, 0, 0);
    return c;
  }

  PLL.PhotoStore = PhotoStore;
})();