/* 场景图：把照片 + 节拍编排成「上一幕缩成卡片」的场景序列 */
(function () {
  var PLL = (window.PLL = window.PLL || {});

  /* 各运镜模式的采样率与顿挫参数 */
  var INTENSITY = {
    smooth: {
      tempo: {slow: 2.6, normal: 1.8, fast: 1.2, rapid: 0.9}, rotK: 0, name: "丝滑",
      motionFps: 30, staccato: 0, holdFrames: 0, punch: 0.16, cuts: 0, slide: 0
    },
    flow: {
      tempo: {slow: 2.2, normal: 1.5, fast: 1, rapid: 0.7}, rotK: 0.38, name: "网感",
      motionFps: 10, staccato: 0.72, holdFrames: 1, punch: 0.6, cuts: 0, slide: 0
    },
    shake: {
      tempo: {slow: 2.6, normal: 2, fast: 1.5, rapid: 1}, rotK: 0.38, name: "抖动",
      motionFps: 10, staccato: 0.72, holdFrames: 1, punch: 0.6, cuts: 0, slide: 0
    },
    wild: {
      tempo: {slow: 1.8, normal: 1.4, fast: 1, rapid: 0.7}, rotK: 1.35, name: "抽帧",
      motionFps: 6, staccato: 0.86, holdFrames: 3, punch: 0.82, cuts: 0, slide: 0.4
    }
  };

  var MOTION_FPS_CHOICES = [5, 6, 8, 10, 15, 20, 30];

  // 横版参考中卡片宽度的逐格变化，前段加速，落位前逐渐收小。
  var SHAKE_WIDTHS = [720, 706, 688, 669, 646, 622, 596, 567, 537, 507, 476, 446, 417,
    389, 363, 339, 317, 296, 279, 264, 250, 239, 229, 220, 214, 208, 203];

  function anchorPoint(mode, w, h) {
    var mx = w * 0.255;
    var my = h * 0.3;
    var cx = w / 2;
    var cy = h / 2;
    if (mode === "center") return { x: cx, y: cy };
    if (mode === "tl") return { x: cx - mx, y: cy - my };
    if (mode === "tr") return { x: cx + mx, y: cy - my };
    if (mode === "bl") return { x: cx - mx, y: cy + my };
    if (mode === "br") return { x: cx + mx, y: cy + my };
    if (mode === "mid-l") return { x: cx - mx * 1.15, y: cy - my * 0.18 };
    if (mode === "mid-r") return { x: cx + mx * 1.15, y: cy + my * 0.18 };
    if (mode === "low-c") return { x: cx - mx * 0.12, y: cy + my * 1.05 };
    return { x: cx, y: cy };
  }

  function normFps(fps) {
    var best = 30;
    var bestD = 999;
    for (var i = 0; i < MOTION_FPS_CHOICES.length; i++) {
      var d = Math.abs(MOTION_FPS_CHOICES[i] - fps);
      if (d < bestD) {
        bestD = d;
        best = MOTION_FPS_CHOICES[i];
      }
    }
    return best;
  }

  /* 智能时长：确保每张照片至少有一幕，时长按运镜模式与节拍自然对齐 */
  function transitionCount(dur, interval, flow, wild) {
    var tail = flow ? interval * 0.9 : wild ? interval * 0.8 : 0.25;
    var t = flow || wild ? 0 : interval;
    var c = 0;
    while (t < dur - tail) {
      c++;
      t += interval;
    }
    return c;
  }

  function autoDuration(n, interval, flow, wild) {
    if (!interval || interval <= 0) interval = 1.6;
    var dur = interval * Math.max(1, n);
    var need = Math.max(0, n - 1);
    while (transitionCount(dur, interval, flow, wild) < need) {
      dur += interval;
    }
    return Math.max(0.01, dur);
  }

  /* 运动脚本：q 从 0 走到 1 的一组离散采样值，索引即「运动帧」
     丝滑 = 每帧一步且带缓动；网感/抽帧 = 定格 + 突进 + 急停 */
  function buildSteps(rnd, count, opt) {
    var q = [0];
    var n = count - 1;
    if (n < 1) return [0, 1];
    if (!opt || opt.staccato <= 0.001) {
      for (var i = 1; i <= n; i++) q.push(PLL.util.easeInOut(i / n));
      q[n] = 1;
      return q;
    }

    var st = opt.staccato;
    var holdCap = Math.max(1, opt.hold || 1);
    /* 有多少帧是真的在动，其余是定格 */
    var moves = Math.round(n * (0.55 + 0.35 * (1 - st)));
    moves = Math.max(2, Math.min(n, moves));

    /* 每步增量权重：不均匀，且随机挑一步做重拍突进 */
    var w = [];
    var j;
    for (j = 0; j < moves; j++) w.push(0.3 + Math.pow(rnd(), 2) * 1.7);
    if (rnd() < 0.45) {
      var dom = Math.floor(rnd() * moves);
      w[dom] += 1.2 + opt.punch * 2.2;
    }
    var sum = 0;
    for (j = 0; j < moves; j++) sum += w[j];
    var inc = [];
    for (j = 0; j < moves; j++) inc.push(w[j] / sum);

    /* 单步不许一口吃完，超出的部分均摊给其它步，避免整段塌成一次跳变 */
    var spare = 0;
    for (j = 0; j < moves; j++) {
      if (inc[j] > 0.55) {
        spare += inc[j] - 0.55;
        inc[j] = 0.55;
      }
    }
    var rest = 0;
    for (j = 0; j < moves; j++) rest += inc[j];
    if (rest < 1) {
      var add = (1 - rest) / moves;
      for (j = 0; j < moves; j++) {
        if (inc[j] < 0.55) inc[j] += add;
      }
    }

    /* 排布：首末必须是运动帧，中间把定格随机打散，连续定格不超过 holdCap */
    var mid = [];
    for (j = 0; j < moves - 2; j++) mid.push("m");
    for (j = 0; j < n - moves; j++) mid.push("h");
    for (j = mid.length - 1; j > 0; j--) {
      var t2 = Math.floor(rnd() * (j + 1));
      var tmp = mid[j];
      mid[j] = mid[t2];
      mid[t2] = tmp;
    }
    var run = 0;
    for (j = 0; j < mid.length; j++) {
      run = mid[j] === "h" ? run + 1 : 0;
      if (run > holdCap) {
        for (var m2 = j + 1; m2 < mid.length; m2++) {
          if (mid[m2] === "m") {
            mid[m2] = "h";
            mid[j] = "m";
            run = 0;
            break;
          }
        }
      }
    }
    var slots = ["m"].concat(mid);
    slots.push("m");

    var last = 0;
    var k = 0;
    for (var s2 = 0; s2 < n; s2++) {
      if (slots[s2] === "m") {
        last = Math.min(0.97, last + inc[Math.min(k, inc.length - 1)]);
        k++;
      }
      q.push(last);
    }
    q[n] = 1;
    return q;
  }

  function buildPlan(opts) {
    var photos = opts.photos;
    var n = photos.length;
    var beat = opts.beat || { beats: [], ioi: 0.42, bpm: 143, duration: 13.4 };
    if (opts.template === "carousel" || opts.template === "bounce") return PLL.flashPlan(opts, beat);
    var mode = INTENSITY[opts.intensity] || INTENSITY.flow;

    var shake = mode === INTENSITY.shake;
    var shakeStrength = PLL.util.clamp(opts.shakeStrength === undefined ? 0.4 : opts.shakeStrength, 0, 1);
    var flow = mode === INTENSITY.flow || shake || mode === INTENSITY.smooth;
    var wild = mode === INTENSITY.wild;
    var motionFps = normFps(opts.motionFps || mode.motionFps);
    if (motionFps <= 0) motionFps = 30;

    var musicDur = beat.duration || 13.4;
    var interval = mode.tempo[opts.tempo] || mode.tempo.fast;

    var dur;
    if (opts.durationMode === "auto") {
      dur = autoDuration(n, interval, flow, wild);
    } else if (opts.durationMode === "music") {
      dur = musicDur;
    } else {
      dur = Number(opts.durationMode) || musicDur;
    }
    dur = Math.max(0.01, dur);

    var rnd = PLL.rng.create(opts.seed || 1);
    // 每幕都从绝对时间推算，避免把上一幕的拍点偏差带到下一幕。
    var trans = [0];
    var rounds = Math.max(1, Math.round(dur / interval));
    var period = dur / rounds;
    var windowSec = Math.min(0.18, period * 0.20);
    var marks = beat.beats || [];
    for (var round = 1; round < rounds; round++) {
      var nominal = round * period;
      var playback = opts.reverse ? dur - nominal : nominal;
      var best = playback, score = Infinity;
      var cycle = Math.floor(playback / musicDur);
      for (var loop = Math.max(0, cycle - 1); loop <= cycle + 1; loop++) {
        var local = playback - loop * musicDur;
        if (local < -windowSec || local > musicDur + windowSec) continue;
        for (var m = 0; m < marks.length; m++) {
          var delta = Math.abs(marks[m].t - local);
          if (delta > windowSec || marks[m].t >= musicDur) continue;
          var cost = delta - windowSec * 0.7 * (marks[m].s || 0);
          if (cost < score) {
            score = cost;
            best = loop * musicDur + marks[m].t;
          }
        }
      }
      var target = opts.reverse ? dur - best : best;
      var grid = Math.round(target * motionFps) / motionFps;
      trans.push(grid);
    }

    var sceneCount = trans.length + 1;
    var scenes = [];

    /* 运镜参数：模式给默认值，高级设置可覆盖 */
    var staccato = opts.staccato === undefined ? mode.staccato : opts.staccato;
    var punch = opts.punch === undefined ? mode.punch : opts.punch;
    var cutRatio = opts.cutRatio === undefined ? mode.cuts : opts.cutRatio;
    var slideP = opts.slide === undefined ? mode.slide : opts.slide;

    var baseScale = (opts.nestPct || 15) / 100;
    var baseRot = ((opts.rotDeg === undefined ? 2.6 : opts.rotDeg) * Math.PI) / 180;

    var beats = [];
    if (beat.beats && beat.beats.length) {
      var loopStep = Math.max(musicDur, 0.1);
      for (var offset = 0; offset < dur; offset += loopStep) {
        for (var b = 0; b < beat.beats.length; b++) {
          var mark = beat.beats[b];
          if (offset + mark.t < dur) beats.push({ t: offset + mark.t, s: mark.s });
        }
      }
    }

    var lastAnchor = null;
    function makeScene(i) {
      var am = opts.anchorMode;
      if (am === "diag") {
        am = i % 2 === 0 ? "tl" : "br";
      } else if (am === "surround") {
        am = ["tl", "tr", "br", "bl"][i % 4];
      } else if (am === "random") {
        /* 随机落点池：四个角 + 居中 + 左右中 + 下中。
           之前 flow 模式把池子砍成只剩四个角，导致「随机」实际就是顺时针转圈，
           这里统一放开，三种运镜都能落到居中/侧边/下中等非角落位置。 */
        var pool = shake ? ["tl", "tr", "bl", "br"] : ["tl", "tr", "bl", "br", "center", "mid-l", "mid-r", "low-c", "tl", "br"];
        // 第 0 幕是底图，缩小从第 1 幕起，反向放大从最后一幕起。
        var entry = i === 1 || i >= sceneCount - 1;
        var choices = pool.filter(function (name) {
          return name !== lastAnchor && (!entry || (name !== "center" && name !== opts.previousEntry));
        });
        am = choices[Math.floor(rnd() * choices.length)];
      }
      lastAnchor = am;

      var a = anchorPoint(am, 100, 100);
      var scale = baseScale;
      scale = PLL.util.clamp(scale, 0.08, 0.5);

      if (flow) {
        /* 小图要贴边留出旋转余量，但不能把所有位置都压成四个角。
           之前的写法是「只要不是 50 就吸到边缘」，结果 center、mid-l、mid-r、low-c
           全被拉成角落，随机落点等于失效。
           现在按位置类型区别处理：
             - 角（tl/tr/bl/br）：双向贴边
             - mid-l / mid-r：只有 x 贴边，y 保持中段
             - low-c：只有 y 贴底，x 保持居中
             - center：不动
           用「是否为整 50」判断不够，因为 low-c 的 x 是 50-12*0.12=48.8，
           mid-l 的 y 也不是 50，所以这里显式按 am 分流。 */
        var inset = 100 * (scale / 2 + (shake ? 0.097 : 0.035));
        var isCorner = am === "tl" || am === "tr" || am === "bl" || am === "br";
        var isMidSide = am === "mid-l" || am === "mid-r";
        var isLowC = am === "low-c";
        if (isCorner) {
          a.x = a.x < 50 ? inset : 100 - inset;
          a.y = a.y < 50 ? inset : 100 - inset;
        } else if (isMidSide) {
          a.x = a.x < 50 ? inset : 100 - inset;
        } else if (isLowC) {
          a.y = 100 - inset;
        }
        /* center 保持 (50,50) 不动 */
      }

      /* 运镜路径：缩成卡片 / 横向揭示 / 纵向揭示 / 硬切 */
      var path = "card";
      var dirX = 1;
      var dirY = 0;
      if (i > 0) {
        var rr = rnd();
        if ((flow || wild) && i === 1) {
          path = "card";
        } else if (rr < cutRatio) {
          path = "cut";
        } else if (rr < cutRatio + slideP * 0.52) {
          path = "slideH";
          dirX = rnd() < 0.5 ? -1 : 1;
          dirY = 0;
        } else if (rr < cutRatio + slideP) {
          path = "slideV";
          dirX = 0;
          dirY = rnd() < 0.5 ? -1 : 1;
        }
      }

      return {
        index: i,
        photoIndex: i % n,
        icon: -1,
        anchor: a,
        anchorName: am,
        nestScale: scale,
        rot: (rnd() * 2 - 1) * baseRot * mode.rotK,
        path: path,
        dir: { x: dirX, y: dirY },
        slideAmt: path === "card" || path === "cut" ? 0 : PLL.rng.range(rnd, 0.5, 0.92),
        steps: null,
        crop: {
          zoom: PLL.rng.range(rnd, 1.01, 1.12),
          ox: PLL.rng.range(rnd, -0.035, 0.035),
          oy: PLL.rng.range(rnd, -0.035, 0.035)
        }
      };
    }

    for (var i = 0; i < sceneCount; i++) scenes.push(makeScene(i));

    /* 转场时长对齐到运动帧，避免半帧错位 */
    var baseDur = flow ? Math.min(interval, dur - trans[trans.length - 1] - 0.05) : Math.min(interval * 0.94, 0.95);
    if (wild) baseDur = interval * 0.72;
    baseDur = Math.max(0.34, baseDur);
    if (shake || mode === INTENSITY.smooth) baseDur = interval;
    var stepCount = Math.max(3, Math.round(baseDur * motionFps));
    var transDur = stepCount / motionFps;

    // 循环时给回到第一张的动作留出独立时间，避免挤进最后一帧。
    if (opts.outro === "loop" && scenes[scenes.length - 1].photoIndex !== 0) {
      var last = trans[trans.length - 1];
      var split = Math.round((last + dur) * motionFps / 2) / motionFps;
      if (split > last && split < dur) {
        trans.push(split);
        var loopScene = makeScene(scenes.length);
        loopScene.photoIndex = 0;
        scenes.push(loopScene);
      }
    }

    /* 每幕生成运动脚本；重拍起手的转场直接突进 */
    for (var s = 1; s < scenes.length; s++) {
      var sc = scenes[s];
      var start = trans[s - 1];
      var end = s < trans.length ? trans[s] : dur;
      var spanFrames = Math.max(1, Math.round((end - start) * motionFps));
      var strong = 0;
      for (var bb = 0; bb < beats.length; bb++) {
        if (Math.abs(beats[bb].t - start) < 0.06) strong = Math.max(strong, beats[bb].s || 0);
      }
      sc.beatStrong = strong > 0.5;

      if (sc.path === "cut") {
        sc.steps = null;
        continue;
      }
      if (mode === INTENSITY.flow) {
        // 起始采样本身占一帧，额外定格仅加在播放起点，不抽掉运动中的帧。
        // 短转场尽量保留至少两个运动步长。
        var extraHold = Math.min(Math.max(0, (opts.holdFrames || 1) - 1), Math.max(0, spanFrames - 2));
        var travel = spanFrames - extraHold;
        sc.steps = [0];
        for (var frame = 1; frame <= spanFrames; frame++) {
          var elapsed = opts.reverse ? Math.min(frame, travel) : Math.max(0, frame - extraHold);
          var u = elapsed / travel;
          var eased = u + (u * u * (3 - 2 * u) - u) * (0.35 + 0.55 * staccato);
          sc.steps.push(eased + punch * 0.38 * eased * (1 - eased));
        }
        continue;
      }
      if (flow) {
        var hold = shake ? 1 : Math.max(1, opts.holdFrames || mode.holdFrames);
        // 丝滑和手持模式沿用原运镜曲线。
        var weights = [0.85, 1.1, 0.92, 1.05, 1, 0.86, 1.12, 0.96, 1.1, 0.9, 1.14];
        var total = 0;
        sc.steps = [0];
        for (var j = 1; j <= stepCount; j++) {
          var weight = weights[(j + 3 * s) % weights.length];
          var advance = 1 + staccato * (weight - 1) + (j % 5 === 0 ? 0.32 * punch : 0);
          if (shake) {
            var sample = (j - 0.5) / stepCount * (SHAKE_WIDTHS.length - 1);
            var kWidth = Math.floor(sample);
            advance = Math.pow(SHAKE_WIDTHS[kWidth] - SHAKE_WIDTHS[kWidth + 1], 0.7 + punch * 0.5);
          }
          if (j % hold === 0 || j === stepCount) total += advance;
          sc.steps.push(total);
        }
        for (var h = 1; h <= stepCount; h++) sc.steps[h] /= total;
        continue;
      }
      var wildSteps = Math.min(stepCount, Math.max(1, spanFrames - 1));
      var steps = buildSteps(rnd, wildSteps + 1, {
        staccato: staccato,
        punch: punch,
        hold: opts.holdFrames === undefined ? mode.holdFrames : opts.holdFrames
      });
      if (wild) {
        // 前半段保留主体，后半段分步缩小，落位后定格至下一拍。
        for (var key = 1; key < wildSteps; key++) {
          var phase = key / wildSteps;
          steps[key] = 0.68 * steps[key] + 0.32 * (1 - Math.pow(1 - phase, 2));
        }
      } else if (sc.beatStrong && steps.length > 2 && staccato > 0.05) {
        steps[1] = Math.max(steps[1], 0.3 + rnd() * 0.28);
        for (var q2 = 2; q2 < steps.length; q2++) {
          if (steps[q2] < steps[q2 - 1]) steps[q2] = steps[q2 - 1];
        }
      }
      sc.steps = steps;
    }

    return {
      duration: dur,
      frames: Math.round(dur * 30),
      fps: 30,
      interval: interval,
      scenes: scenes,
      trans: trans,
      transDur: transDur,
      stepCount: stepCount,
      motionFps: motionFps,
      staccato: staccato,
      punch: punch,
      cutRatio: cutRatio,
      holdFrames: opts.holdFrames || 1,
      motionMode: opts.intensity,
      shakeStrength: shake ? shakeStrength : 0,
      beats: beats,
      bpm: beat.bpm || 143,
      intensity: opts.intensity,
      intro: opts.intro || "none",
      outro: opts.outro || "hold",
      style: opts.style,
      seed: opts.seed
    };
  }

  /* 当前时刻属于第几幕、转场进度、运动脚本采样值 */
  function locate(plan, time) {
    var idx = 0;
    for (var i = 0; i < plan.trans.length; i++) {
      if (time >= plan.trans[i]) idx = i + 1;
    }
    if (idx === 0) return { index: 0, p: 1, q: 1, step: -1 };

    var sc = plan.scenes[idx];
    var start = plan.trans[idx - 1];
    var mfps = plan.motionFps || 30;
    var el = time - start;
    var stepIdx = Math.floor(el * mfps + 1e-6);
    var steps = sc.steps;
    var lastIdx = steps ? steps.length - 1 : 0;

    if (!steps || stepIdx >= lastIdx) {
      return { index: idx, p: 1, q: 1, step: lastIdx };
    }
    if (stepIdx < 0) stepIdx = 0;
    return {
      index: idx,
      p: PLL.util.clamp(el / plan.transDur, 0, 1),
      q: steps[stepIdx],
      step: stepIdx
    };
  }

  // 从播放起点计数，避免反向播放时第一帧只显示一个视频帧。
  PLL.flowSample = function (plan, playbackTime) {
    var rate = plan.motionFps;
    var tick = Math.floor(playbackTime * rate + 1e-6);
    return plan.reverse ? Math.max(0, Math.round(plan.duration * rate) - tick) : tick;
  };

  PLL.buildPlan = buildPlan;
  PLL.locate = locate;
  PLL.INTENSITY = INTENSITY;
  PLL.MOTION_FPS_CHOICES = MOTION_FPS_CHOICES;
})();
