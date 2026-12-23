/* 双层合成渲染器：renderFrame(t) 是唯一真相，预览与导出共用 */
(function () {
  var PLL = (window.PLL = window.PLL || {});
  var U = PLL.util;

  function Renderer() {
    this.canvas = null;
    this.ctx = null;
    this.W = 0;
    this.H = 0;
    this.plan = null;
    this.photos = null;
    this.style = null;
    this.grainAmount = 0.35;
    this.vigAmount = 0.3;

    this.photoCache = {};
    this.photoOrder = [];
    this.compCache = {};
    this.compOrder = [];
    this.compLimit = 3;

    this.grainTile = null;
    this.vigCanvas = null;
    this.current = -1;
    this.filterOk = null;
    this.buildCount = 0;

  }

  Renderer.prototype.bind = function (canvas, w, h) {
    this.canvas = canvas;
    this.W = Math.round(w);
    this.H = Math.round(h);
    canvas.width = this.W;
    canvas.height = this.H;
    this.ctx = canvas.getContext("2d");
    if (this.ctx && this.filterOk === null) {
      this.filterOk = "filter" in this.ctx;
    }
    this.clearCaches();
    this.vigCanvas = null;
    this.grainTile = null;
    this.current = -1;
  };

  Renderer.prototype.clearCaches = function () {
    this.photoCache = {};
    this.photoOrder = [];
    this.compCache = {};
    this.compOrder = [];
    this.current = -1;
  };

  Renderer.prototype.setContent = function (plan, photos, style, opt) {
    this.plan = plan;
    this.photos = photos;
    this.style = style || PLL.STYLES.clean;
    if (opt) {
      if (opt.grain !== undefined) this.grainAmount = opt.grain;
      if (opt.vignette !== undefined) this.vigAmount = opt.vignette;
    }
    this.clearCaches();
  };

  Renderer.prototype.newCanvas = function () {
    var c = document.createElement("canvas");
    c.width = this.W;
    c.height = this.H;
    return c;
  };

  /* ---------- 素材缓存 ---------- */
  Renderer.prototype.getPhoto = function (index) {
    // 快闪重复照片使用相同裁切，避免每轮重新合成文字与滤镜。
    if (this.plan.template === "carousel" || this.plan.template === "bounce") index %= this.photos.length;
    var cached = this.photoCache[index];
    if (cached) return cached;
    var scene = this.plan.scenes[index];
    var photo = this.photos[scene.photoIndex % this.photos.length];
    // 快闪运镜会放大照片。原图有余量时保留更多像素，避免先缩小再放大。
    var extra = 1;
    if (photo && photo.img && (this.plan.template === "carousel" || this.plan.template === "bounce")) {
      var img = photo.img;
      extra = Math.max(1, Math.min(1.25, img.naturalWidth / this.W, img.naturalHeight / this.H,
        Math.sqrt(2600000 / (this.W * this.H))));
    }
    var c = this.newCanvas();
    if (extra > 1) {
      c.width = Math.ceil(this.W * extra);
      c.height = Math.ceil(this.H * extra);
    }
    var ctx = c.getContext("2d");
    if (extra > 1) ctx.scale(c.width / this.W, c.height / this.H);
    if (this.plan.template !== "zoom") ctx.imageSmoothingQuality = "high";
    ctx.fillStyle = this.style.bg || "#111";
    ctx.fillRect(0, 0, this.W, this.H);
    if (photo && photo.img) {
      var f = this.style.filter;
      if (f && f !== "none" && this.filterOk) {
        ctx.filter = f;
      }
      U.drawCover(ctx, photo.img, 0, 0, this.W, this.H, scene.crop.zoom, scene.crop.ox, scene.crop.oy);
      if (this.filterOk) ctx.filter = "none";
    }
    var tint = this.style.tint;
    if (tint) {
      ctx.save();
      ctx.globalCompositeOperation = tint.blend || "overlay";
      ctx.fillStyle = "rgba(" + tint.color + "," + tint.alpha + ")";
      ctx.fillRect(0, 0, this.W, this.H);
      ctx.restore();
    }
    if (this.grainAmount > 0.02) {
      this.paintGrain(ctx, this.grainAmount * 0.55);
    }
    this.paintPhotoText(ctx, photo);
    this.photoCache[index] = c;
    this.photoOrder.push(index);
    if (this.photoOrder.length > (this.plan.template === "carousel" ? 4 : 3)) {
      var drop = this.photoOrder.shift();
      if (drop !== index) delete this.photoCache[drop];
    }
    return c;
  };

  Renderer.prototype.paintGrain = function (ctx, amount) {
    if (!this.grainTile) this.grainTile = makeGrainTile();
    var p = ctx.createPattern(this.grainTile, "repeat");
    if (!p) return;
    ctx.save();
    ctx.globalAlpha = amount;
    ctx.globalCompositeOperation = "overlay";
    ctx.fillStyle = p;
    ctx.fillRect(0, 0, this.W, this.H);
    ctx.restore();
  };

  Renderer.prototype.getComp = function (index) {
    if (index < 0) return null;
    var cached = this.compCache[index];
    if (cached) return cached;
    this.buildComp(index);
    return this.compCache[index];
  };

  Renderer.prototype.buildComp = function (index) {
    var c = this.newCanvas();
    var ctx = c.getContext("2d");
    ctx.fillStyle = this.style.bg || "#111";
    ctx.fillRect(0, 0, this.W, this.H);
    ctx.drawImage(this.getPhoto(index), 0, 0, this.W, this.H);

    if (index > 0) {
      var sc = this.plan.scenes[index];
      drawCard(ctx, this.getPhoto(index - 1), sc.anchor.x * this.W / 100,
        sc.anchor.y * this.H / 100, this.W * sc.nestScale, this.H * sc.nestScale, sc.rot);
    }
    this.compCache[index] = c;
    this.compOrder.push(index);
    while (this.compOrder.length > this.compLimit) {
      var drop = this.compOrder.shift();
      if (drop !== index) delete this.compCache[drop];
    }
    this.buildCount++;
    return c;
  };

  Renderer.prototype.prepare = function (index) {
    if (index >= this.plan.scenes.length) return;
    this.getPhoto(index);
    this.getComp(index);
  };

  Renderer.prototype.getVignette = function () {
    if (this.vigCanvas) return this.vigCanvas;
    var c = this.newCanvas();
    var ctx = c.getContext("2d");
    var g = ctx.createRadialGradient(
      this.W / 2,
      this.H / 2,
      Math.min(this.W, this.H) * 0.28,
      this.W / 2,
      this.H / 2,
      Math.max(this.W, this.H) * 0.72
    );
    g.addColorStop(0, "rgba(0,0,0,0)");
    g.addColorStop(0.65, "rgba(0,0,0,0.28)");
    g.addColorStop(1, "rgba(0,0,0,0.85)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, this.W, this.H);
    this.vigCanvas = c;
    return c;
  };

  /* ---------- 关键帧渲染 ---------- */
  Renderer.prototype.renderFrame = function (frame) {
    this.renderAtTime((frame || 0) / (this.plan ? this.plan.fps : 30));
  };

  // 横版样片四段实测中心位移，归一到 720×540，方向按所选落点镜像。
  var handheldPaths = [
    { x: [0, 0, 0, 1, 3, 5, 2, -4, 0, 16, 9, 13, 6, 30, 51, 73, 91, 108, 122, 135, 146, 155, 163, 170, 175, 181, 185],
      y: [0, 4, 8, 15, 20, 29, 31, 38, 43, 55, 66, 76, 90, 92, 86, 114, 116, 120, 128, 131, 139, 136, 144, 146, 148, 149, 151] },
    { x: [0, -2, -2, 1, 4, 3, 8, 22, 18, 43, 35, 50, 63, 78, 99, 99, 109, 125, 146, 151, 162, 171, 179, 185, 191, 195, 199],
      y: [0, -1, -2, -1, 1, 0, -1, 6, 5, 11, 8, 14, 14, 26, 34, 50, 64, 77, 88, 98, 107, 115, 121, 125, 130, 135, 138] },
    { x: [0, -4, -4, -3, -4, -5, -5, -1, -7, 3, 6, 0, 0, -9, 13, 36, 57, 76, 93, 108, 121, 132, 142, 150, 157, 162, 167],
      y: [0, 4, 4, 5, 6, 7, 9, 7, 11, 10, 28, 20, 36, 32, 53, 52, 53, 72, 72, 84, 93, 101, 108, 113, 119, 123, 127] },
    { x: [0, -3, 7, 16, 25, 39, 51, 58, 75, 84, 107, 107, 111, 123, 142, 155, 160, 155, 171, 158, 169, 176, 176, 181, 183, 184, 186],
      y: [0, 10, 33, 48, 63, 76, 82, 99, 106, 118, 130, 134, 136, 136, 131, 150, 143, 146, 151, 138, 147, 145, 142, 143, 141, 142, 140] }
  ];

  function axisTravel(values, progress, target, q, strength, staccato) {
    var last = values.length - 1;
    var pos = progress * last;
    var lo = Math.floor(pos);
    function position(i) {
      var value = values[i];
      // 分离缓慢转向与短促回摆，让强度控制同时适配居中和边角构图。
      var base = i === 0 || i === last ? value :
        (values[Math.max(0,i-2)] + 2*values[i-1] + 3*value +
          2*values[i+1] + values[Math.min(last,i+2)]) / 9;
      var travel = base / values[last];
      var across = (target < 0 ? -1 : 1) * (value - base);
      var distance = Math.abs(target) < 1 ? values[last] * 0.23 : target;
      return (travel - q) * distance * Math.min(1, strength) +
        across * strength * (0.28 + staccato);
    }
    return U.lerp(position(lo), position(Math.min(last,lo+1)), pos - lo);
  }

  function handheldOffset(w, h, progress, plan, scene, q) {
    var path = handheldPaths[(scene.index - 1) % handheldPaths.length];
    var strength = plan.shakeStrength / 0.4;
    return {
      x: w / 720 * axisTravel(path.x, progress, (scene.anchor.x / 100 - 0.5) * 720, q, strength, plan.staccato),
      y: h / 540 * axisTravel(path.y, progress, (scene.anchor.y / 100 - 0.5) * 540, q, strength, plan.staccato)
    };
  }

  Renderer.prototype.renderAtTime = function (t) {
    var plan = this.plan;
    if (!plan || !this.ctx) return;
    var ctx = this.ctx;
    var W = this.W;
    var H = this.H;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
    ctx.fillStyle = (this.style && this.style.bg) || "#111111";
    ctx.fillRect(0, 0, W, H);

    if (plan.template === "carousel" || plan.template === "bounce") {
      ctx.save();
      PLL.drawLayout(this, t);
      ctx.restore();
      return;
    }
    var playbackTime = t;
    if (plan.reverse) t = Math.max(0, plan.duration - t);
    /* 镜头运动按 motionFps 量化采样：预览与导出共用同一套采样，避免导出后又变丝滑 */
    var mfps = plan.motionFps || 30;
    var tq = mfps >= 30 ? t : Math.floor(t * mfps + 1e-6) / mfps;

    if (plan.motionMode === "flow") tq = PLL.flowSample(plan, playbackTime) / mfps;
    var smooth = plan.motionMode === "smooth";
    var shake = plan.motionMode === "shake";
    var wild = plan.motionMode === "wild";
    if (smooth && plan.holdFrames > 1) {
      tq = Math.floor(t * mfps / plan.holdFrames + 1e-6) * plan.holdFrames / mfps;
    }
    var flow = smooth || plan.motionMode === "flow" || plan.motionMode === "shake";
    var loc = PLL.locate(plan, tq);
    var i = loc.index;
    var q = loc.q === undefined ? 1 : loc.q;

    if (this.current !== i) {
      this.prepare(i);
      this.current = i;
    }

    var sc = i > 0 ? plan.scenes[i] : null;
    var rest = !sc || sc.path === "cut" || !sc.steps || q >= 1;

    // 入场镜头按本幕时间连续拉远，首张和硬切也有独立运镜。
    var start = i ? plan.trans[i - 1] : 0;
    var end = i < plan.trans.length ? plan.trans[i] : plan.duration;
    // 每幕独立使用自己的时间，最后一幕的余量不再缩短前面的运镜。
    var span = Math.max(0.001, smooth || shake || plan.motionMode === "flow" ? end - start : Math.min(end - start, plan.transDur));
    var progress = U.clamp(((flow ? tq : t) - start) / span, 0, 1);
    if (shake && sc && sc.steps) {
      // 缩放与手持轨迹按同一时钟逐格采样，不在两次采样之间补平滑帧。
      var held = plan.holdFrames || 1;
      if (progress < 1) progress = Math.floor((tq - start) * mfps / held + 1e-6) * held / (span * mfps);
      var pos = progress * (sc.steps.length - 1);
      var step = Math.floor(pos);
      q = U.lerp(sc.steps[step], sc.steps[Math.min(step + 1, sc.steps.length - 1)], pos - step);
      rest = progress >= 1;
    }
    if (wild && sc && i === 1) {
      q = 0.045 + 0.955 * q;
    }
    if (smooth && sc) {
      // 共享缩放中心，起手即有下一张画面，末端减速。
      // 保留末端速度，避免落点附近看似停住再启动。
      var ease = plan.ease === undefined ? 0.45 : plan.ease;
      q = progress + ease * 0.8 * progress * (1 - progress);
      if (i === 1) q = 0.025 + 0.975 * q;
      rest = q >= 1;
    }
    var zoom = 1 + (i ? 0.28 : 0.11) * (1 - smoothStep(progress));

    ctx.save();
    if (rest && progress >= 1) {
      ctx.drawImage(this.getComp(i), 0, 0, W, H);
    } else if (!sc) {
      drawCard(ctx, this.getPhoto(0), W / 2, H / 2, W * zoom, H * zoom, 0);
    } else {
      var ax = (sc.anchor.x / 100) * W;
      var ay = (sc.anchor.y / 100) * H;
      var path = sc.path || "card";

      /* 新照片整帧铺在底下；横向/纵向揭示时带方向滑入，边缘始终有画面覆盖 */
      var nx = 0;
      var ny = 0;
      var bs = zoom;
      var amt = 0;
      if ((flow || wild) && path === "card") {
        // 前景和背景共用同一缩放中心，镜头从小图所在的局部逐格拉回全景。
        var focusX = (ax - W / 2) / (1 - sc.nestScale);
        var focusY = (ay - H / 2) / (1 - sc.nestScale);
        bs = 1 + (1 - q) * (1 / sc.nestScale - 1);
        nx = -focusX * (bs - 1);
        ny = -focusY * (bs - 1);
        if (plan.motionMode === "shake") {
          var offset = handheldOffset(W, H, progress, plan, sc, q);
          // 在背景可覆盖的范围内限制整台相机，前后景始终共享相同位移。
          var room = (bs - 1) / 2;
          var moveX = offset.x;
          var moveY = offset.y;
          ctx.translate(U.clamp(moveX, -room * W - nx, room * W - nx),
            U.clamp(moveY, -room * H - ny, room * H - ny));
        }
      } else if (path === "slideH" || path === "slideV") {
        /* 方向感交给卡片甩出，新照片只做很小的反向推镜，保证整帧始终有画面 */
        amt = (sc.slideAmt || 0.6) * (1 - q);
        nx = sc.dir.x * 0.018 * W * (1 - q);
        ny = sc.dir.y * 0.014 * H * (1 - q);
        bs += 0.04 * (1 - q);
      }
      drawCard(ctx, this.getPhoto(i), W / 2 + nx, H / 2 + ny, W * bs, H * bs, 0);

      /* 上一幕：整帧缩成卡片，带方向惯性，终点精确落在锚点 */
      var prev = this.getPhoto(i - 1);
      if (prev) {
        var ps = U.lerp(1, sc.nestScale, q);
        var pcx = U.lerp(W / 2, ax, q);
        var pcy = U.lerp(H / 2, ay, q);
        if (amt > 0) {
          var drift = amt * 0.42;
          pcx += sc.dir.x * drift * W;
          pcy += sc.dir.y * drift * H;
        }
        /* 卡片不能飞出画幅，否则会破坏整帧覆盖 */
        var cw2 = (W * ps) / 2;
        var ch2 = (H * ps) / 2;
        pcx = U.clamp(pcx, cw2, W - cw2);
        pcy = U.clamp(pcy, ch2, H - ch2);
        var prot = U.lerp(0, sc.rot, q);
        drawCard(ctx, prev, pcx, pcy, W * ps, H * ps, prot);
        // 让旧小图跟随上一张，等新背景充分露出后再交接，避免提前消失。
        var fade = shake ? (progress - 0.88) / 0.12 : plan.motionMode === "wild"
          ? (loc.p - 0.66) / 0.34
          : (q - 0.52) / 0.38;
        if (i > 1 && fade < 1) {
          ctx.save();
          ctx.globalAlpha = 1 - smoothStep(U.clamp(fade, 0, 1));
          drawCard(ctx, this.getComp(i - 1), pcx, pcy, W * ps, H * ps, prot);
          ctx.restore();
        }
      }
    }
    ctx.restore();
    if (this.vigAmount > 0.01) {
      ctx.globalAlpha = this.vigAmount;
      ctx.drawImage(this.getVignette(), 0, 0, W, H);
      ctx.globalAlpha = 1;
    }

    this.applyIntroOutro(playbackTime, plan);
  };

  /* 封面帧：渲染第 0 幕的稳定构图，但跳过 intro/outro 动画。
     开场 flash 在 t=0 是纯白屏、zoom 是放大裁切，直接取 t=0 拿不到干净画面，
     所以封面单独走这条路径，永远是照片本身。 */
  Renderer.prototype.renderPosterFrame = function () {
    var plan = this.plan;
    if (!plan || !this.ctx) return;
    var W = this.W;
    var H = this.H;
    var ctx = this.ctx;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
    ctx.fillStyle = (this.style && this.style.bg) || "#111111";
    ctx.fillRect(0, 0, W, H);

    this.prepare(0);
    this.current = 0;
    drawCard(ctx, this.getPhoto(0), W / 2, H / 2, W, H, 0);

    if (this.vigAmount > 0.01) {
      ctx.globalAlpha = this.vigAmount;
      ctx.drawImage(this.getVignette(), 0, 0, W, H);
      ctx.globalAlpha = 1;
    }
  };

  /* 开场 / 结尾动画：预览与导出共用，统一做在画布合成之后 */
  Renderer.prototype.applyIntroOutro = function (t, plan) {
    var ctx = this.ctx;
    var W = this.W;
    var H = this.H;
    if (!ctx || !plan) return;

    var intro = plan.intro || "none";
    var outro = plan.outro || "hold";
    var introDur = 0.4;
    var outroDur = 0.55;

    if (intro === "zoom" && t < introDur) {
      var zp = t / introDur;
      var k = 1 + 0.2 * (1 - smoothStep(zp));
      ctx.save();
      ctx.setTransform(k, 0, 0, k, (W - W * k) / 2, (H - H * k) / 2);
      ctx.drawImage(this.canvas, 0, 0);
      ctx.restore();
    }

    if (intro === "flash" && t < introDur) {
      var fp = t / introDur;
      ctx.fillStyle = "rgba(255,255,255," + Math.max(0, (1 - fp)).toFixed(3) + ")";
      ctx.fillRect(0, 0, W, H);
    }

    if (outro === "fade" && t > plan.duration - outroDur) {
      var fq = (t - (plan.duration - outroDur)) / outroDur;
      ctx.fillStyle = "rgba(0,0,0," + smoothStep(fq).toFixed(3) + ")";
      ctx.fillRect(0, 0, W, H);
    }

    if (outro === "flash" && t > plan.duration - 0.24) {
      var wq = (t - (plan.duration - 0.24)) / 0.24;
      ctx.fillStyle = "rgba(255,255,255," + smoothStep(wq).toFixed(3) + ")";
      ctx.fillRect(0, 0, W, H);
    }
  };

  /* 照片文字：直接烘焙进照片画布，因此会随照片一起缩放 / 旋转 / 显隐 */
  Renderer.prototype.paintPhotoText = function (ctx, photo) {
    var t = photo && photo.text;
    if (!t || !t.content) return;
    var raw = String(t.content).replace(/\r/g, "").slice(0, 80);
    if (!raw.trim()) return;
    var W = this.W, H = this.H;
    var font = fontStack(t.font);
    var weight = weightOf(t.font);
    var color = colorOf(t.color);
    var size = Math.max(10, Math.round(H * ((t.size || 9) / 100)));
    var maxW = W * 0.86;

    ctx.save();
    ctx.font = weight + " " + size + "px " + font;
    var lines = wrapText(ctx, raw, maxW);
    var lh = size * 1.28;
    var blockH = lines.length * lh;
    var blockW = 0;
    for (var i = 0; i < lines.length; i++) {
      blockW = Math.max(blockW, ctx.measureText(lines[i]).width);
    }
    var cx = (t.x === undefined || t.x === null ? 0.5 : t.x) * W;
    var cy = (t.y === undefined || t.y === null ? 0.5 : t.y) * H;
    var bx = clamp(cx - blockW / 2, W * 0.03, W * 0.97 - blockW);
    var by = clamp(cy - blockH / 2, H * 0.03, H * 0.97 - blockH);

    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.shadowColor = "rgba(0,0,0,0.5)";
    ctx.shadowBlur = Math.max(3, size * 0.16);
    ctx.shadowOffsetY = Math.max(1, size * 0.05);
    ctx.fillStyle = color;
    for (var j = 0; j < lines.length; j++) {
      ctx.fillText(lines[j], bx + blockW / 2, by + j * lh);
    }
    ctx.restore();
  };

  /* 文案变化后清缓存重建 */
  Renderer.prototype.invalidatePhotos = function () {
    this.clearCaches();
  };

  Renderer.prototype.dispose = function () {
    this.clearCaches();
    this.plan = null;
    this.photos = null;
    this.style = null;
    this.grainTile = null;
    this.vigCanvas = null;
    this.canvas = null;
    this.ctx = null;
  };

  function clamp(x, a, b) {
    return x < a ? a : x > b ? b : x;
  }

  function fontStack(font) {
    if (font === "serif") return '"Georgia","Songti SC","STSong","SimSun",serif';
    if (font === "hand") return '"Kaiti SC","STKaiti","KaiTi","Bradley Hand",cursive';
    if (font === "bold") return '"Arial Black","Impact","Helvetica Neue",sans-serif';
    return '"Helvetica Neue","PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif';
  }

  function weightOf(font) {
    if (font === "bold") return "900";
    if (font === "hand") return "400";
    return "700";
  }

  function colorOf(color) {
    if (color === "black") return "#14100d";
    if (color === "cream") return "#f6f0e4";
    if (color === "acid") return "#e3ff4b";
    if (color === "red") return "#ff4d4f";
    return "#ffffff";
  }

  function wrapText(ctx, text, maxW) {
    var s = String(text).replace(/\r/g, "");
    if (!s) return [];
    var hasCJK = /[\u2e80-\u9fff\u3400-\u4dbf\uf900-\ufaff\uff00-\uffef]/.test(s);
    var tokens = hasCJK ? s.split("") : s.split(/(\s+)/).filter(function (t) { return t.length; });
    var lines = [];
    var line = "";
    for (var i = 0; i < tokens.length; i++) {
      var t = tokens[i];
      var test = line + t;
      if (ctx.measureText(test).width > maxW && line) {
        lines.push(line.replace(/\s+$/, ""));
        line = hasCJK ? t : t.replace(/^\s+/, "");
      } else {
        line = test;
      }
    }
    if (line.replace(/\s+$/, "")) lines.push(line.replace(/\s+$/, ""));
    return lines.length ? lines : [s];
  }

  function smoothStep(x) {
    return x * x * (3 - 2 * x);
  }

  function drawCard(ctx, src, cx, cy, w, h, rot) {
    if (!src || w <= 0 || h <= 0) return;
    ctx.save();
    ctx.translate(cx, cy);
    if (rot) ctx.rotate(rot);
    ctx.drawImage(src, -w / 2, -h / 2, w, h);
    ctx.restore();
  }

  var grainTile = null;
  function makeGrainTile() {
    var size = 128;
    var c = document.createElement("canvas");
    c.width = size;
    c.height = size;
    var ctx = c.getContext("2d");
    var img = ctx.createImageData(size, size);
    var d = img.data;
    for (var i = 0; i < d.length; i += 4) {
      var v = Math.random() * 255;
      d[i] = v;
      d[i + 1] = v;
      d[i + 2] = v;
      d[i + 3] = 42 + Math.random() * 60;
    }
    ctx.putImageData(img, 0, 0);
    return c;
  }

  PLL.Renderer = Renderer;
  PLL.drawCard = drawCard;
})();
