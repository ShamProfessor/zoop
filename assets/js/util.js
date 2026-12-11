/* 通用小工具 */
(function () {
  var PLL = (window.PLL = window.PLL || {});

  function clamp(v, a, b) {
    return v < a ? a : v > b ? b : v;
  }
  function lerp(a, b, t) {
    return a + (b - a) * t;
  }
  function easeInOut(p) {
    p = clamp(p, 0, 1);
    return p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
  }
  function easeOut(p) {
    p = clamp(p, 0, 1);
    return 1 - Math.pow(1 - p, 3);
  }

  function roundRect(ctx, x, y, w, h, r) {
    var rr = Math.max(0, Math.min(r, Math.min(w, h) / 2));
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.lineTo(x + w - rr, y);
    ctx.arcTo(x + w, y, x + w, y + rr, rr);
    ctx.lineTo(x + w, y + h - rr);
    ctx.arcTo(x + w, y + h, x + w - rr, y + h, rr);
    ctx.lineTo(x + rr, y + h);
    ctx.arcTo(x, y + h, x, y + h - rr, rr);
    ctx.lineTo(x, y + rr);
    ctx.arcTo(x, y, x + rr, y, rr);
    ctx.closePath();
  }

  /* 以 cover 方式填充，并支持缩放 / 偏移（比例 0~1 的偏移量） */
  function drawCover(ctx, img, x, y, w, h, zoom, offX, offY) {
    var iw = img.naturalWidth || img.width;
    var ih = img.naturalHeight || img.height;
    if (!iw || !ih) return;
    var base = Math.max(w / iw, h / ih);
    var s = base * (zoom || 1);
    var dw = iw * s;
    var dh = ih * s;
    var dx = x + (w - dw) / 2 + (offX || 0) * w;
    var dy = y + (h - dh) / 2 + (offY || 0) * h;
    ctx.drawImage(img, dx, dy, dw, dh);
  }

  function formatTime(t) {
    return (Math.round(t * 10) / 10).toFixed(1) + "s";
  }

  PLL.util = {
    clamp: clamp,
    lerp: lerp,
    easeInOut: easeInOut,
    easeOut: easeOut,
    roundRect: roundRect,
    drawCover: drawCover,
    formatTime: formatTime
  };
})();