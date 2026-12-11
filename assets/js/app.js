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

  /* 运镜三档的默认参数：模式名 → 采样率 + 顿挫脚本 */
  var MOTION_DEFAULTS = {
    smooth: { motionFps: 30, staccato: 0, holdFrames: 1, punch: 16, cutPct: 0 },
    flow: { motionFps: 5, staccato: 72, holdFrames: 1, punch: 60, cutPct: 0 },
    wild: { motionFps: 6, staccato: 86, holdFrames: 3, punch: 82, cutPct: 0 }
  };

  var state = {
    anchorMode: "random",
    intensity: "flow",
    motionFps: 5,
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
    seed: 20261209,
    music: "01",
    res: "1080"
  };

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


    Promise.all([loadDemo(), loadTrack("01").catch(function () {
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
        setTimeout(function () {
          if (plan && !player.playing && engine.ctx && engine.ctx.state === "running") player.play(0);
        }, 320);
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
    var t = keepTime ? player.time() : 0;
    var beat = beatData();
    var style = PLL.STYLES[state.style];

    layoutPreview();

    plan = PLL.buildPlan({
      photos: store.items,
      beat: beat,
      seed: state.seed,
      intensity: state.intensity,
      anchorMode: state.anchorMode,
      nestPct: state.nest,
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
    return { beats: engine.beats, ioi: engine.ioi || 0.42, bpm: engine.bpm || 143,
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
    previewEls.photoHint.textContent = n + " 张 · 建议 5–20 张";
    previewEls.musicNote.textContent = engine.name ? engine.name + " · " + U.formatTime(engine.duration) : "选择音乐";
    var hint;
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
    previewEls.intensityNote.textContent =
      state.intensity === "smooth"
        ? "连续运镜 · 平滑拉远"
        : state.intensity === "wild"
        ? "分步缩小 · 落位定格"
        : "逐格拉远 · 手动卡点";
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

  function togglePlay() {
    if (!plan) return;
    engine.resume();
    if (player.playing) {
      player.pause();
      setPlayingUI(false);
    } else {
      player.play(player.offset);
      setPlayingUI(true);
    }
  }

  /* ---------------- UI 绑定 ---------------- */
  function bindUI() {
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
      toast("正在读入 " + files.length + " 张照片…");
      store
        .addFiles(files)
        .then(function (added) {
          e.target.value = "";
          if (!added.length) {
            toast("没有可用的图片");
            return;
          }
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

    $("shuffleBtn").addEventListener("click", function () {
      var rnd = PLL.rng.create(Math.floor(Math.random() * 1e9));
      store.shuffle(rnd);
      rebuild(true).then(function () {
        toast("顺序已打乱");
      });
    });

    bindChips("anchorChips", "anchor", function (v) {
      state.anchorMode = v;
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
        state.intensity = btn.getAttribute("data-intensity");
        applyMotionPreset(state.intensity);
        syncSeg();
        syncMotionSliders();
        rebuild(true).then(function () {
          updateHints();
        });
      });
    });

    $("bgmBtn").addEventListener("click", function () { chooseMusic("01"); });
    $("bgmBtn2").addEventListener("click", function () { chooseMusic("02"); });
    $("musicInput").addEventListener("change", function (e) {
      var file = e.target.files && e.target.files[0];
      e.target.value = "";
      if (file) chooseMusic("file", file);
    });

    bindSlider("nestRange", "nestVal", function (v) {
      state.nest = v;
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
    Array.prototype.forEach.call(seg.querySelectorAll(".seg-item"), function (b) {
      b.className = b.getAttribute("data-intensity") === state.intensity ? "seg-item is-on" : "seg-item";
    });
  }

  function loadTrack(id, file) {
    if (file) return engine.load(file, file.name);
    return engine.load(id === "01" ? "./assets/bgm.mp3" : "./assets/bgm-1.mp3",
      "Track " + id, id === "01" ? PLL.PRESET_BEATS : null);
  }

  function chooseMusic(id, file) {
    player.pause();
    engine.resume();
    previewEls.musicNote.textContent = "正在读取音乐…";
    loadTrack(id, file).then(function (loaded) {
      if (!loaded) return;
      player.pause();
      state.music = id;
      syncMusicButtons();
      return rebuild(false).then(function () { player.play(0); });
    }).catch(function () {
      updateHints();
      toast("无法播放这首音乐，请换一首再试");
    });
  }

  function syncMusicButtons() {
    ["bgmBtn", "bgmBtn2"].forEach(function (id, index) {
      var active = state.music === (index ? "02" : "01");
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
    $("nestRange").value = state.nest;
    $("nestVal").textContent = state.nest + "%";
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
  }

  var dragState = null;

  /* 长按阈值：按下后超过这个时间且没移动，就判定为「长按唤出菜单」，
     不再进入拖拽排序，避免两种手势互相吞掉对方的点击。 */
  var LONG_PRESS_MS = 260;
  var DRAG_SLOP = 8;

  function bindPhotoCard(wrap) {
    var card = wrap.querySelector(".pc-card");
    /* 本轮指针交互是否已被消费（长按开了菜单 / 拖拽换了位置），
       消费过就不再派发 click，防止菜单刚弹出来又被 click 关掉。 */
    var consumed = false;

    card.addEventListener("pointerdown", function (e) {
      if (e.button !== undefined && e.button !== 0) return;
      consumed = false;
      var id = wrap.getAttribute("data-id");
      var index = Number(wrap.getAttribute("data-index"));
      var st = {
        id: id,
        index: index,
        startX: e.clientX,
        startY: e.clientY,
        dragging: false,
        moved: false,
        longPressed: false,
        wrap: wrap,
        timer: null
      };
      st.timer = setTimeout(function () {
        /* 只有「还按着、且没移动」才升级成长按 */
        if (dragState !== st || st.moved) return;
        st.longPressed = true;
        consumed = true;
        dragState = null;
        vibrate();
        openPhotoSheet(id);
      }, LONG_PRESS_MS);
      dragState = st;
    });

    card.addEventListener("click", function (e) {
      if (consumed) {
        consumed = false;
        return;
      }
      e.preventDefault();
      openPhotoSheet(wrap.getAttribute("data-id"));
    });
  }

  document.addEventListener("pointermove", function (e) {
    if (!dragState) return;
    var ds = dragState;
    var dx = e.clientX - ds.startX;
    var dy = e.clientY - ds.startY;

    if (!ds.dragging) {
      /* 还没进入拖拽：超过阈值才升级为拖拽，否则继续等长按定时器 */
      if (Math.abs(dx) <= DRAG_SLOP && Math.abs(dy) <= DRAG_SLOP) return;
      if (ds.longPressed) return;
      clearTimeout(ds.timer);
      ds.moved = true;
      /* 横向位移明显大于纵向才认为是排序拖拽，否则交给外层横滑滚动 */
      if (Math.abs(dx) <= Math.abs(dy) * 1.2) {
        dragState = null;
        return;
      }
      ds.dragging = true;
      ds.wrap.classList.add("is-dragging");
      previewEls.strip.style.overflowX = "hidden";
      vibrate();
    }

    ds.movedX = dx;
    ds.wrap.style.transform = "translateX(" + dx + "px)";
    ds.wrap.style.transition = "none";

    var kids = previewEls.strip.querySelectorAll(".pc");
    var target = -1;
    for (var i = 0; i < kids.length; i++) {
      /* 关键：跳过被拖拽的卡片，且用未变换的位置。
         被拖的卡片带着 transform，getBoundingClientRect 会返回位移后的矩形，
         会把指针位置误判成落在自己身上，导致 target 永远等于 index、排序失效。 */
      if (kids[i] === ds.wrap) continue;
      var r = kids[i].getBoundingClientRect();
      if (e.clientX >= r.left && e.clientX <= r.right) {
        target = i;
        break;
      }
    }
    /* 指针越过所有卡片时，落到最靠前/最后的方向上 */
    if (target < 0 && kids.length) {
      var lastRect = kids[kids.length - 1].getBoundingClientRect();
      if (e.clientX > lastRect.right) target = kids.length - 1;
    }
    ds.target = target;
    Array.prototype.forEach.call(kids, function (k, i) {
      if (i === target && k !== ds.wrap) {
        k.style.transform = "translateX(" + (dx > 0 ? -26 : 26) + "px)";
      } else if (k !== ds.wrap) {
        k.style.transform = "";
      }
    });
    e.preventDefault();
  });

  document.addEventListener("pointerup", function () {
    if (!dragState) return;
    var ds = dragState;
    clearTimeout(ds.timer);
    dragState = null;
    previewEls.strip.style.overflowX = "auto";

    if (ds.dragging) {
      /* 拖拽结束：只有真的换了位置才重建，否则把位移复原 */
      if (typeof ds.target === "number" && ds.target >= 0 && ds.target !== ds.index) {
        store.moveTo(ds.index, ds.target);
        rebuild(true).then(function () {
          toast("已调整顺序");
        });
      } else {
        ds.wrap.style.transform = "";
        ds.wrap.style.transition = "";
        ds.wrap.classList.remove("is-dragging");
        Array.prototype.forEach.call(previewEls.strip.querySelectorAll(".pc"), function (k) {
          k.style.transform = "";
        });
      }
    }
    /* 单击 / 长按不在这里重建 DOM —— 重建会销毁节点，让 click 永远派发不出来 */
  });

  document.addEventListener("pointercancel", function () {
    if (!dragState) return;
    clearTimeout(dragState.timer);
    if (dragState.dragging) {
      dragState.wrap.style.transform = "";
      dragState.wrap.classList.remove("is-dragging");
    }
    dragState = null;
    previewEls.strip.style.overflowX = "auto";
  });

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
    $("sheetMask").setAttribute("hidden", "hidden");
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
  function updateExportInfo() {
    if (!plan) return;
    var dim = RES[state.ratio][state.res];
    var mime = PLL.Exporter.supportedMime();
    var fmt = mime.indexOf("mp4") >= 0 ? "MP4" : mime ? "WebM" : "";
    var mb = (state.res === "1080" ? 7.0 : 4.0) * plan.duration / 8;
    $("expInfo").innerHTML =
      "分辨率 " + dim[0] + "×" + dim[1] +
      " · " + plan.fps + " FPS · " + plan.duration.toFixed(1) + "s<br/>" + fmt +
      " · 约 " + mb.toFixed(1) + " MB · 共 " + plan.scenes.length + " 幕";
    if (!PLL.Exporter.canRecord()) {
      $("expInfo").innerHTML += "<br/><span style='color:#C0392B'>请换用支持视频导出的浏览器</span>";
    }
  }

  function startExport() {
    if (exporting) return;
    if (!plan || !store.items.length) return;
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
    exporting = true;
    $("expStartBtn").setAttribute("disabled", "disabled");
    $("expStartBtn").textContent = "导出中…";
    $("expProgress").removeAttribute("hidden");
    $("expResult").setAttribute("hidden", "hidden");
    $("expCancelBtn").removeAttribute("disabled");
    $("expFill").style.width = "0%";
    $("expStatus").textContent = "正在导出 0%";

    var bitrate = state.res === "1080" ? 7000000 : 4000000;
    exportCancelSignal = { cancelled: false };
    PLL.Exporter.keepAwake(true);

    PLL.Exporter.record({
      canvas: c,
      renderer: expRenderer,
      audio: engine,
      plan: plan,
      bitrate: bitrate,
      signal: exportCancelSignal,
      onProgress: function (p) {
        if (exportCancelSignal.cancelled) return;
        $("expFill").style.width = Math.round(p * 100) + "%";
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
        $("expStatus").textContent = "正在生成封面…";
        $("expVideo").src = renderPoster(540) || "";
        $("expMeta").innerHTML =
          "已生成 " + (res.mime.indexOf("mp4") >= 0 ? "MP4" : "WebM") + " · " +
          (res.size / 1024 / 1024).toFixed(1) + " MB · " + plan.duration.toFixed(1) + "s<br/>" +
          "点下面的按钮保存到相册或直接发成笔记。";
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
        $("expStatus").textContent = "导出失败，请重试或降低清晰度";
        $("expStartBtn").removeAttribute("disabled");
        $("expStartBtn").textContent = "重试";
        $("expCancelBtn").setAttribute("disabled", "disabled");
      });
  }

  function buildResultButtons() {}

  function withVideoPath() {
    if (!lastResult) return Promise.reject(new Error("还没有可保存的视频"));
    if (lastResult.path) return Promise.resolve(lastResult.path);
    return PLL.Exporter.blobToDataUrl(lastResult.blob)
      .then(function (dataUrl) {
        lastResult.dataUrl = dataUrl;
        return PLL.Exporter.writeVideoFile(lastResult.blob, dataUrl);
      })
      .then(function (path) {
        lastResult.path = path;
        return path;
      });
  }

  function saveVideo() {
    toast("正在写入视频…");
    withVideoPath()
      .then(function (path) {
        return PLL.Exporter.saveToAlbum(path);
      })
      .then(function () {
        toast("已保存到相册");
      })
      .catch(function (err) {
        toast("保存失败，请在小红书中打开并允许访问相册");
      });
  }

  function shareVideo() {
    toast("正在准备视频…");
    withVideoPath()
      .then(function (path) {
        return PLL.Exporter.postNote(path, renderPoster(540) || null, "用 ZOOP 做的照片转场");
      })
      .then(function () {
        toast("已打开发布页");
      })
      .catch(function (err) {
        toast("请在小红书内发布笔记");
      });
  }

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
    if (sceneIdx < plan.trans.length) {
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

  /* ---------------- 海报（导出结果预览 / 发布笔记配图） ---------------- */
  /* 封面必须和视频第一帧一致，所以取第 0 幕的静态构图，
     不用 renderAtTime(0.32*duration) 这种中间帧（会落在转场里）。 */
  function renderPoster(width) {
    if (!plan || !store.items.length) return "";
    var dim = RES[state.ratio][state.res];
    var w = width || 540;
    var h = Math.round(w * dim[1] / dim[0]);
    var c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    var r = new PLL.Renderer();
    r.bind(c, w, h);
    r.setContent(plan, store.items, PLL.STYLES[state.style], {
      grain: state.grain / 100,
      vignette: state.vig / 100
    });
    r.renderPosterFrame();
    var out = PLL.Exporter.toDataUrl(c, 0.88);
    r.dispose();
    return out || "";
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