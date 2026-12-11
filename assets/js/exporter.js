/* 视频编码与导出：MediaRecorder + Canvas 捕获 + 音轨合成 */
(function () {
  var PLL = (window.PLL = window.PLL || {});

  var MIME_LIST = [
    "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
    "video/mp4;codecs=avc1.4D401E,mp4a.40.2",
    "video/mp4",
    "video/webm;codecs=vp9,opus",
    "video/webm;codecs=vp8,opus",
    "video/webm"
  ];

  function supportedMime() {
    if (!window.MediaRecorder || !MediaRecorder.isTypeSupported) return "";
    for (var i = 0; i < MIME_LIST.length; i++) {
      try {
        if (MediaRecorder.isTypeSupported(MIME_LIST[i])) return MIME_LIST[i];
      } catch (e) {}
    }
    return "";
  }

  function canRecord() {
    return (
      typeof window.MediaRecorder === "function" &&
      typeof HTMLCanvasElement !== "undefined" &&
      !!HTMLCanvasElement.prototype.captureStream
    );
  }

  /* 录制：实时渲染一遍，音画同源 */
  function record(opts) {
    return new Promise(function (resolve, reject) {
      if (!canRecord()) {
        reject(new Error("当前容器不支持 MediaRecorder 或 canvas.captureStream，无法编码视频"));
        return;
      }
      var mime = supportedMime();
      var canvas = opts.canvas;
      var renderer = opts.renderer;
      var audio = opts.audio;
      var plan = opts.plan;
      var duration = plan.duration;
      var fps = plan.fps || 30;
      var bitrate = opts.bitrate || 8000000;

      var stream;
      try {
        stream = canvas.captureStream(fps);
      } catch (e) {
        reject(new Error("canvas.captureStream 调用失败：" + e.message));
        return;
      }

      // 每次录制独立取流，只共享已解码的音乐，预览音量和时钟不参与录制。
      var rec, trackEngine, frame, deadline, tail, watchdog, startTime;
      var signal = opts.signal || {};
      var chunks = [], settled = false, ending = false;
      function finish(error) {
        if (settled) return;
        settled = true;
        signal.cancel = null;
        cancelAnimationFrame(frame);
        clearTimeout(deadline);
        clearTimeout(tail);
        clearTimeout(watchdog);
        if (rec) {
          rec.onstop = rec.onerror = rec.ondataavailable = null;
          try { if (rec.state !== "inactive") rec.stop(); } catch (e) {}
        }
        stream.getTracks().forEach(function (track) { track.stop(); });
        if (trackEngine) {
          trackEngine.stop();
          if (trackEngine.gain) trackEngine.gain.disconnect();
        }
        if (signal.cancelled) return resolve({ cancelled: true });
        if (error) return reject(error);
        var blob = new Blob(chunks, { type: rec.mimeType || mime || "video/webm" });
        if (!blob.size) return reject(new Error("录制内容为空"));
        resolve({ blob: blob, mime: blob.type, size: blob.size, duration: duration });
      }
      signal.cancel = function () { signal.cancelled = true; finish(); };
      function end() {
        if (settled || ending) return;
        ending = true;
        try { renderer.renderAtTime(duration); } catch (e) { return finish(e); }
        tail = setTimeout(function () {
          if (settled) return;
          watchdog = setTimeout(function () { finish(new Error("录制结束超时")); }, 5000);
          try { rec.stop(); } catch (e) { finish(e); }
        }, 120);
      }
      function loop() {
        if (settled || ending) return;
        if (signal.cancelled) return finish();
        try {
          var t = (performance.now() - startTime) / 1000;
          var at = trackEngine && trackEngine.currentTime();
          if (at > 0.02 && Math.abs(at - t) < 0.35) t = at;
          if (t >= duration) return end();
          renderer.renderAtTime(t);
          if (opts.onProgress) opts.onProgress(t / duration);
          frame = requestAnimationFrame(loop);
        } catch (e) { finish(e); }
      }
      try {
        if (audio && audio.buffer) {
          trackEngine = new PLL.AudioEngine();
          trackEngine.ctx = audio.ctx;
          trackEngine.buffer = audio.buffer;
          trackEngine.duration = audio.duration;
          trackEngine.gain = audio.ctx.createGain();
          trackEngine.gain.connect(audio.ctx.destination);
          var track = trackEngine.getRecordStream().getAudioTracks()[0];
          if (!track || track.readyState === "ended") throw new Error("无法获取音轨");
          stream.addTrack(track);
        }

        var options = { videoBitsPerSecond: bitrate };
        if (mime) options.mimeType = mime;
        rec = new MediaRecorder(stream, options);
        rec.ondataavailable = function (ev) {
          if (!settled && ev.data && ev.data.size) chunks.push(ev.data);
        };
        rec.onerror = function (ev) { finish(ev.error || new Error("录制出错")); };
        rec.onstop = function () { finish(ending ? null : new Error("录制意外中断")); };

        /* 预热：先把第一帧画到画布并等一次真实合成帧提交，
           否则 MediaRecorder 启动瞬间采到的是空白画布，成片首帧会是黑屏。 */
        renderer.renderAtTime(0);
        new Promise(function (res) {
          requestAnimationFrame(function () { requestAnimationFrame(res); });
        }).then(function () {
          if (settled) return;
          try { canvas.getContext("2d").getImageData(0, 0, 1, 1); } catch (e) {}
          rec.start(400);
          startTime = performance.now();
          if (trackEngine) trackEngine.play(0, duration);
          deadline = setTimeout(end, (duration + 2.5) * 1000);
          frame = requestAnimationFrame(loop);
        }).catch(function (e) { finish(e); });
      } catch (e) { finish(e); }
    });
  }

  /* MediaRecorder 的 mimeType 带 codecs（含逗号），直接放进 data URI 容易被容器拒收，
     统一改写为干净的 data:video/mp4 或 data:video/webm 前缀 */
  function cleanMime(type) {
    var t = String(type || "").toLowerCase();
    if (t.indexOf("mp4") >= 0) return "video/mp4";
    if (t.indexOf("webm") >= 0) return "video/webm";
    return "video/mp4";
  }

  function blobToDataUrl(blob) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () {
        var url = String(reader.result || "");
        var bi = url.indexOf(";base64,");
        if (bi > 0) url = "data:" + cleanMime(blob.type) + ";base64," + url.slice(bi + 8);
        resolve(url);
      };
      reader.onerror = function () {
        reject(new Error("视频转码为 base64 失败"));
      };
      reader.readAsDataURL(blob);
    });
  }

  function miniTool() {
    return window.xhs && window.xhs.miniTool;
  }

  function toDataUrl(canvas, quality) {
    try {
      return canvas.toDataURL("image/jpeg", quality || 0.9);
    } catch (e) {
      return "";
    }
  }

  /* 把 base64 视频落成容器可引用的文件；mp4 走 writeTempFile，其它按分片写本地工作区 */
  function writeVideoFile(blob, dataUrl) {
    var mt = miniTool();
    if (!mt) return Promise.reject(new Error("未检测到小红书容器能力 window.xhs.miniTool"));
    var type = blob.type || "";
    var isMp4 = type.indexOf("mp4") >= 0;

    var tryTemp = function () {
      if (typeof mt.writeTempFile !== "function") return Promise.reject(new Error("no-writeTempFile"));
      return mt.writeTempFile({ data: dataUrl }).then(function (res) {
        if (res && res.filePath) return res.filePath;
        throw new Error("writeTempFile 未返回路径");
      });
    };

    var fallbackWrite = function () {
      if (typeof mt.writeFile !== "function" || typeof mt.getLaunchOptions !== "function") {
        return Promise.reject(new Error("容器不支持大文件写入"));
      }
      var ext = isMp4 ? "mp4" : "webm";
      return mt
        .getLaunchOptions()
        .then(function (opt) {
          var root = opt && opt.miniToolEnv && opt.miniToolEnv.userDataPath;
          if (!root) throw new Error("拿不到 userDataPath");
          var dir = root + "/exports";
          var mk = typeof mt.mkdir === "function" ? mt.mkdir({ dirPath: dir, recursive: true }).catch(function () {}) : Promise.resolve();
          return mk.then(function () {
            var path = dir + "/loop-" + Date.now() + "." + ext;
            return chunkWrite(mt, path, dataUrl);
          });
        });
    };

    if (isMp4) {
      return tryTemp().catch(function () {
        return fallbackWrite();
      });
    }
    return fallbackWrite().catch(function () {
      return tryTemp();
    });
  }

  function chunkWrite(mt, path, dataUrl) {
    var comma = dataUrl.indexOf(",");
    var raw = comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
    return mt
      .getFileStorageInfo()
      .catch(function () {
        return { writeChunkMaxBytes: 512 * 1024 };
      })
      .then(function (info) {
        var max = (info && info.writeChunkMaxBytes) || 512 * 1024;
        var chars = Math.max(4, Math.floor((max / 3) * 4) - 4);
        var idx = 0;
        function step() {
          if (idx >= raw.length) return Promise.resolve(path);
          var piece = raw.slice(idx, idx + chars);
          var write = idx === 0 ? mt.writeFile({ filePath: path, data: piece, encoding: "base64" }) : mt.appendFile({ filePath: path, data: piece, encoding: "base64" });
          idx += chars;
          return write.then(step);
        }
        return step();
      });
  }

  function saveToAlbum(videoPath) {
    var mt = miniTool();
    if (!mt) return Promise.reject(new Error("未检测到容器能力"));
    if (typeof mt.saveMediaToPhotosAlbum === "function") {
      return mt.saveMediaToPhotosAlbum({ items: [{ type: "video", filePath: videoPath }] }).then(function (res) {
        var results = (res && res.results) || [];
        if (results.length && results[0].errCode !== 0) {
          throw new Error("相册保存失败：" + (results[0].errMsg || results[0].errCode));
        }
        return res;
      });
    }
    if (typeof mt.saveImageToPhotosAlbum === "function") {
      return Promise.reject(new Error("当前客户端版本不支持保存视频到相册（需要 9.56+）"));
    }
    return Promise.reject(new Error("当前容器没有相册保存接口"));
  }

  function postNote(videoPath, coverPath, caption) {
    var mt = miniTool();
    if (!mt || typeof mt.postNote !== "function") {
      return Promise.reject(new Error("当前容器不支持发布笔记"));
    }
    var media = { video_url: videoPath };
    if (coverPath) media.cover_url = coverPath;
    return mt.postNote({
      title: "ZOOP",
      content: caption || "用 ZOOP 做的照片转场",
      pageType: "video_publish",
      mediaInfo: { video_resources: media }
    });
  }

  function keepAwake(on) {
    var mt = miniTool();
    if (!mt || typeof mt.setKeepScreenOn !== "function") return;
    try {
      var r = mt.setKeepScreenOn({ keepScreenOn: !!on });
      if (r && r.catch) r.catch(function () {});
    } catch (e) {}
  }

  PLL.Exporter = {
    keepAwake: keepAwake,
    canRecord: canRecord,
    supportedMime: supportedMime,
    record: record,
    blobToDataUrl: blobToDataUrl,
    writeVideoFile: writeVideoFile,
    saveToAlbum: saveToAlbum,
    postNote: postNote,
    toDataUrl: toDataUrl
  };
})();