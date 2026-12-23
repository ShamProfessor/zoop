// WebCodecs 按时间戳离线编码，音频与画面共用同一时间轴。
(function () {
  var PLL = window.PLL;
  PLL.canEncodeOffline = function () {
    return !!(window.VideoEncoder &&
      window.VideoFrame && window.Mp4Muxer);
  };

  // 内置 AAC-LC 已在打包前编码。移除 ADTS 头和编码器预留的第一帧。
  async function loadPackets(engine) {
    if (!engine.aacSource) return null;
    var bytes = new Uint8Array(await engine.preload(engine.aacSource));
    var frames = [];
    for (var i = 0; i < bytes.length;) {
      if (i + 7 > bytes.length || bytes[i] !== 255 || (bytes[i+1] & 0xf7) !== 0xf1 ||
          bytes[i+2] !== 0x50 || (bytes[i+3] >> 6) !== 2 || (bytes[i+6] & 3))
        throw new Error("内置 AAC 格式不符");
      var size = ((bytes[i+3] & 3) << 11) | (bytes[i+4] << 3) | (bytes[i+5] >> 5);
      if (size <= 7 || i + size > bytes.length) throw new Error("内置 AAC 数据损坏");
      if (i) frames.push(bytes.subarray(i + 7, i + size));
      i += size;
    }
    if (!frames.length || Math.abs(frames.length * 1024 / 44100 - engine.buffer.duration) > 0.1)
      throw new Error("内置配乐长度不匹配");
    return frames;
  }

  function addPackets(mux, frames, duration, loopDuration) {
    var step = 1024 / 44100, end = Math.round(duration * 1e6);
    for (var i = 0; i * step < duration; i++) {
      var ts = Math.round(i * step * 1e6);
      if (ts >= end) break;
      var loop = Math.floor(i * step / loopDuration);
      var index = i - Math.round(loop * loopDuration / step);
      var data = frames[Math.min(frames.length - 1, index)];
      mux.addAudioChunkRaw(data, "key", ts, Math.min(end, Math.round((i+1) * step * 1e6)) - ts);
    }
  }

  PLL.encodeOffline = async function (opts) {
    var canvas = opts.canvas, plan = opts.plan, signal = opts.signal;
    var buffer = opts.audio && opts.audio.buffer;
    var fps = plan.fps, duration = plan.duration;
    var videoConfig = {codec:"avc1.420028", width:canvas.width, height:canvas.height,
      framerate:fps, bitrate:opts.bitrate, avc:{format:"avc"}, latencyMode:"quality"};
    if (!buffer || !buffer.length) throw new Error("配乐尚未加载完成");
    var packets;
    try { packets = await loadPackets(opts.audio); }
    catch (err) { console.warn("改用原始配乐编码", err); }
    var channels = packets ? 2 : Math.min(2, buffer.numberOfChannels);
    var rate = packets ? 44100 : buffer.sampleRate;
    var audioConfig = {codec:"mp4a.40.2", sampleRate:rate, numberOfChannels:channels, bitrate:128000};
    if (!(await VideoEncoder.isConfigSupported(videoConfig)).supported ||
        (!packets && (!window.AudioEncoder || !window.AudioData || !(await AudioEncoder.isConfigSupported(audioConfig)).supported))) return null;
    if (signal.cancelled) return {cancelled:true};

    // 同一份 AAC 数据同时用于校验和成片，校验时无需复制整个视频。
    var audioTrack = {codec:"aac", sampleRate:rate, numberOfChannels:channels};
    var sound = !packets && new Mp4Muxer.ArrayBufferTarget();
    var checkMux = !packets && new Mp4Muxer.Muxer({target:sound, fastStart:"in-memory",
      firstTimestampBehavior:"offset", audio:audioTrack});
    var target = new Mp4Muxer.ArrayBufferTarget();
    var mux = new Mp4Muxer.Muxer({target:target, fastStart:"in-memory", firstTimestampBehavior:"offset",
      video:{codec:"avc", width:canvas.width, height:canvas.height, frameRate:fps},
      audio:audioTrack});
    var video, audio, failure, videoCount = 0, audioCount = 0;
    function fail(e) { failure = e; }
    function close() {
      if (video && video.state !== "closed") video.close();
      if (audio && audio.state !== "closed") audio.close();
    }
    signal.cancel = function () { signal.cancelled = true; close(); };
    // 由编码器通知队列腾出空间。定时器只为缺失 dequeue 的客户端兜底。
    function waitForSlot(encoder) {
      return new Promise(function (resolve) {
        function ready() {
          clearTimeout(timer);
          encoder.removeEventListener("dequeue", ready);
          resolve();
        }
        var timer = setTimeout(ready, 40);
        encoder.addEventListener("dequeue", ready);
        if (encoder.encodeQueueSize < 6) ready();
      });
    }

    async function flush(encoder) {
      var timer;
      try {
        await Promise.race([encoder.flush(), new Promise(function (_, reject) {
          timer = setTimeout(function () { reject(new Error("编码未响应")); }, 2500);
        })]);
      } finally { clearTimeout(timer); }
    }

    var lastYield = performance.now();
    async function throttle(encoder) {
      var start = performance.now();
      while (!failure && !signal.cancelled && encoder.encodeQueueSize >= 6) {
        await waitForSlot(encoder);
        lastYield = performance.now();
        if (encoder.encodeQueueSize >= 6 && lastYield - start > 150) {
          // 部分编码器在缓冲满时等待更多输入，主动排空避免与背压互锁。
          await flush(encoder);
          break;
        }
      }
      if (performance.now() - lastYield > 28) {
        if (window.scheduler && window.scheduler.yield) await window.scheduler.yield();
        else await new Promise(function (resolve) { setTimeout(resolve, 0); });
        lastYield = performance.now();
      }
      if (failure) throw failure;
      if (signal.cancelled || encoder.state === "closed") throw new Error("已取消");
    }

    async function encodeAudio() {

      var samples = Math.round(duration*rate);
      var sources = [];
      for (var c=0; c<channels; c++) sources.push(buffer.getChannelData(c));
      var fade = Math.abs(duration-buffer.duration)>0.01 ? Math.min(0.4*rate,samples) : 0;
      for (var start=0; start<samples; start+=4096) {
        await throttle(audio);
        var n = Math.min(4096, samples-start);
        var pcm = new Float32Array(n*channels);
        for (var ch=0; ch<channels; ch++) {
          var src = sources[ch];
          for (var k=0; k<n;) {
            var pos = (start+k)%src.length;
            var len = Math.min(n-k, src.length-pos);
            pcm.set(src.subarray(pos,pos+len),ch*n+k);
            k += len;
          }
        }
        // 与预览相同的音量和截断淡出。
        for (var j=0; j<n; j++) {
          var gain = fade ? 0.9*Math.min(1,(samples-start-j)/fade) : 0.9;
          pcm[j] *= gain;
          if (channels === 2) pcm[n+j] *= gain;
        }
        var data = new AudioData({format:"f32-planar",sampleRate:rate,numberOfChannels:channels,
          numberOfFrames:n,timestamp:Math.round(start*1e6/rate),data:pcm});
        try { audio.encode(data); } finally { data.close(); }
      }
      await flush(audio);
      if (!audioCount || failure) throw failure || new Error("音频编码失败");
    }

    async function encodeVideo() {
      var end = Math.round(duration * 1e6);
      var count = Math.ceil(end * fps / 1e6);
      var submitted = 0;
      for (var i = 0; i < count;) {
        await throttle(video);
        var next = PLL.nextVideoFrame(plan, i, count);
        var ts = Math.round(i * 1e6 / fps);
        if (ts >= end) break;
        var until = Math.min(end, Math.round(next * 1e6 / fps));
        opts.renderer.renderAtTime(i / fps);
        var frame = new VideoFrame(canvas, {timestamp:ts, duration:until-ts});
        try { video.encode(frame, {keyFrame:i % (fps * 2) === 0}); }
        finally { frame.close(); }
        submitted++;
        i = next;
        if (opts.onProgress) opts.onProgress(0.99 * i / count);
      }
      await flush(video);
      if (failure || videoCount !== submitted) throw failure || new Error("视频帧不完整");
    }

    try {
      if (packets) {
        addPackets(mux, packets, duration, buffer.duration);
      } else {
        audio = new AudioEncoder({error:fail, output:function (chunk, meta) {
          try {
            checkMux.addAudioChunk(chunk, meta);
            mux.addAudioChunk(chunk, meta);
            audioCount++;
          } catch (e) { fail(e); }
        }});
        audio.configure(audioConfig);
        await encodeAudio();
        audio.close();
        checkMux.finalize();
        checkMux = null;
        await PLL.checkSound(opts.audio.ctx, sound.buffer, duration);
      }
      if (signal.cancelled) return {cancelled:true};
      video = new VideoEncoder({error:fail, output:function (chunk, meta) {
        try { mux.addVideoChunk(chunk, meta); videoCount++; } catch (e) { fail(e); }
      }});
      video.configure(videoConfig);
      await encodeVideo();
      if (failure) throw failure;
      if (signal.cancelled) return {cancelled:true};
      mux.finalize();
      var blob = new Blob([target.buffer],{type:"video/mp4"});
      return {blob:blob,mime:blob.type,size:blob.size,duration:duration};
    } finally { signal.cancel = null; close(); }
  };
})();
