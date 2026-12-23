(function () {
  var PLL = window.PLL, clamp = PLL.util.clamp;

  PLL.flashPlan = function (opts, beat) {
    var n = opts.photos.length, carousel = opts.template === "carousel";
    var period = beat.ioi || 0.48;
    while (period > 0.68) period /= 2;
    while (period < 0.34) period *= 2;
    var interval = carousel ? period / 3 : period;
    // 第一张吸收音乐前奏的相位差，此后的切图点严格按拍细分。
    var phase = beat.phase || 0;
    var first = interval + phase - Math.round(phase / interval) * interval;
    var auto = opts.durationMode === "auto";
    var music = beat.duration || 13.4;
    var count = opts.repeat ? Math.max(n, Math.ceil((8 - first) / interval) + 1) : n;
    var duration = auto ? first + (count - 1) * interval : Number(opts.durationMode) || music;
    if (!auto) count = Math.max(1, 1 + Math.round((duration - first) / interval));
    var scenes = [], trans = [], beats = [];
    for (var i = 0; i < count; i++) {
      if (i) trans.push(first + (i - 1) * interval);
      scenes.push({index: i, photoIndex: i % n, crop: {zoom: 1, ox: 0, oy: 0}});
    }
    for (var offset = 0; offset < duration; offset += music) {
      (beat.beats || []).forEach(function (b) {
        if (offset + b.t < duration) beats.push({t: offset + b.t, s: b.s});
      });
    }
    return {template: opts.template, duration: duration, frames: Math.round(duration * 30),
      fps: 30, interval: interval, scenes: scenes, trans: trans, beats: beats, bpm: beat.bpm,
      effect: opts.effect, flash: opts.flash, toss: opts.toss, approach: opts.approach};
  };

  function draw(ctx, img, w, h, scale, dy) {
    ctx.drawImage(img, (1 - scale) * w / 2, (1 - scale) * h / 2 + dy, w * scale, h * scale);
  }

  function smooth(x) {
    x = clamp(x, 0, 1);
    return x * x * (3 - 2 * x);
  }

  // 每张照片沿弧线完成整段运动，切换只发生在纯色闪场中。
  function wheelPhoto(r, index, age) {
    var plan = r.plan, ctx = r.ctx, w = r.W, h = r.H;
    var img = r.getPhoto(index);
    var sign = plan.toss === "flat" ? 0 : plan.toss === "down" ? -1 : 1;
    var k = plan.effect;
    var u = clamp(2 * age - 1, -1.32, 1.32);
    var theta = 0.99 * u + 0.59 * u * u * u;
    var depth = Math.sin(theta) * (plan.approach === "in" ? 1 : -1);
    var z = 1 / (1 - 0.32 * k * depth);
    var lift = 0.34 * (1 - Math.cos(theta)) - 0.038;
    var dy = h * sign * k * lift * z;
    var scale = (1 + 0.46 * k) * z;
    // 运动到画幅边缘时让闪场底色露出，避免拉伸边缘像素。
    draw(ctx, img, w, h, scale, dy);
  }

  function drawWheel(r, index, p, span) {
    var plan = r.plan, ctx = r.ctx;
    var color = plan.flash === "white" ? "#fff" : "#000";
    var entering = p < 0.5;
    var distance = entering ? p : 1 - p;
    var opening = index === 0 && entering;
    // 节拍不一定落在 30 FPS 的采样点上，确保最近一帧完全覆盖。
    var peak = opening ? 0 : Math.min(0.08, 0.5 / (plan.fps * span));
    var width = entering ? 0.24 : 0.19;
    var flash = (opening ? 0.42 : 1) * (1 - smooth((distance - peak) / (width - peak)));
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, r.W, r.H);
    if (flash >= 1) return;
    wheelPhoto(r, index, p);
    ctx.globalAlpha = r.vigAmount;
    ctx.drawImage(r.getVignette(), 0, 0, r.W, r.H);
    ctx.globalAlpha = flash;
    ctx.fillRect(0, 0, r.W, r.H);
    ctx.globalAlpha = 1;
  }

  PLL.drawLayout = function (r, t) {
    var ctx = r.ctx, plan = r.plan, w = r.W, h = r.H;
    var i = 0;
    while (i < plan.trans.length && t >= plan.trans[i]) i++;
    var start = i ? plan.trans[i - 1] : 0;
    var span = (plan.trans[i] || plan.duration) - start;
    var p = clamp((t - start) / span, 0, 1);
    if (plan.template === "bounce") {
      drawWheel(r, i, p, span);
      return;
    }
    var img = r.getPhoto(i), k = plan.effect;
    if (plan.template === "carousel") {
      // 每拍只有数帧，单张推近后直接切图，暗角随运动减弱。
      var scale = 1 + k * (0.24 * (1 - Math.pow(1 - p, 3)) + 0.14 * p);
      draw(ctx, img, w, h, scale, 0);
      ctx.globalAlpha = clamp(0.55 + 0.45 * r.vigAmount + 0.4 * k * Math.pow(Math.abs(2 * p - 1), 1.6), 0, 1);
      ctx.drawImage(r.getVignette(), 0, 0, w, h);
    }
    ctx.globalAlpha = 1;
  };
})();
