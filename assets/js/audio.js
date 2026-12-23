/* 音频引擎：解码 / 播放 / 节拍分析 / 录音取流 */
(function () {
  var PLL = (window.PLL = window.PLL || {});

  function Engine() {
    this.ctx = null;
    this.gain = null;
    this.dest = null;
    this.buffer = null;
    this.bufferSource = null;
    this.startedAt = 0;
    this.startOffset = 0;
    this.duration = 0;
    this.beats = [];
    this.name = "";
    this.bpm = 0;
    this.loadId = 0;
    this.loading = false;
    this.files = Object.create(null);
  }

  Engine.prototype.init = function () {
    if (this.ctx && this.ctx.state !== "closed") return this.ctx;
    this.dest = null;
    this.stopSource();
    var C = window.AudioContext || window.webkitAudioContext;
    if (!C) return null;
    requestPlaybackSession();
    this.ctx = new C();
    this.gain = this.ctx.createGain();
    this.gain.gain.value = 0.9;
    this.gain.connect(this.ctx.destination);
    return this.ctx;
  };

  // 保留解码后的配乐，仅重建卡住的输出设备和节点。
  Engine.prototype.resetOutput = function () {
    this.stopSource();
    var old = this.ctx;
    if (this.gain) this.gain.disconnect();
    this.ctx = this.gain = this.dest = this.resuming = null;
    if (old && old.state !== "closed" && old.close) {
      try { old.close().catch(function () {}); } catch (_) {}
    }
  };

  function requestPlaybackSession() {
    try {
      if (navigator.audioSession && navigator.audioSession.type !== "playback")
        navigator.audioSession.type = "playback";
    } catch (_) { /* 部分 WebView 由宿主控制音频会话 */ }
  }

  Engine.prototype.resume = function () {
    requestPlaybackSession();
    var ctx = this.init();
    if (!ctx || ctx.state === "running" || this.resuming === ctx) return;
    this.resuming = ctx;
    var self = this;
    function done() { if (self.resuming === ctx) self.resuming = null; }
    try { ctx.resume().then(done, done); } catch (_) { done(); }
  };

  function readAsset(source) {
    /* 内置曲目走 XHR 读包内文件，不走 fetch。
       小工具容器 CSP 禁止网页直接联网，fetch 属于网络请求 API，
       即使目标是同源包内文件也可能被拦截；XHR 读同源包内资源是
       纯资源加载路径，在容器内可用，且 Chrome 61 完全支持。 */
    return new Promise(function (resolve, reject) {
      var xhr = new XMLHttpRequest();
      xhr.open("GET", source, true);
      xhr.responseType = "arraybuffer";
      xhr.onload = function () {
        // 部分离线 WebView 读取包内文件时返回状态 0。
        if ((xhr.status === 0 || (xhr.status >= 200 && xhr.status < 300)) &&
            xhr.response && xhr.response.byteLength) {
          resolve(xhr.response);
        } else {
          reject(new Error("音乐加载失败"));
        }
      };
      xhr.onerror = function () { reject(new Error("音乐加载失败")); };
      xhr.ontimeout = function () { reject(new Error("音乐加载超时")); };
      xhr.timeout = 8000;
      xhr.send();
    });
  }

  Engine.prototype.preload = function (source) {
    var cache = this.files;
    if (!cache[source]) {
      cache[source] = readAsset(source).catch(function () {
        return readAsset(source);
      });
      cache[source].catch(function () { delete cache[source]; });
    }
    return cache[source];
  };

  // 内置曲目和上传的音乐共用解码、循环、跳转和导出时钟。
  Engine.prototype.load = function (source, name, preset) {
    var self = this;
    var id = ++this.loadId;
    var ctx = this.init();
    if (!ctx) return Promise.reject(new Error("请使用支持音频播放的浏览器"));
    var bytes = typeof source === "string" ? this.preload(source).then(function (data) {
      // decodeAudioData 会转移 ArrayBuffer 的所有权，缓存始终保留原始字节。
      return data.slice(0);
    }) : new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () { resolve(reader.result); };
      reader.onerror = function () { reject(new Error("音乐读取失败")); };
      reader.readAsArrayBuffer(source);
    });
    self.loading = true;
    return bytes.then(function (data) {
      return new Promise(function (resolve, reject) {
        ctx.decodeAudioData(data, resolve, reject);
      });
    }).then(function (buffer) {
      if (id !== self.loadId) return false;
      var analysis = preset || PLL.analyzeBuffer(buffer);
      self.stop();
      self.loading = false;
      self.buffer = buffer;
      self.aacSource = typeof source === "string" ? source.replace(/\.mp3$/, ".aac") : null;
      self.duration = buffer.duration;
      self.name = name;
      self.beats = analysis.beats;
      self.bpm = analysis.bpm;
      self.ioi = analysis.ioi;
      self.phase = analysis.phase || 0;
      return true;
    }).catch(function (err) {
      if (id !== self.loadId) return false;
      self.loading = false;
      if (typeof source === "string") delete self.files[source];
      throw err;
    });
  };

  Engine.prototype.play = function (offset, videoDuration) {
    if (!this.buffer) return;
    this.resume();
    this.stopSource();
    var off = Math.max(0, offset || 0);
    var remaining = Math.max(0.001, videoDuration - off);
    var src = this.ctx.createBufferSource();
    src.buffer = this.buffer;
    src.loop = videoDuration > this.duration;
    src.connect(this.gain);
    var now = this.ctx.currentTime;
    var gain = this.gain.gain;
    gain.cancelScheduledValues(now);
    gain.setValueAtTime(0.9, now);
    if (Math.abs(videoDuration - this.duration) > 0.01) {
      gain.setValueAtTime(0.9, now + Math.max(0, remaining - 0.4));
      gain.linearRampToValueAtTime(0, now + remaining);
    }
    src.start(now, off % this.duration);
    src.stop(now + remaining);
    this.bufferSource = src;
    this.startedAt = now;
    this.startOffset = off;
  };

  Engine.prototype.stopSource = function () {
    if (this.bufferSource) {
      try {
        this.bufferSource.stop();
      } catch (e) {}
      this.bufferSource.disconnect();
      this.bufferSource = null;
    }
  };

  Engine.prototype.stop = function () {
    this.stopSource();
  };

  Engine.prototype.currentTime = function () {
    if (!this.bufferSource || !this.ctx) return this.startOffset;
    return this.startOffset + (this.ctx.currentTime - this.startedAt);
  };

  Engine.prototype.getRecordStream = function () {
    this.init();
    if (!this.dest) {
      this.dest = this.ctx.createMediaStreamDestination();
      this.gain.connect(this.dest);
    }
    return this.dest.stream;
  };

  Engine.prototype.setSilent = function (silent) {
    if (!this.gain) return;
    this.gain.gain.cancelScheduledValues(this.ctx.currentTime);
    this.gain.gain.value = silent ? 0 : 0.9;
  };

  /* ---------- 节拍分析 ---------- */
  function analyzeBuffer(audioBuffer) {
    var sr = audioBuffer.sampleRate;
    var len = audioBuffer.length;
    var ch0 = audioBuffer.getChannelData(0);
    var ch1 = audioBuffer.numberOfChannels > 1 ? audioBuffer.getChannelData(1) : null;
    var rate = 100;
    var block = Math.max(1, Math.floor(sr / rate));
    var frames = Math.floor(len / block);
    var env = new Float32Array(frames);
    for (var i = 0; i < frames; i++) {
      var sum = 0;
      var base = i * block;
      for (var j = 0; j < block; j++) {
        var v = ch0[base + j];
        if (ch1) v = (v + ch1[base + j]) * 0.5;
        sum += v * v;
      }
      env[i] = Math.sqrt(sum / block);
    }

    var flux = new Float32Array(frames);
    for (var k = 1; k < frames; k++) {
      var d = env[k] - env[k - 1];
      flux[k] = d > 0 ? d : 0;
    }

    var mean = 0;
    for (var m = 0; m < frames; m++) mean += flux[m];
    mean = mean / (frames || 1);

    /* 周期性搜索：0.30s – 0.92s */
    var bestPeriod = 0.5;
    var bestScore = -1;
    for (var p = 0.3; p <= 0.92; p += 0.004) {
      var lag = Math.round(p * rate);
      if (lag < 2) continue;
      var s = 0;
      var cnt = 0;
      for (var q = lag; q < frames; q += 1) {
        s += flux[q] * flux[q - lag];
        cnt++;
      }
      if (!cnt) continue;
      var score = s / cnt;
      /* 轻微偏好 0.42–0.6 的自然拍速，抑制倍频误判 */
      if (p > 0.4 && p < 0.66) score *= 1.08;
      if (score > bestScore) {
        bestScore = score;
        bestPeriod = p;
      }
    }

    /* 相位搜索 */
    var bestPhase = 0;
    var bestPhaseScore = -1;
    for (var ph = 0; ph < bestPeriod; ph += 0.01) {
      var ps = 0;
      for (var t = ph; t * rate < frames; t += bestPeriod) {
        var idx = Math.round(t * rate);
        if (idx >= 0 && idx < frames) ps += flux[idx];
      }
      if (ps > bestPhaseScore) {
        bestPhaseScore = ps;
        bestPhase = ph;
      }
    }

    var peaks = [];
    for (var f = 1; f < frames - 1; f++) {
      if (flux[f] > mean * 1.15 && flux[f] >= flux[f - 1] && flux[f] >= flux[f + 1]) {
        peaks.push({ t: f / rate, s: flux[f] });
      }
    }
    var maxFlux = 0;
    for (var pi = 0; pi < peaks.length; pi++) {
      if (peaks[pi].s > maxFlux) maxFlux = peaks[pi].s;
    }

    var beats = [];
    for (var bt = bestPhase; bt < audioBuffer.duration; bt += bestPeriod) {
      var st = 0;
      for (var pk = 0; pk < peaks.length; pk++) {
        if (Math.abs(peaks[pk].t - bt) < bestPeriod * 0.28) {
          st = Math.max(st, peaks[pk].s);
        }
      }
      beats.push({
        t: Math.round(bt * 1000) / 1000,
        s: maxFlux ? Math.round((st / maxFlux) * 100) / 100 : 0.5
      });
    }

    return {
      bpm: Math.round((60 / bestPeriod) * 10) / 10,
      ioi: bestPeriod,
      beats: beats,
      duration: audioBuffer.duration
    };
  }

  PLL.AudioEngine = Engine;
  PLL.analyzeBuffer = analyzeBuffer;
})();
