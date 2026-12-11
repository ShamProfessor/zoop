/* 种子随机：同一 seed + 同素材 → 同一结果 */
(function () {
  var PLL = (window.PLL = window.PLL || {});

  function hashString(str) {
    var h = 2166136261;
    var s = String(str);
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function create(seed) {
    var a = (seed >>> 0) || 1;
    return function () {
      a = (a + 0x6d2b79f5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  PLL.rng = {
    hashString: hashString,
    create: create,
    pick: function (rnd, arr) {
      return arr[Math.floor(rnd() * arr.length) % arr.length];
    },
    range: function (rnd, min, max) {
      return min + rnd() * (max - min);
    }
  };
})();