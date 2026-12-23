/* 实时播放器：以音频时钟为准驱动 renderAtTime */
(function () {
  var PLL = (window.PLL = window.PLL || {});

  function Player() {
    this.renderer = null;
    this.audio = null;
    this.duration = 0;
    this.playing = false;
    this.offset = 0;
    this.startAt = 0;
    this.raf = 0;
    this.onTick = null;
    this.onEnd = null;
    this.useAudioClock = true;
    this.inBackground = false;
    this.resumeOnShow = false;
    this.onBlocked = null;
    this.retry = false;
    var self = this;
    this._loop = function () {
      self.tick();
    };
  }

  Player.prototype.attach = function (renderer, audio) {
    this.renderer = renderer;
    this.audio = audio;
  };

  Player.prototype.setDuration = function (d) {
    this.duration = d;
  };

  Player.prototype.hasTrack = function () {
    return this.useAudioClock && this.audio && this.audio.buffer;
  };

  Player.prototype.time = function () {
    if (!this.playing) return this.offset;
    if (this.hasTrack()) {
      if (!this.audio.bufferSource) return this.offset;
      return Math.min(this.audio.currentTime(), this.duration);
    }
    return Math.min(this.offset + (performance.now() - this.startAt) / 1000, this.duration);
  };

  Player.prototype.play = function (from, retry) {
    if (this.playing || !this.duration) return;
    var start = typeof from === "number" ? from : this.offset;
    if (start >= this.duration - 0.05) start = 0;
    this.offset = start;
    if (this.inBackground || document.hidden) {
      this.resumeOnShow = true;
      return;
    }
    this.resumeOnShow = false;
    this.retry = !!retry;
    this.playing = true;
    this.startAt = this.lastAdvance = performance.now();
    this.lastTime = start;
    if (this.hasTrack()) {
      try { this.audio.play(start, this.duration); }
      catch (err) { this.recover(); return; }
    }
    this.tick();
  };

  Player.prototype.recover = function () {
    var retry = !this.retry;
    this.pause();
    this.audio.resetOutput();
    if (retry) this.play(this.offset, true);
    else if (this.onBlocked) this.onBlocked();
  };

  Player.prototype.hide = function () {
    if (this.inBackground) return;
    this.inBackground = true;
    var wasPlaying = this.playing;
    this.pause();
    this.resumeOnShow = this.resumeOnShow || wasPlaying;
  };

  Player.prototype.show = function () {
    if (document.hidden) return;
    this.inBackground = false;
    if (this.resumeOnShow) this.play(this.offset);
  };

  Player.prototype.pause = function () {
    if (!this.playing) return;
    this.offset = this.time();
    this.playing = false;
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    if (this.audio) this.audio.stop();
    if (this.onTick) this.onTick(this.offset, false);
  };

  Player.prototype.seek = function (t) {
    var was = this.playing;
    this.pause();
    this.offset = PLL.util.clamp(t, 0, this.duration);
    if (this.renderer) this.renderer.renderAtTime(this.offset);
    if (this.onTick) this.onTick(this.offset, false);
    if (was) this.play(this.offset);
  };

  Player.prototype.tick = function () {
    if (!this.playing) return;
    if (document.hidden) { this.hide(); return; }
    var t = this.time();
    if (this.hasTrack()) {
      var now = performance.now();
      if (t > this.lastTime) {
        this.lastTime = t;
        this.lastAdvance = now;
        if (t - this.offset > 0.3) this.retry = false;
      } else if (now - this.lastAdvance > 800) {
        this.recover();
        return;
      }
    }
    if (t >= this.duration - 0.001) {
      if (this.renderer) this.renderer.renderAtTime(this.duration);
      this.playing = false;
      this.offset = 0;
      if (this.raf) cancelAnimationFrame(this.raf);
      this.raf = 0;
      if (this.audio) this.audio.stop();
      if (this.onTick) this.onTick(this.duration, false);
      if (this.onEnd) this.onEnd();
      return;
    }
    if (this.renderer) this.renderer.renderAtTime(t);
    if (this.onTick) this.onTick(t, true);
    this.raf = requestAnimationFrame(this._loop);
  };

  Player.prototype.stop = function () {
    this.pause();
  };

  PLL.Player = Player;
})();