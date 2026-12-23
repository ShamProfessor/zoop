/* ZOOP · 交互层 */
(function () {
  var PLL = window.PLL || {};
  var U = PLL.util;

  var RATIO = {
    "3:4": [3, 4],
    "9:16": [9, 16],
    "1:1": [1, 1],
    "16:9": [16, 9]
  };

  var RES = {
    "3:4": { 720: [720, 960], 1080: [1080, 1440] },
    "9:16": { 720: [720, 1280], 1080: [1080, 1920] },
    "1:1": { 720: [720, 720], 1080: [1080, 1080] },
    "16:9": { 720: [1280, 720], 1080: [1920, 1080] }
  };

  /* 运镜模式的默认采样率与顿挫参数 */
  var MOTION_DEFAULTS = {
    smooth: { motionFps: 30, staccato: 0, holdFrames: 1, punch: 16, cutPct: 0 },
    flow: { motionFps: 10, staccato: 72, holdFrames: 1, punch: 60, cutPct: 0 },
    shake: { motionFps: 10, staccato: 72, holdFrames: 1, punch: 60, cutPct: 0 },
    wild: { motionFps: 6, staccato: 86, holdFrames: 3, punch: 82, cutPct: 0 }
  };

  var state = {
    anchorMode: "random",
    template: "zoom",
    direction: "out",
    flash: "black",
    repeat: "loop",
    effects: {carousel: 65, bounce: 48},
    ease: 45,
    intensity: "flow",
    tempo: "fast",
    shakeStrength: 40,
    shakeNest: 28,
    toss: "up",
    approach: "out",
    motionFps: 10,
    staccato: 72,
    holdFrames: 1,
    punch: 60,
    cutPct: 0,
    motionDirty: false,
    style: "hk",
    ratio: "3:4",
    durationMode: "auto",
    intro: "none",
    outro: "hold",
    activeTab: "photos",
    panelOpen: true,
    textPhotoId: null,
    nest: 15,
    rotDeg: 2.6,
    grain: 35,
    vig: 30,
    seed: freshSeed(),
    music: "01",
    res: "1080"
  };

  function freshSeed() { return Math.floor(Math.random() * 4294967295) + 1; }
  var defaults = JSON.parse(JSON.stringify(state));
  var store = new PLL.PhotoStore();
  var engine = new PLL.AudioEngine();
  var renderer = new PLL.Renderer();
  var player = new PLL.Player();
  var plan = null;
  var previewEls = {};
  var pendingReplaceId = null;
  var lastResult = null;
  var toastTimer = 0;
  var exportCancelSignal = null;
  var exporting = false;
  var hasUserPhotos = false;

  var $ = function (id) {
    return document.getElementById(id);
  };

  /* ---------------- 初始化 ---------------- */
  function boot() {
    previewEls = {
      stage: $("stage"),
      canvas: $("stageCanvas"),
      loading: $("stageLoading"),
      playBtn: $("playBtn"),
      playIcon: $("playIcon"),
      tlPlayBtn: $("tlPlayBtn"),
      tlPlayIcon: $("tlPlayIcon"),
      bgCanvas: $("previewBg"),
      tlTrack: $("tlTrack"),
      tlFill: $("tlFill"),
      tlKnob: $("tlKnob"),
      tlBeats: $("tlBeats"),
      timeText: $("timeText"),
      beatText: $("beatText"),
      stageTag: $("stageTag"),
      strip: $("strip"),
      photoHint: $("photoHint"),
      musicNote: $("musicNote"),
      intensityNote: $("intensityNote")
    };


    if (previewEls.bgCanvas) {
      previewEls.bgCanvas.width = 48;
      previewEls.bgCanvas.height = 64;
    }
    var _renderAtTime = renderer.renderAtTime.bind(renderer);
    renderer.renderAtTime = function (t) {
      _renderAtTime(t);
      paintBackdrop();
    };
    player.attach(renderer, engine);
    player.onTick = onTick;
    player.onEnd = onEnd;
    player.onBlocked = function () {
      toast("音频已中断，轻点播放继续");
    };
    function leave() { player.hide(); }
    function enter() {
      if (document.hidden) return;
      if (exporting || !plan) player.resumeOnShow = false;
      player.show();
    }
    document.addEventListener("visibilitychange", function () {
      if (document.hidden) leave();
      else enter();
    });
    window.addEventListener("pagehide", leave);
    window.addEventListener("pageshow", enter);
    window.addEventListener("focus", enter);
    // 在手势同步调用栈中激活音频，避免等待文件选择或解码后失去激活资格。
    function activateAudio() {
      if (!document.hidden && !exporting && (!engine.ctx || engine.ctx.state !== "running"))
        engine.resume();
    }
    document.addEventListener("touchend", activateAudio, {capture:true, passive:true});
    document.addEventListener("click", activateAudio, true);

    applyWindowInfo();
    bindUI();
    bindSheets();

    if (window.ResizeObserver) {
      var rzTimer = 0;
      var rz = new ResizeObserver(function () {
        clearTimeout(rzTimer);
        rzTimer = setTimeout(layoutPreview, 120);
      });
      rz.observe($("previewArea"));
    }


    Promise.all([loadDemo(), restoreTrack().catch(function () {
      state.music = "";
      syncMusicButtons();
      toast("音乐载入失败，请重新选择音乐");
    })])
      .then(function () {
        return rebuild(true);
      })
      .then(function () {
        previewEls.loading.setAttribute("hidden", "hidden");
        if (previewEls.loading.parentNode) previewEls.loading.parentNode.removeChild(previewEls.loading);
        if (plan && !exporting && !player.playing && !document.hidden && engine.buffer &&
            engine.ctx && engine.ctx.state === "running") player.play(0);
      })
      .catch(function (e) {
        toast("照片加载失败，请重新选择");
      });

    window.addEventListener("resize", function () {
      clearTimeout(window.__pllRz);
      window.__pllRz = setTimeout(function () {
        layoutPreview();
        if (plan) {
          renderer.setContent(plan, store.items, PLL.STYLES[state.style], {
            grain: state.grain / 100,
            vignette: state.vig / 100
          });
          renderer.renderAtTime(player.time());
        }
      }, 180);
    });
  }

  function loadDemo() {
    var urls = [
      "./assets/demo/photo1.jpg",
      "./assets/demo/photo2.jpg",
      "./assets/demo/photo3.jpg",
      "./assets/demo/photo4.jpg"
    ];
    var chain = Promise.resolve();
    urls.forEach(function (u) {
      chain = chain.then(function () {
        return store.loadUrl(u, "示例照片", true, true).catch(function () {});
      });
    });
    return chain;
  }

  /* ---------------- 尺寸 ---------------- */
  function layoutPreview() {
    var area = $("previewArea");
    var stage = previewEls.stage;
    var r = RATIO[state.ratio];
    var cs = area ? getComputedStyle(area) : null;
    var aw = (area ? area.clientWidth : 340) -
      (cs ? (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0) : 0);
    var ah = (area ? area.clientHeight : 480) -
      (cs ? (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0) : 0);
    if (aw < 80) aw = 340;
    if (ah < 80) ah = 480;
    var w = aw;
    var h = aw * r[1] / r[0];
    if (h > ah) {
      h = ah;
      w = ah * r[0] / r[1];
    }
    w = Math.max(120, Math.floor(w));
    h = Math.max(120, Math.floor(h));
    stage.style.width = w + "px";
    stage.style.height = h + "px";
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var cw = Math.min(1080, Math.round(w * dpr));
    var ch = Math.round(cw * r[1] / r[0]);
    renderer.bind(previewEls.canvas, cw, ch);
    if (plan) renderer.renderAtTime(player.offset);
    paintBackdrop(true);
  }

  /* ---------------- 计划重建 ---------------- */
  function rebuild(keepTime) {
    if (!store.items.length) return Promise.resolve();
    $("stage").classList.remove("empty");
    $("shuffleBtn").disabled = $("clearPhotos").disabled = false;
    var t = keepTime ? player.time() : 0;
    var beat = beatData();
    var style = PLL.STYLES[state.style];

    layoutPreview();

    plan = PLL.buildPlan({
      photos: store.items,
      template: state.template,
      repeat: state.repeat === "loop",
      effect: (state.effects[state.template] || 0) / 100,
      flash: state.flash,
      toss: state.toss,
      approach: state.approach,
      beat: beat,
      seed: state.seed,
      previousEntry: state.previousEntry,
      intensity: state.intensity,
      tempo: state.tempo,
      reverse: state.direction === "in",
      shakeStrength: state.shakeStrength / 100,
      anchorMode: state.anchorMode,
      nestPct: state.intensity === "shake" ? state.shakeNest : state.nest,
      rotDeg: state.rotDeg,
      durationMode: state.durationMode,
      style: state.style,
      motionFps: state.motionFps,
      staccato: state.staccato / 100,
      holdFrames: state.holdFrames,
      punch: state.punch / 100,
      cutRatio: state.cutPct / 100,
      intro: state.intro,
      outro: state.outro
    });

    plan.template = state.template;

    plan.ease = state.ease / 100;
    plan.reverse = state.template === "zoom" && state.direction === "in";
    if (plan.reverse) {
      plan.scenes.forEach(function (scene, index) {
        scene.photoIndex = (plan.scenes.length - 1 - index) % store.items.length;
      });
    }
    renderer.setContent(plan, store.items, style, {
      grain: state.grain / 100,
      vignette: state.vig / 100
    });
    player.setDuration(plan.duration);
    player.offset = Math.min(t, Math.max(0, plan.duration - 0.05));
    renderer.renderAtTime(player.offset);

    previewEls.beatText.textContent = Math.round(plan.bpm) + " BPM · " + plan.scenes.length + " 幕";
    previewEls.timeText.textContent = U.formatTime(player.offset) + " / " + U.formatTime(plan.duration);
    previewEls.stageTag.textContent = style.name;
    previewEls.tlFill.style.width = (player.offset / plan.duration) * 100 + "%";
    previewEls.tlKnob.style.left = (player.offset / plan.duration) * 100 + "%";
    drawBeatMarks(plan);
    renderStrip();
    updateHints();
    syncTextPanel();
    return Promise.resolve(plan);
  }

  function beatData() {
    return { phase: engine.phase, beats: engine.beats, ioi: engine.ioi || 0.42, bpm: engine.bpm || 143,
      duration: engine.duration || 13.4 };
  }

  function drawBeatMarks(p) {
    var host = previewEls.tlBeats;
    host.innerHTML = "";
    var frag = document.createDocumentFragment();
    var step = Math.max(1, Math.round(p.beats.length / 26));
    for (var i = 0; i < p.beats.length; i += step) {
      var b = document.createElement("i");
      b.style.left = (p.beats[i].t / p.duration) * 100 + "%";
      b.style.opacity = p.beats[i].s > 0.55 ? 0.55 : 0.25;
      frag.appendChild(b);
    }
    host.appendChild(frag);
  }

  function updateHints() {
    var n = store.items.length;
    previewEls.photoHint.textContent = n + " 张";
    previewEls.musicNote.textContent = engine.name ? engine.name + " · " + U.formatTime(engine.duration) : "选择音乐";
    var hint;
    if (!plan) return;
    var coversAll = plan ? plan.scenes.length >= n : true;
    if (state.durationMode === "auto") {
      hint = "智能时长 · 每张照片至少出现一次";
    } else if (!coversAll) {
      hint = state.durationMode === "music" ? "音乐较短，部分照片不会完整出现" : "当前时长较短，部分照片不会完整出现";
    } else if (state.durationMode === "music") {
      hint = "时长跟随音乐";
    } else if (!engine.buffer) {
      hint = "选择音乐后可跟随原曲时长";
    } else {
      hint = plan.duration > engine.duration ? "音乐将循环播放至片尾" : "音乐将随画面结束";
    }
    $("durationHint").textContent = "成片 " + U.formatTime(plan.duration) + " · " + hint;
    if (state.template !== "zoom") {
      markOn("repeatChips", "repeat", state.durationMode === "auto" ? state.repeat : "");
      var repeatHint = state.repeat === "loop" ? "不足 8 秒时，按顺序重复照片" : "每张照片仅使用一次";
      if (state.durationMode !== "auto") repeatHint = "当前时长由音乐页指定，选择上方任一选项可恢复智能时长";
      $("repeatNote").textContent = repeatHint + " · " + U.formatTime(plan.duration) + " · " + plan.scenes.length + " 幕";
    }
    previewEls.intensityNote.textContent =
      state.direction === "in" ? "逐层放大" : state.intensity === "smooth"
        ? "连续运镜 · 平滑拉远"
        : state.intensity === "wild"
        ? "分步缩小 · 落位定格"
        : state.intensity === "shake"
        ? "逐格拉远 · 手持跟移"
        : "短暂停留 · 逐格卡点";
  }

  /* ---------------- 播放 ---------------- */
  function onTick(t, playing) {
    if (!plan) return;
    previewEls.tlFill.style.width = (t / plan.duration) * 100 + "%";
    previewEls.tlKnob.style.left = (t / plan.duration) * 100 + "%";
    previewEls.timeText.textContent = U.formatTime(t) + " / " + U.formatTime(plan.duration);
    setPlayingUI(playing);
  }

  function onEnd() {
    setPlayingUI(false);
    previewEls.tlFill.style.width = "0%";
    previewEls.tlKnob.style.left = "0%";
    previewEls.timeText.textContent = "0.0s / " + U.formatTime(plan.duration);
    if (renderer) renderer.renderAtTime(0);
  }

  var bgStamp = 0;
  function paintBackdrop(force) {
    var bg = previewEls.bgCanvas;
    var src = previewEls.canvas;
    if (!bg || !src || !bg.width || !src.width) return;
    var now = Date.now();
    if (!force && now - bgStamp < 100) return;
    bgStamp = now;
    var ctx = bg.getContext("2d");
    if (!ctx) return;
    var dw = bg.width, dh = bg.height;
    var sw = src.width, sh = src.height;
    var k = Math.max(dw / sw, dh / sh);
    ctx.clearRect(0, 0, dw, dh);
    ctx.drawImage(src, (dw - sw * k) / 2, (dh - sh * k) / 2, sw * k, sh * k);
    ctx.fillStyle = "rgba(16, 14, 12, 0.58)";
    ctx.fillRect(0, 0, dw, dh);
  }

  function setPlayingUI(playing) {
    previewEls.playBtn.className = "stage-play" + (playing ? " is-playing" : "");
    previewEls.playIcon.className = "icon-play" + (playing ? " is-pause" : "");
    previewEls.playBtn.setAttribute("aria-label", playing ? "暂停" : "播放");
    if (previewEls.tlPlayBtn) {
      previewEls.tlPlayBtn.className = "tl-play" + (playing ? " is-playing" : "");
      previewEls.tlPlayIcon.className = "icon-play" + (playing ? " is-pause" : "");
      previewEls.tlPlayBtn.setAttribute("aria-label", playing ? "暂停" : "播放");
    }
  }

  function randomizeEntry() {
    state.seed = freshSeed();
    if (!plan || plan.template !== "zoom") return;
    var entry = plan.scenes[plan.reverse ? plan.scenes.length - 1 : 1];
    state.previousEntry = entry && entry.anchorName;
  }

  function togglePlay() {
    if (!plan) return;
    if (player.playing && engine.buffer && (!engine.ctx || engine.ctx.state !== "running" ||
        (performance.now() - player.lastAdvance > 500 && player.time() <= player.lastTime))) {
      player.recover();
      return;
    }
    engine.resume();
    if (player.playing) {
      player.pause();
      setPlayingUI(false);
    } else {
      if (!player.offset && state.template === "zoom" && state.anchorMode === "random") {
        randomizeEntry();
        rebuild(false);
      }
      player.play(player.offset);
    }
  }

  /* ---------------- UI 绑定 ---------------- */
  function bindUI() {
    function replay() {
      player.pause();
      engine.resume();
      return rebuild(false).then(function () { if (plan) player.play(0); });
    }
    bindChips("templateChips", "template", function (value) {
      var changed = value !== state.template;
      state.template = value;
      $("flashOptions").hidden = value === "zoom";
      if (value !== "zoom") {
        $("effectLabel").textContent = value === "carousel" ? "推近幅度" : "滚动幅度";
        $("effectRange").value = state.effects[value];
        $("effectVal").textContent = state.effects[value] + "%";
      }
      $("zoomOptions").hidden = value !== "zoom";
      $("bounceOptions").hidden = value !== "bounce";
      document.querySelector('[data-tab="compose"]').hidden = value !== "zoom";
      if (changed) return chooseMusic(preferred[value]);
      return replay();
    });
    bindChips("repeatChips", "repeat", function (v) {
      state.repeat = v;
      state.durationMode = "auto";
      markOn("durationChips", "duration", "auto");
      return replay();
    });
    bindSlider("effectRange", "effectVal", function (v) {
      state.effects[state.template] = v;
      return v + "%";
    });
    bindChips("tempoChips", "tempo", function (value) {
      state.tempo = value;
      return replay();
    });
    bindChips("directionChips", "direction", function (value) {
      state.direction = value;
      return replay();
    });
    ["toss", "approach"].forEach(function (key) {
      bindChips(key + "Chips", key, function (value) {
        state[key] = value;
        return replay();
      });
    });
    bindChips("flashChips", "flash", function (value) {
      state.flash = value;
      return replay();
    });
    $("restyleBtn").addEventListener("click", function () {
      closeSheets();
      state.activeTab = "motion";
      state.panelOpen = true;
      syncPanel();
      $("templateChips").parentNode.scrollTop = 0;
    });
    $("followGuide").addEventListener("click", function () {
      toast("点右上角「···」，再点作者旁的「关注」");
    });
    $("shareTool").addEventListener("click", async function () {
      var mt = window.xhs && window.xhs.miniTool;
      if (!mt || typeof mt.share !== "function") {
        toast("请在小红书 App 全屏打开，点右上角「···」分享");
        return;
      }
      this.disabled = true;
      try {
        await mt.share({ type: "card" });
      } catch (err) {
        toast(err && err.errCode == 15503 ? "今天的分享次数已达上限" : "请在小红书 App 全屏打开后分享");
      } finally {
        this.disabled = false;
      }
    });
    previewEls.playBtn.addEventListener("click", togglePlay);
    if (previewEls.tlPlayBtn) previewEls.tlPlayBtn.addEventListener("click", togglePlay);

    previewEls.stage.addEventListener("click", stageClick);

    var dragging = false;
    function seekFromEvent(e) {
      var rect = previewEls.tlTrack.getBoundingClientRect();
      var x = (e.touches ? e.touches[0].clientX : e.clientX) - rect.left;
      var p = U.clamp(x / rect.width, 0, 1);
      player.seek(p * plan.duration);
    }
    previewEls.tlTrack.addEventListener("pointerdown", function (e) {
      if (!plan) return;
      dragging = true;
      seekFromEvent(e);
      try {
        previewEls.tlTrack.setPointerCapture(e.pointerId);
      } catch (err) {}
    });
    previewEls.tlTrack.addEventListener("pointermove", function (e) {
      if (dragging) seekFromEvent(e);
    });
    previewEls.tlTrack.addEventListener("pointerup", function () {
      dragging = false;
    });
    previewEls.tlTrack.addEventListener("pointercancel", function () {
      dragging = false;
    });

    $("fileInput").addEventListener("change", function (e) {
      var files = e.target.files;
      if (!files || !files.length) return;
      e.target.disabled = true;
      toast("正在读入 " + files.length + " 张照片…");
      store
        .addFiles(files)
        .then(function (added) {
          e.target.disabled = false;
          e.target.value = "";
          if (!added.length) {
            toast("没有可用的图片");
            return;
          }
          if (state.anchorMode === "random") randomizeEntry();
          var firstBatch = !hasUserPhotos;
          if (firstBatch) {
            hasUserPhotos = true;
            store.removeDemo();
          }
          return rebuild(true).then(function () {
            toast(firstBatch ? "已添加照片，示例已清空" : "已添加 " + added.length + " 张");
            if (!player.playing) player.play(Math.min(player.offset, plan.duration - 0.6));
          });
        })
        .catch(function (err) {
          e.target.disabled = false;
          toast(err.message || "添加失败");
        });
    });

    $("fileInputReplace").addEventListener("change", function (e) {
      var files = e.target.files;
      if (!files || !files.length || !pendingReplaceId) return;
      var file = files[0];
      var id = pendingReplaceId;
      pendingReplaceId = null;
      e.target.value = "";
      store
        .replace(id, file)
        .then(function () {
          return rebuild(true);
        })
        .then(function () {
          toast("已替换");
        })
        .catch(function (err) {
          toast(err.message || "替换失败");
        });
    });

    $("clearPhotos").onclick = function () { if (store.items.length) openSheet("clearSheet"); };
    $("confirmClear").onclick = function () {
      closeSheets();
      player.pause();
      player.offset = 0;
      player.setDuration(0);
      setPlayingUI(false);
      plan = lastResult = state.textPhotoId = pendingReplaceId = null;
      store.clear();
      hasUserPhotos = true;
      $("stage").classList.add("empty");
      $("shuffleBtn").disabled = $("clearPhotos").disabled = true;
      renderer.clearCaches();
      renderer.plan = renderer.photos = null;
      [previewEls.canvas, previewEls.bgCanvas].forEach(function (c) { c.width = c.width; });
      previewEls.tlFill.style.width = previewEls.tlKnob.style.left = "0%";
      previewEls.tlBeats.innerHTML = "";
      previewEls.timeText.textContent = "0.0s / 0.0s";
      previewEls.beatText.textContent = $("durationHint").textContent = "请添加照片";
      previewEls.photoHint.textContent = "0 张";
      $("repeatNote").textContent = "";
      renderStrip();
      syncTextPanel();
    };
    $("resetStyle").onclick = function () {
      ["style","grain","vig"].forEach(function (key) { state[key] = defaults[key]; });
      syncSliders();
      syncChips();
      rebuild(true);
    };
    $("resetCompose").onclick = function () {
      ["anchorMode","nest","shakeNest","rotDeg"].forEach(function (k) { state[k] = defaults[k]; });
      syncChips();
      syncSliders();
      replay();
    };
    $("resetMotion").onclick = function () {
      if (state.template === "zoom") {
        applyMotionPreset(state.intensity);
        state.tempo = defaults.tempo;
        state.ease = defaults.ease;
        state.shakeStrength = defaults.shakeStrength;
        state.intro = defaults.intro;
        state.outro = defaults.outro;
        syncChips();
        state.direction = defaults.direction;
        markOn("directionChips","direction",state.direction);
        syncSliders();
      } else {
        var keys = state.template === "bounce" ? ["flash","approach","toss","repeat"] : ["repeat"];
        keys.forEach(function (k) { state[k] = defaults[k]; markOn(k+"Chips",k,state[k]); });
        state.durationMode = defaults.durationMode;
        syncChips();
        var v = state.effects[state.template] = defaults.effects[state.template];
        $("effectRange").value = v;
        $("effectVal").textContent = v + "%";
      }
      replay();
    };
    $("shuffleBtn").addEventListener("click", function () {
      if (state.anchorMode === "random") randomizeEntry();
      var rnd = PLL.rng.create(Math.floor(Math.random() * 1e9));
      store.shuffle(rnd);
      rebuild(true).then(function () {
        toast("顺序已打乱");
      });
    });

    bindChips("anchorChips", "anchor", function (v) {
      state.anchorMode = v;
      if (v === "random") { randomizeEntry(); return replay(); }
      return rebuild(true);
    });
    bindChips("styleChips", "style", function (v) {
      state.style = v;
      return rebuild(true);
    });
    bindChips("ratioChips", "ratio", function (v) {
      state.ratio = v;
      return rebuild(true);
    });
    bindChips("durationChips", "duration", function (v) {
      var playing = player.playing;
      player.pause();
      state.durationMode = v;
      return rebuild(false).then(function () { if (playing) player.play(0); });
    });
    bindChips("resChips", "res", function (v) {
      state.res = v;
      updateExportInfo();
    });
    bindChips("introChips", "intro", function (v) {
      state.intro = v;
      return rebuild(true);
    });
    bindChips("outroChips", "outro", function (v) {
      state.outro = v;
      return rebuild(true);
    });
    var seg = $("intensitySeg");
    Array.prototype.forEach.call(seg.querySelectorAll(".seg-item"), function (btn) {
      btn.addEventListener("click", function () {
        player.pause();
        engine.resume();
        state.intensity = btn.getAttribute("data-intensity");
        applyMotionPreset(state.intensity);
        syncSeg();
        syncSliders();
        rebuild(false).then(function () {
          if (plan) player.play(0);
        });
      });
    });

    Object.keys(tracks).forEach(function (id) {
      $(tracks[id].button).addEventListener("click", function () { chooseMusic(id); });
      engine.preload(tracks[id].src);
    });
    $("musicInput").addEventListener("change", function (e) {
      var file = e.target.files && e.target.files[0];
      e.target.value = "";
      if (file) chooseMusic("file", file);
    });

    bindSlider("nestRange", "nestVal", function (v) {
      if (state.intensity === "shake") state.shakeNest = v;
      else state.nest = v;
      return v + "%";
    });
    bindSlider("rotRange", "rotVal", function (v) {
      state.rotDeg = v / 10;
      return (v / 10).toFixed(1) + "°";
    });
    bindSlider("grainRange", "grainVal", function (v) {
      state.grain = v;
      return v + "%";
    }, true);
    bindSlider("vigRange", "vigVal", function (v) {
      state.vig = v;
      return v + "%";
    }, true);

    bindSlider("easeRange", "easeVal", function (v) {
      state.ease = v;
      return v + "%";
    });
    bindSlider("shakeStrengthRange", "shakeStrengthVal", function (v) {
      state.shakeStrength = v;
      return v + "%";
    });
    bindSlider("mfpsRange", "mfpsVal", function (v) {
      var list = PLL.MOTION_FPS_CHOICES || [5, 6, 8, 10, 15, 20, 30];
      state.motionFps = list[PLL.util.clamp(v, 0, list.length - 1)];
      state.motionDirty = true;
      return state.motionFps + " FPS";
    });
    bindSlider("stacRange", "stacVal", function (v) {
      state.staccato = v;
      state.motionDirty = true;
      return v + "%";
    });
    bindSlider("holdRange", "holdVal", function (v) {
      state.holdFrames = v;
      state.motionDirty = true;
      return v + " 帧";
    });
    bindSlider("punchRange", "punchVal", function (v) {
      state.punch = v;
      state.motionDirty = true;
      return v + "%";
    });
    bindSlider("cutRange", "cutVal", function (v) {
      state.cutPct = v;
      state.motionDirty = true;
      return v + "%";
    });

    $("expCancelBtn").addEventListener("click", function () {
      if (exportCancelSignal) {
        exportCancelSignal.cancelled = true;
        if (exportCancelSignal.cancel) exportCancelSignal.cancel();
      }
      $("expCancelBtn").setAttribute("disabled", "disabled");
    });

    $("exportBtn").addEventListener("click", function () {
      if (!plan) return toast("请先添加照片");
      $("exportSheet").classList.remove("done");
      $("exportTitle").textContent = "导出视频";
      openSheet("exportSheet");
      updateExportInfo();
      $("expResult").setAttribute("hidden", "hidden");
      if (exporting) {
        $("expProgress").removeAttribute("hidden");
        $("expStartBtn").setAttribute("disabled", "disabled");
        $("expStartBtn").textContent = "导出中…";
        $("expCancelBtn").removeAttribute("disabled");
      } else {
        $("expProgress").setAttribute("hidden", "hidden");
        $("expStartBtn").removeAttribute("disabled");
        $("expStartBtn").textContent = "开始导出";
        $("expCancelBtn").setAttribute("disabled", "disabled");
        lastResult = null;
      }
    });

    $("expStartBtn").addEventListener("click", function () {
      startExport();
    });

    $("saveAlbumBtn").addEventListener("click", function () {
      saveVideo();
    });

    $("shareNoteBtn").addEventListener("click", function () {
      shareVideo();
    });

    syncChips();
    syncSeg();
    syncMusicButtons();
    syncSliders();
    bindTextPanel();

    bindTabs();
    syncPanel();
  }

  function bindChips(hostId, key, cb) {
    var host = $(hostId);
    Array.prototype.forEach.call(host.querySelectorAll(".chip"), function (chip) {
      chip.addEventListener("click", function () {
        var v = chip.getAttribute("data-" + key);
        Array.prototype.forEach.call(host.querySelectorAll(".chip"), function (c) {
          c.className = "chip";
        });
        chip.className = "chip is-on";
        var r = cb(v);
        if (r && r.then) r.then(function () {});
      });
    });
  }

  function syncChips() {
    markOn("tempoChips", "tempo", state.tempo);
    markOn("anchorChips", "anchor", state.anchorMode);
    markOn("styleChips", "style", state.style);
    markOn("ratioChips", "ratio", state.ratio);
    markOn("durationChips", "duration", state.durationMode);
    markOn("resChips", "res", state.res);
    markOn("introChips", "intro", state.intro);
    markOn("outroChips", "outro", state.outro);
  }

  function markOn(hostId, key, val) {
    var host = $(hostId);
    Array.prototype.forEach.call(host.querySelectorAll(".chip"), function (c) {
      c.className = c.getAttribute("data-" + key) === String(val) ? "chip is-on" : "chip";
    });
  }

  function syncSeg() {
    var seg = $("intensitySeg");
    var smooth = state.intensity === "smooth";
    $("easeRange").parentNode.hidden = !smooth;
    ["mfpsRange", "stacRange", "punchRange"].forEach(function (id) {
      $(id).parentNode.hidden = smooth;
    });
    $("rotRange").parentNode.hidden = smooth;
    $("cutRange").parentNode.hidden = state.intensity !== "wild";
    $("shakeStrengthRow").hidden = state.intensity !== "shake";
    Array.prototype.forEach.call(seg.querySelectorAll(".seg-item"), function (b) {
      b.className = b.getAttribute("data-intensity") === state.intensity ? "seg-item is-on" : "seg-item";
    });
  }

  var tracks = {
    "01": {button:"bgmBtn", src:"./assets/bgm.mp3"},
    "02": {button:"bgmBtn2", src:"./assets/bgm-1.mp3"},
    carousel: {button:"carouselBtn", src:"./assets/carousel.mp3", bpm:128, phase:0.21},
    black: {button:"blackBtn", src:"./assets/black.mp3", bpm:125, phase:0.38}
  };
  var preferred = {zoom:"01", carousel:"carousel", bounce:"black"};
  var musicKey = "zoop.music.v1";

  async function restoreTrack() {
    var mt = window.xhs && window.xhs.miniTool;
    var id = "01";
    if (mt && typeof mt.getStorage === "function") {
      try {
        var saved = await mt.getStorage({ key: musicKey });
        var choice = saved.data && JSON.parse(saved.data);
        if (typeof choice === "string") choice = {zoom:choice};
        Object.keys(preferred).forEach(function (mode) {
          if (choice && Object.prototype.hasOwnProperty.call(tracks, choice[mode])) preferred[mode] = choice[mode];
        });
        id = preferred.zoom;
      } catch (err) { /* 首次启动或当前容器不提供缓存。 */ }
    }
    if (engine.loadId) return;
    if (await loadTrack(id)) {
      state.music = id;
      syncMusicButtons();
    }
  }

  function loadTrack(id, file) {
    if (file) return engine.load(file, file.name);
    var song = tracks[id], preset = id === "01" ? PLL.PRESET_BEATS : null;
    if (song.bpm) {
      preset = {bpm:song.bpm, ioi:60 / song.bpm, phase:song.phase, beats:[]};
      for (var t = song.phase; t < 22; t += preset.ioi) preset.beats.push({t:t, s:1});
    }
    return engine.load(song.src, $(song.button).textContent, preset);
  }

  function chooseMusic(id, file) {
    player.pause();
    engine.resume();
    previewEls.musicNote.textContent = "正在读取音乐…";
    var mode = state.template;
    return loadTrack(id, file).then(function (loaded) {
      if (!loaded) return;
      player.pause();
      state.music = id;
      syncMusicButtons();
      var mt = window.xhs && window.xhs.miniTool;
      if (!file) preferred[mode] = id;
      if (!file && mt && typeof mt.setStorage === "function") {
        try {
          Promise.resolve(mt.setStorage({ key: musicKey, data: JSON.stringify(preferred) })).catch(function () {});
        } catch (err) { /* 缓存不可用时仍可播放。 */ }
      }
      return rebuild(false).then(function () { if (plan) player.play(0); });
    }, function () {
      toast("音乐载入失败，保留原配乐");
      return rebuild(false);
    });
  }

  function syncMusicButtons() {
    Object.keys(tracks).forEach(function (key) {
      var id = tracks[key].button;
      var active = state.music === key;
      $(id).classList.toggle("is-on", active);
      $(id).setAttribute("aria-pressed", String(active));
    });
    document.querySelector('label[for="musicInput"]').classList.toggle("is-on", state.music === "file");
  }

  function bindSlider(rangeId, valId, apply, light) {
    var el = $(rangeId);
    var out = $(valId);
    var timer = 0;
    el.addEventListener("input", function () {
      var v = Number(el.value);
      out.textContent = apply(v);
      if (light) {
        clearTimeout(timer);
        timer = setTimeout(function () {
          if (plan) {
            renderer.setContent(plan, store.items, PLL.STYLES[state.style], {
              grain: state.grain / 100,
              vignette: state.vig / 100
            });
            renderer.renderAtTime(player.time());
          }
        }, 120);
      }
    });
    el.addEventListener("change", function () {
      rebuild(true).then(function () {
        updateHints();
      });
    });
  }

  function applyMotionPreset(name) {
    var d = MOTION_DEFAULTS[name] || MOTION_DEFAULTS.flow;
    state.motionFps = d.motionFps;
    state.staccato = d.staccato;
    state.holdFrames = d.holdFrames;
    state.punch = d.punch;
    state.cutPct = d.cutPct;
    state.motionDirty = false;
  }

  function syncMotionSliders() {
    var list = PLL.MOTION_FPS_CHOICES || [5, 6, 8, 10, 15, 20, 30];
    var idx = 0;
    for (var i = 0; i < list.length; i++) {
      if (list[i] <= state.motionFps) idx = i;
    }
    $("mfpsRange").value = idx;
    $("mfpsVal").textContent = state.motionFps + " FPS";
    $("stacRange").value = state.staccato;
    $("stacVal").textContent = state.staccato + "%";
    $("holdRange").value = state.holdFrames;
    $("holdVal").textContent = state.holdFrames + " 帧";
    $("punchRange").value = state.punch;
    $("punchVal").textContent = state.punch + "%";
    $("cutRange").value = state.cutPct;
    $("cutVal").textContent = state.cutPct + "%";
  }

  function syncSliders() {
    syncMotionSliders();
    $("easeRange").value = state.ease;
    $("easeVal").textContent = state.ease + "%";
    $("shakeStrengthRange").value = state.shakeStrength;
    $("shakeStrengthVal").textContent = state.shakeStrength + "%";
    var nest = state.intensity === "shake" ? state.shakeNest : state.nest;
    $("nestRange").value = nest;
    $("nestVal").textContent = nest + "%";
    $("rotRange").value = Math.round(state.rotDeg * 10);
    $("rotVal").textContent = state.rotDeg.toFixed(1) + "°";
    $("grainRange").value = state.grain;
    $("grainVal").textContent = state.grain + "%";
    $("vigRange").value = state.vig;
    $("vigVal").textContent = state.vig + "%";
  }

  /* ---------------- 照片条 ---------------- */
  function renderStrip() {
    var strip = previewEls.strip;
    if (dragState) finishDrag(false);
    var left = strip.scrollLeft;
    strip.innerHTML = "";
    var frag = document.createDocumentFragment();

    store.items.forEach(function (item, idx) {
      var wrap = document.createElement("div");
      wrap.className = "pc" + (item.locked ? " is-locked" : "");
      wrap.setAttribute("data-id", item.id);
      wrap.setAttribute("data-index", idx);

      var card = document.createElement("div");
      card.className = "pc-card";
      if (item.thumb) card.appendChild(item.thumb);

      var num = document.createElement("span");
      num.className = "pc-num";
      num.textContent = idx + 1;
      card.appendChild(num);

      var lock = document.createElement("span");
      lock.className = "pc-lock";
      lock.textContent = "🔒";
      card.appendChild(lock);

      wrap.appendChild(card);
      frag.appendChild(wrap);
      bindPhotoCard(wrap);
    });

    var add = document.createElement("label");
    add.className = "pc-add";
    add.setAttribute("for", "fileInput");
    add.textContent = "＋";
    frag.appendChild(add);

    strip.appendChild(frag);
    strip.scrollLeft = left;
  }

  var dragState = null;

  // 普通滑动交给系统，仅在静止长按后拦截触摸滚动。
  function bindPhotoCard(wrap) {
    var card = wrap.querySelector(".pc-card");
    var blocked = false;
    function press(e) {
      if (dragState || e.button > 0 || (e.touches && e.touches.length !== 1)) return;
      var point = e.touches ? e.touches[0] : e;
      blocked = false;
      var strip = previewEls.strip;
      var d = dragState = { wrap:wrap, touch:!!e.touches, x:point.clientX, y:point.clientY,
        start:point.clientX, left:strip.scrollLeft, index:Number(wrap.dataset.index),
        block:function () { blocked = true; } };
      d.timer = setTimeout(function () {
        if (d !== dragState || strip.scrollLeft !== d.left || store.items.length < 2) return;
        blocked = d.active = true;
        d.cards = strip.querySelectorAll(".pc");
        d.step = d.cards[1].offsetLeft - d.cards[0].offsetLeft;
        d.target = d.index;
        wrap.classList.add("is-dragging");
        vibrate();
        d.frame = requestAnimationFrame(dragFrame);
      }, 340);
    }
    card.addEventListener("touchstart", press, {passive:true});
    card.addEventListener("pointerdown", function (e) { if (e.pointerType !== "touch") press(e); });
    card.oncontextmenu = function () { return false; };
    card.onclick = function (e) {
      if (blocked && e.detail) return;
      openPhotoSheet(wrap.dataset.id);
    };
  }

  function dragFrame(now) {
    var d = dragState;
    if (!d || !d.active) return;
    var strip = previewEls.strip, r = strip.getBoundingClientRect();
    var dt = d.last ? Math.min(40, now - d.last) : 16;
    d.last = now;
    var edge = Math.max(0, d.x - r.right + 44) - Math.max(0, r.left + 44 - d.x);
    if (d.moved && edge) strip.scrollLeft += Math.sign(edge) * Math.ceil(Math.min(1, Math.abs(edge)/44) * dt * 0.55);
    var dx = d.x - d.start + strip.scrollLeft - d.left;
    dx = U.clamp(dx, -d.index*d.step, (d.cards.length-1-d.index)*d.step);
    d.wrap.style.transform = "translateX(" + dx + "px)";
    var target = d.index + Math.round(dx / d.step);
    if (target !== d.target) {
      d.target = target;
      d.cards.forEach(function (el,i) {
        if (el === d.wrap) return;
        var shift = i > d.index && i <= target ? -1 : i < d.index && i >= target ? 1 : 0;
        el.style.transform = "translateX(" + shift*d.step + "px)";
      });
    }
    d.frame = requestAnimationFrame(dragFrame);
  }

  function movePhoto(e) {
    var d = dragState;
    if (!d || !!e.touches !== d.touch) return;
    var p = d.touch ? e.touches[0] : e;
    if (!d.active) {
      if (Math.hypot(p.clientX-d.start,p.clientY-d.y) > 7) finishDrag(false);
      return;
    }
    if (e.cancelable) e.preventDefault();
    d.x = p.clientX;
    if (Math.abs(d.x-d.start) > 5) d.moved = true;
  }
  function finishDrag(commit) {
    var d = dragState;
    if (!d) return;
    dragState = null;
    clearTimeout(d.timer);
    cancelAnimationFrame(d.frame);
    if (!commit || previewEls.strip.scrollLeft !== d.left) d.block();
    if (!d.active) return;
    d.wrap.classList.remove("is-dragging");
    d.cards.forEach(function (card) { card.style.transform = ""; });
    if (commit && store.moveTo(d.index,d.target)) rebuild(true);
  }
  document.addEventListener("touchstart", function (e) { if (e.touches.length > 1) finishDrag(false); }, {passive:true});
  document.addEventListener("touchmove", movePhoto, {passive:false});
  document.addEventListener("pointermove", movePhoto);
  ["touchend","touchcancel","pointerup","pointercancel"].forEach(function (name) {
    document.addEventListener(name, function (e) {
      if (dragState && dragState.touch === !!e.touches) finishDrag(name === "touchend" || name === "pointerup");
    });
  });
  window.addEventListener("blur", function () { finishDrag(false); });

  /* ---------------- 布局与面板 ---------------- */
  function bindTabs() {
    var tabs = Array.prototype.slice.call($("tabbar").querySelectorAll(".tab-item"));
    tabs.forEach(function (btn) {
      btn.addEventListener("click", function () {
        var tab = btn.getAttribute("data-tab");
        if (state.activeTab === tab && state.panelOpen) {
          state.panelOpen = false;
        } else {
          state.panelOpen = true;
          state.activeTab = tab;
        }
        syncPanel();
        vibrate();
      });
    });
  }

  function syncPanel() {
    var app = $("app");
    app.classList.toggle("is-collapsed", !state.panelOpen);
    Array.prototype.forEach.call($("tabbar").querySelectorAll(".tab-item"), function (b) {
      b.classList.toggle("is-on", state.panelOpen && b.getAttribute("data-tab") === state.activeTab);
    });
    Array.prototype.forEach.call($("panel").querySelectorAll(".panel-page"), function (p) {
      p.classList.toggle("is-on", state.panelOpen && p.getAttribute("data-panel") === state.activeTab);
    });
    if (state.panelOpen && state.activeTab === "text") {
      syncTextPanel();
      enterTextTab();
    }
    requestAnimationFrame(layoutPreview);
  }

  function applyWindowInfo() {
    var root = document.documentElement;
    var xhs = window.xhs;
    var mt = xhs && xhs.miniTool;

    function setVars(info) {
      if (!info) return;
      var sa = info.safeArea || {};
      var winW = info.windowWidth || window.innerWidth;
      var winH = info.windowHeight || window.innerHeight;
      var contentTop = sa.top || info.statusBarHeight || 0;
      var bottomInset = 0;
      if (typeof sa.bottom === "number" && sa.bottom > 0) {
        bottomInset = Math.max(0, winH - sa.bottom);
      }
      root.style.setProperty("--safe-top", Math.ceil(contentTop) + "px");
      root.style.setProperty("--safe-bottom", Math.ceil(bottomInset) + "px");
      root.style.setProperty("--safe-left", Math.ceil(sa.left || 0) + "px");
      root.style.setProperty("--safe-right", Math.ceil(winW - (sa.right || winW)) + "px");
      root.style.setProperty("--win-height", Math.ceil(winH) + "px");

      /* 右上角胶囊（更多/关闭）：顶栏右侧让出它的宽度，避免盖住「导出」 */
      var mb = info.menuButtons || {};
      var cap = mb.capsule || (typeof mb.left === "number" ? mb : null);
      if (cap && typeof cap.left === "number" && cap.left < winW) {
        var reserve = Math.ceil(winW - cap.left) + 6;
        root.style.setProperty("--capsule-w", reserve + "px");
        if (typeof cap.height === "number" && cap.height > 0) {
          root.style.setProperty("--capsule-h", Math.ceil(cap.height) + "px");
        }
      }
      requestAnimationFrame(layoutPreview);
    }

    var lo = xhs && xhs.launchOptions;
    var snapshot = lo && lo.miniToolEnv && lo.miniToolEnv.windowInfo;
    if (snapshot) setVars(snapshot);

    if (mt && typeof mt.getWindowInfo === "function") {
      try {
        var r = mt.getWindowInfo();
        if (r && typeof r.then === "function") {
          r.then(setVars, function () {});
        }
      } catch (e) {}
    }
  }

  /* ---------------- 底部弹层 ---------------- */
  function openSheet(id) {
    $("sheetMask").removeAttribute("hidden");
    $(id).removeAttribute("hidden");
  }

  function closeSheets() {
    if (exporting || writingVideo) return toast("请等待处理完成或先取消导出");
    $("sheetMask").setAttribute("hidden", "hidden");
    $("clearSheet").hidden = true;
    $("photoSheet").setAttribute("hidden", "hidden");
    $("exportSheet").setAttribute("hidden", "hidden");
  }

  function bindSheets() {
    $("sheetMask").addEventListener("click", closeSheets);
    Array.prototype.forEach.call(document.querySelectorAll("[data-close]"), function (b) {
      b.addEventListener("click", closeSheets);
    });

    $("photoSheet").addEventListener("click", function (e) {
      var btn = e.target;
      while (btn && btn !== this && !btn.getAttribute("data-act")) btn = btn.parentNode;
      if (!btn || btn === this) return;
      var act = btn.getAttribute("data-act");
      var id = $("photoSheet").getAttribute("data-photo-id");
      if (!id) return;
      var item = store.get(id);
      if (!item) return;

      if (act === "lock") {
        store.setLock(id, !item.locked);
        closeSheets();
        renderStrip();
        toast(item.locked ? "已锁定这张" : "已解锁");
      } else if (act === "forward") {
        if (store.moveBy(id, 1)) {
          closeSheets();
          rebuild(true);
        } else {
          toast("已经在最后了");
        }
      } else if (act === "replace") {
        closeSheets();
        pendingReplaceId = id;
        $("fileInputReplace").click();
      } else if (act === "remove") {
        if (store.items.length <= 1) {
          toast("至少留一张照片");
          return;
        }
        store.remove(id);
        closeSheets();
        rebuild(true).then(function () {
          toast("已删除");
        });
      }
    });
  }

  function openPhotoSheet(id) {
    var item = store.get(id);
    if (!item) return;
    var idx = store.items.indexOf(item) + 1;
    $("sheetTitle").textContent = "第 " + idx + " 张 · " + (item.name || "照片").slice(0, 14);
    $("photoSheet").setAttribute("data-photo-id", id);
    var lockBtn = $("photoSheet").querySelector('[data-act="lock"]');
    lockBtn.textContent = item.locked ? "🔓 解锁位置" : "🔒 锁定位置";
    openSheet("photoSheet");
  }

  /* ---------------- 导出 ---------------- */
  function exportBitrate() {
    var fastCuts = state.template === "carousel" || state.template === "bounce";
    return state.res === "1080" ? (fastCuts ? 12000000 : 7000000) : (fastCuts ? 6000000 : 4000000);
  }

  function updateExportInfo() {
    if (!plan) return;
    var dim = RES[state.ratio][state.res];
    var mime = PLL.Exporter.supportedMime();
    var fmt = PLL.canEncodeOffline() ? "MP4" : mime.indexOf("mp4") >= 0 ? "MP4" : mime ? "WebM" : "";
    var mb = (exportBitrate() + 128000) * plan.duration / 8000000;
    $("expInfo").innerHTML =
      "分辨率 " + dim[0] + "×" + dim[1] +
      " · " + plan.fps + " FPS · " + plan.duration.toFixed(1) + "s<br/>" + fmt +
      " · 约 " + mb.toFixed(1) + " MB · 共 " + plan.scenes.length + " 幕";
    if (!PLL.Exporter.canRecord()) {
      $("expInfo").innerHTML += "<br/><span style='color:#C0392B'>请换用支持视频导出的浏览器</span>";
    }
  }

  function startExport() {
    if (exporting || writingVideo) return;
    if (!plan || !store.items.length) return;
    if (engine.loading) return toast("音乐正在加载，请稍后再导出");
    if (!engine.buffer || !engine.buffer.length) {
      closeSheets();
      state.activeTab = "music";
      state.panelOpen = true;
      syncPanel();
      return toast("配乐未加载，请重新选择音乐后导出");
    }
    if (!PLL.Exporter.canRecord()) {
      toast("当前设备不支持导出视频");
      return;
    }
    engine.resume();
    if (player.playing) player.pause();

    var dim = RES[state.ratio][state.res];
    var c = document.createElement("canvas");
    var expRenderer = new PLL.Renderer();
    expRenderer.bind(c, dim[0], dim[1]);
    expRenderer.setContent(plan, store.items, PLL.STYLES[state.style], {
      grain: state.grain / 100,
      vignette: state.vig / 100
    });
    lastResult = null;
    exporting = true;
    $("expStartBtn").setAttribute("disabled", "disabled");
    $("expStartBtn").textContent = "导出中…";
    $("expProgress").removeAttribute("hidden");
    $("expResult").setAttribute("hidden", "hidden");
    $("expCancelBtn").removeAttribute("disabled");
    $("expFill").style.width = "0%";
    $("expStatus").textContent = "正在导出 0%";

    var bitrate = exportBitrate();
    exportCancelSignal = { cancelled: false };
    PLL.Exporter.keepAwake(true);

    var lastPercent = -1;
    PLL.Exporter.record({
      canvas: c,
      renderer: expRenderer,
      audio: engine,
      plan: plan,
      bitrate: bitrate,
      signal: exportCancelSignal,
      onProgress: function (p) {
        if (exportCancelSignal.cancelled) return;
        if (lastPercent === Math.round(p*100)) return;
        lastPercent = Math.round(p*100);
        $("expFill").style.width = lastPercent + "%";
        $("expStatus").textContent = "正在导出 " + Math.round(p * 100) + "%";
      }
    })
      .then(function (res) {
        PLL.Exporter.keepAwake(false);
        exporting = false;
        exportCancelSignal = null;
        engine.resume();
        if (res && res.cancelled) {
          expRenderer.dispose();
          $("expProgress").hidden = true;
          $("expFill").style.width = "0%";
          $("expStatus").textContent = "";
          toast("已取消导出");
          $("expStartBtn").removeAttribute("disabled");
          $("expStartBtn").textContent = "重新导出";
          $("expCancelBtn").setAttribute("disabled", "disabled");
          return;
        }
        lastResult = res;
        $("exportTitle").textContent = "视频已生成";
        $("exportSheet").classList.add("done");
        $("exportSheet").scrollTop = 0;
        $("expMeta").innerHTML =
          "已生成 " + (res.mime.indexOf("mp4") >= 0 ? "MP4" : "WebM") + " · " +
          (res.size / 1024 / 1024).toFixed(1) + " MB · " + plan.duration.toFixed(1) + "s";
        $("expResult").removeAttribute("hidden");
        $("expProgress").setAttribute("hidden", "hidden");
        $("expStartBtn").removeAttribute("disabled");
        $("expStartBtn").textContent = "再次导出";
        $("expCancelBtn").setAttribute("disabled", "disabled");
        expRenderer.dispose();
      })
      .catch(function (err) {
        PLL.Exporter.keepAwake(false);
        exporting = false;
        exportCancelSignal = null;
        engine.resume();
        expRenderer.dispose();
        $("expStatus").textContent = "导出失败：" + (err.message || "请重试或降低清晰度");
        $("expStartBtn").removeAttribute("disabled");
        $("expStartBtn").textContent = "重试";
        $("expCancelBtn").setAttribute("disabled", "disabled");
      });
  }


  var writingVideo = false;
  async function deliverVideo(share) {
    var result = lastResult;
    if (writingVideo || !result) return;
    writingVideo = true;
    $("saveAlbumBtn").disabled = $("shareNoteBtn").disabled = true;
    var action = "视频写入";
    try {
      if (!result.path) {
        toast("正在写入视频…");
        result.path = await PLL.Exporter.writeVideoFile(result.blob);
      }
      action = share ? "打开发布页" : "保存到相册";
      if (share) await PLL.Exporter.postNote(result.path, null, "用 ZOOP 做的照片转场");
      else await PLL.Exporter.saveToAlbum(result.path);
      toast(share ? "已打开发布页" : "已保存到相册");
    } catch (err) {
      var detail = err && (err.errMsg || err.message || err.errCode) || String(err);
      toast(action + "失败：" + String(detail).slice(0,90));
    } finally {
      writingVideo = false;
      $("saveAlbumBtn").disabled = $("shareNoteBtn").disabled = false;
    }
  }

  function saveVideo() { return deliverVideo(false); }
  function shareVideo() { return deliverVideo(true); }

  /* ---------------- 照片文字（每张照片一条，跟随照片缩放） ---------------- */
  var textInputTimer = 0;
  var textDrag = null;

  function textOf(item, create) {
    if (!item) return null;
    if (!item.text && create) {
      item.text = { content: "", font: "sans", color: "white", size: 9, x: 0.5, y: 0.5 };
    }
    return item.text || null;
  }

  function currentTextItem() {
    if (!store.items.length) return null;
    var it = state.textPhotoId ? store.get(state.textPhotoId) : null;
    if (!it) {
      it = store.items[0];
      state.textPhotoId = it.id;
    }
    return it;
  }

  function photoIndexOf(id) {
    for (var i = 0; i < store.items.length; i++) {
      if (store.items[i].id === id) return i;
    }
    return -1;
  }

  function renderTextPick() {
    var host = $("textPhotoPick");
    if (!host) return;
    host.innerHTML = "";
    if (!store.items.length) return;
    var cur = currentTextItem();
    var frag = document.createDocumentFragment();
    store.items.forEach(function (item) {
      var t = item.text;
      var b = document.createElement("button");
      b.type = "button";
      b.className = "tp" + (cur && cur.id === item.id ? " is-on" : "") +
        (t && t.content ? " has-text" : "");
      b.setAttribute("data-id", item.id);
      var c = document.createElement("canvas");
      c.width = 42;
      c.height = 52;
      var cx = c.getContext("2d");
      cx.fillStyle = "#dddddd";
      cx.fillRect(0, 0, 42, 52);
      if (item.thumb) {
        try {
          cx.drawImage(item.thumb, 0, 0, 42, 52);
        } catch (e) {}
      }
      b.appendChild(c);
      b.addEventListener("click", function () {
        selectTextPhoto(item.id);
      });
      frag.appendChild(b);
    });
    host.appendChild(frag);
  }

  function syncTextPanel() {
    if (!$("textInput")) return;
    var item = currentTextItem();
    var t = textOf(item, true);
    var idx = item ? photoIndexOf(item.id) + 1 : 0;
    $("textNote").textContent = item ? "第 " + idx + " / " + store.items.length + " 张" : "暂无照片";
    $("textInput").value = t ? t.content || "" : "";
    $("textSizeRange").value = t ? t.size : 9;
    $("textSizeVal").textContent = (t ? t.size : 9) + "%";
    markOn("textFontChips", "font", t ? t.font : "sans");
    markOn("textColorChips", "color", t ? t.color : "white");
    renderTextPick();
  }

  /* 跳到这张照片所在的幕的「稳定帧」：本张铺满 + 上一张缩成角落小卡。
     转场进行中镜头是强放大的，文字会被放大出画，所以必须停在转场结束后的画面。 */
  function seekToPhoto(id) {
    if (!plan || !plan.scenes) return;
    var idx = photoIndexOf(id);
    if (idx < 0) return;
    var sceneIdx = -1;
    for (var i = 0; i < plan.scenes.length; i++) {
      if (plan.scenes[i].photoIndex === idx) { sceneIdx = i; break; }
    }
    if (sceneIdx < 0) return;
    var start = sceneIdx === 0 ? 0 : plan.trans[sceneIdx - 1];
    var end = sceneIdx < plan.trans.length ? plan.trans[sceneIdx] : plan.duration;
    /* 下一幕刚开始时，这张照片还是原尺寸铺满、尚未缩小 —— 文字按真实大小可见。
       最后一张没有下一幕，就取自己这一幕的最后一帧。 */
    var at;
    if (plan.template !== "zoom") at = (start + end) / 2;
    else if (sceneIdx < plan.trans.length) {
      at = plan.trans[sceneIdx] + 0.02;
    } else {
      at = Math.min(end - 0.02, plan.duration - 0.05);
    }
    if (plan.intro && plan.intro !== "none") at = Math.max(at, 0.42);
    at = Math.max(0, Math.min(at, plan.duration - 0.05));

    if (player.playing) {
      player.pause();
      setPlayingUI(false);
    }
    player.seek(at);
    onTick(at, false);
  }

  /* 进入文字面板：停在该照片的稳定帧，保证输入时能实时看到 */
  function enterTextTab() {
    var item = currentTextItem();
    if (item) seekToPhoto(item.id);
  }

  function selectTextPhoto(id) {
    state.textPhotoId = id;
    syncTextPanel();
    seekToPhoto(id);
  }

  /* 文案改动后重建画面缓存（文字是烘进照片画布的） */
  function refreshText(light) {
    if (!plan) return;
    if (renderer.invalidatePhotos) renderer.invalidatePhotos();
    renderer.renderAtTime(player.offset);
    if (!light) renderTextPick();
  }

  function bindTextPanel() {
    var input = $("textInput");
    input.addEventListener("input", function () {
      var t = textOf(currentTextItem(), true);
      if (!t) return;
      t.content = input.value.slice(0, 40);
      clearTimeout(textInputTimer);
      textInputTimer = setTimeout(function () {
        refreshText();
      }, 90);
    });
    input.addEventListener("blur", function () {
      clearTimeout(textInputTimer);
      refreshText();
    });

    bindChips("textFontChips", "font", function (v) {
      var t = textOf(currentTextItem(), true);
      if (t) t.font = v;
      refreshText();
    });
    bindChips("textColorChips", "color", function (v) {
      var t = textOf(currentTextItem(), true);
      if (t) t.color = v;
      refreshText();
    });

    var sizeRange = $("textSizeRange");
    sizeRange.addEventListener("input", function () {
      var t = textOf(currentTextItem(), true);
      if (!t) return;
      t.size = Number(sizeRange.value);
      $("textSizeVal").textContent = t.size + "%";
      clearTimeout(textInputTimer);
      textInputTimer = setTimeout(function () {
        refreshText(true);
      }, 70);
    });

    $("textClearBtn").addEventListener("click", function () {
      var t = textOf(currentTextItem(), true);
      if (!t) return;
      t.content = "";
      $("textInput").value = "";
      refreshText();
      toast("已清除这张的文字");
    });

    bindStageText();
  }

  var suppressPlayOnce = false;

  function bindStageText() {
    var stage = previewEls.stage;
    stage.addEventListener("pointerdown", function (e) {
      if (state.activeTab !== "text" || !state.panelOpen) return;
      var item = currentTextItem();
      var t = textOf(item, true);
      if (!t || !t.content) return;
      var r = stage.getBoundingClientRect();
      if (!r.width || !r.height) return;
      textDrag = {
        id: item.id,
        moved: false,
        startX: e.clientX,
        startY: e.clientY,
        w: r.width,
        h: r.height,
        origX: t.x,
        origY: t.y,
        raf: 0
      };
      try {
        e.preventDefault();
      } catch (err) {}
    });

    document.addEventListener("pointermove", onTextDragMove);
    document.addEventListener("pointerup", onTextDragUp);
    document.addEventListener("pointercancel", onTextDragUp);
  }

  function onTextDragMove(e) {
    if (!textDrag) return;
    var dx = (e.clientX - textDrag.startX) / textDrag.w;
    var dy = (e.clientY - textDrag.startY) / textDrag.h;
    if (!textDrag.moved && Math.abs(dx) < 0.012 && Math.abs(dy) < 0.012) return;
    textDrag.moved = true;
    var t = textOf(store.get(textDrag.id), true);
    if (!t) return;
    var nx = textDrag.origX + dx;
    var ny = textDrag.origY + dy;
    if (Math.abs(nx - 0.5) < 0.03) nx = 0.5;
    if (Math.abs(ny - 0.5) < 0.03) ny = 0.5;
    t.x = Math.max(0.06, Math.min(0.94, nx));
    t.y = Math.max(0.08, Math.min(0.92, ny));
    if (!textDrag.raf) {
      textDrag.raf = requestAnimationFrame(function () {
        if (!textDrag) return;
        textDrag.raf = 0;
        refreshText(true);
      });
    }
  }

  function onTextDragUp() {
    if (!textDrag) return;
    var moved = textDrag.moved;
    if (textDrag.raf) cancelAnimationFrame(textDrag.raf);
    textDrag = null;
    if (moved) {
      suppressPlayOnce = true;
      vibrate();
      refreshText();
    }
  }

  function stageClick(e) {
    if (e.target === previewEls.playBtn || previewEls.playBtn.contains(e.target)) return;
    if (suppressPlayOnce) {
      suppressPlayOnce = false;
      return;
    }
    if (state.activeTab === "text" && state.panelOpen) return;
    togglePlay();
  }

  /* ---------------- 杂项 ---------------- */
  function toast(msg) {
    var el = $("toast");
    el.textContent = msg;
    el.removeAttribute("hidden");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      el.setAttribute("hidden", "hidden");
    }, 2200);
  }

  function vibrate() {
    var mt = window.xhs && window.xhs.miniTool;
    if (mt && typeof mt.vibrateShort === "function") {
      try {
        mt.vibrateShort({ type: "light" });
      } catch (e) {}
    }
  }

  window.PLL_APP = {
    state: state,
    store: store,
    engine: engine,
    renderer: renderer,
    player: player,
    rebuild: rebuild,
    startExport: startExport,
    saveVideo: saveVideo,
    shareVideo: shareVideo,
    getPlan: function () {
      return plan;
    }
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
