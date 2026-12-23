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
    return PLL.canEncodeOffline() || canRecordLive();
  }

  function canRecordLive() {
    return (
      typeof window.MediaRecorder === "function" &&
      typeof HTMLCanvasElement !== "undefined" &&
      !!HTMLCanvasElement.prototype.captureStream
    );
  }

  // 与 Renderer.renderAtTime 的时间量化保持一致。连续动画和片头片尾按原帧率处理。
  function sampleKey(p, time) {
    if (p.template !== "zoom" ||
        (p.intro !== "none" && time < 0.4) ||
        (p.outro !== "hold" && time >= p.duration - 0.55)) return null;
    var t = p.reverse ? Math.max(0, p.duration - time) : time;
    var rate = p.motionFps || p.fps;
    if (p.motionMode === "smooth" && p.holdFrames > 1)
      return Math.floor(t * rate / p.holdFrames + 1e-6);
    if (p.motionMode === "flow" && rate < p.fps) return PLL.flowSample(p, time);
    if (p.motionMode === "shake" && rate < p.fps)
      return Math.floor(t * rate + 1e-6);
    return null;
  }

  // 在原时间轴上合并相同画面。保留关键帧和最后两帧，使封装器能推导片尾时长。
  PLL.nextVideoFrame = function (plan, i, count) {
    var fps = plan.fps;
    var key = sampleKey(plan, i / fps);
    var next = i + 1;
    if (key === null) return next;
    while (next < count - 2 && next % (fps * 2) !== 0 &&
           sampleKey(plan, next / fps) === key) next++;
    return next;
  };

  function sampledRenderer(opts) {
    var previous = null;
    return function (time) {
      var key = sampleKey(opts.plan, time);
      if (key !== null && key === previous) return;
      opts.renderer.renderAtTime(time);
      previous = key;
    };
  }

  // 仅在设备本地解码，检查配乐长度及是否存在非静音样本。
  PLL.checkSound = async function (ctx, bytes, duration) {
    var decoded = await new Promise(function (resolve, reject) {
      ctx.decodeAudioData(bytes, resolve, function () { reject(new Error("无法解码成片音轨")); });
    });
    if (decoded.duration + 0.25 < duration)
      throw new Error("音轨仅 " + decoded.duration.toFixed(2) + " 秒，预期 " + duration.toFixed(2) + " 秒");
    for (var ch=0; ch<decoded.numberOfChannels; ch++) {
      var data = decoded.getChannelData(ch);
      for (var i=0; i<data.length; i+=4) {
        if (Math.abs(data[i]) > 0.0001) return;
      }
    }
    throw new Error("音轨无声，请重新选择配乐");
  };

  async function record(opts) {
    if (!opts.audio || !opts.audio.buffer || !opts.audio.buffer.length)
      throw new Error("配乐尚未加载完成");
    if (PLL.canEncodeOffline()) {
      try {
        var result = await PLL.encodeOffline(opts);
        if (result) return result;
      } catch (err) {
        if (!canRecordLive() && !opts.signal.cancelled) throw err;
        if (!opts.signal.cancelled) console.warn("切换至实时录制", err);
      }
      if (opts.signal.cancelled) return {cancelled:true};
    }
    var ctx = opts.audio.ctx;
    if (ctx.state !== "running") await ctx.resume();
    if (ctx.state !== "running") throw new Error("音频未启动，请先播放配乐再导出");
    if (opts.signal.cancelled) return {cancelled:true};
    var live = await recordLive(opts);
    if (live.cancelled) return live;
    var bytes = await new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () { resolve(reader.result); };
      reader.onerror = function () { reject(new Error("读取音轨失败")); };
      reader.readAsArrayBuffer(live.blob);
    });
    await PLL.checkSound(ctx, bytes, live.duration);
    return opts.signal.cancelled ? {cancelled:true} : live;
  }

  function recordLive(opts) {
    return new Promise(function (resolve, reject) {
      if (!canRecordLive()) {
        reject(new Error("当前容器不支持 MediaRecorder 或 canvas.captureStream，无法编码视频"));
        return;
      }
      var mime = supportedMime();
      var canvas = opts.canvas;
      var draw = sampledRenderer(opts);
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
        try { draw(duration); } catch (e) { return finish(e); }
        tail = setTimeout(function () {
          if (settled) return;
          watchdog = setTimeout(function () { finish(new Error("录制结束超时")); }, 5000);
          try { rec.stop(); } catch (e) { finish(e); }
        }, 120);
      }
      var lastFrame = 0;
      function loop() {
        if (settled || ending) return;
        if (signal.cancelled) return finish();
        try {
          // 实时录制跟随音轨时钟，音频延迟启动时不能按墙钟提前结束。
          var t = trackEngine ? trackEngine.currentTime() : (performance.now() - startTime) / 1000;
          if (t >= duration) return end();
          var sample = Math.floor(t * fps);
          if (sample !== lastFrame) draw(t);
          lastFrame = sample;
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
        draw(0);
        new Promise(function (res) {
          requestAnimationFrame(function () { requestAnimationFrame(res); });
        }).then(function () {
          if (settled) return;
          try { canvas.getContext("2d").getImageData(0, 0, 1, 1); } catch (e) {}
          rec.start();
          startTime = performance.now();
          if (trackEngine) trackEngine.play(0, duration);
          deadline = setTimeout(function () {
            if (trackEngine && trackEngine.currentTime() < duration - 0.05)
              return finish(new Error("音频播放中断，请保持小红书在前台"));
            end();
          }, (duration + 2.5) * 1000);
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
  async function writeVideoFile(blob) {
    var mt = miniTool();
    if (!mt) throw new Error("请在小红书客户端打开");
    var fs = mt.getFileStorageInfo && mt.getLaunchOptions && mt.writeFile && mt.appendFile;
    var info, root;
    if (fs) {
      try {
        info = await mt.getFileStorageInfo();
        var opt = await mt.getLaunchOptions();
        root = opt.miniToolEnv.userDataPath;
      } catch (err) {
        if (!mt.writeTempFile) throw err;
      }
    }
    var max = info && Math.floor(info.writeChunkMaxBytes);
    var chunked = root && max > 0;
    if (mt.writeTempFile && (!chunked || blob.size <= max)) {
      try {
        var result = await mt.writeTempFile({data:await blobToDataUrl(blob)});
        if (result && result.filePath) return result.filePath;
        throw new Error("临时文件未返回路径");
      } catch (err) { if (!chunked) throw err; }
    }
    if (!chunked) throw new Error("当前客户端不支持分片写入，请更新小红书");
    // 使用固定的本地工作文件，重复导出不会累积占满持久目录。
    var path = root + "/zoop-export." + (blob.type.indexOf("mp4") >= 0 ? "mp4" : "webm");
    var previous = 0;
    if (mt.statFile) {
      try { previous = (await mt.statFile({filePath:path})).size || 0; } catch (_) {}
    }
    if (info.limitBytes > 0 && blob.size > info.limitBytes-info.usedBytes+previous)
      throw new Error("小工具存储空间不足，请改用 720P 或缩短时长");
    try {
      // 逐片独立编码，避免整段 Base64 常驻和跨片截断。
      for (var offset=0; offset<blob.size; offset+=max) {
        var piece = blob.slice(offset, offset+max);
        var url = await blobToDataUrl(piece);
        var res = await mt[offset ? "appendFile" : "writeFile"]({
          filePath:path, data:url.slice(url.indexOf(",")+1), encoding:"base64"
        });
        if (res && typeof res.writtenBytes === "number" && res.writtenBytes !== piece.size)
          throw new Error("视频分片写入不完整");
      }
      if (mt.statFile && (await mt.statFile({filePath:path})).size !== blob.size)
        throw new Error("视频文件大小校验失败");
      return path;
    } catch (err) {
      if (mt.unlink) { try { await mt.unlink({filePath:path}); } catch (_) {} }
      throw err;
    }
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