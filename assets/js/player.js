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

  Player.prototype.time = function () {
    if (!this.playing) return this.offset;
    if (this.useAudioClock && this.audio) {
      var t = this.audio.currentTime();
      if (t > 0.0001) return Math.min(t, this.duration);
    }
    var now = (window.performance && performance.now ? performance.now() : Date.now()) / 1000;
    return Math.min(this.offset + (now - this.startAt), this.duration);
  };

  Player.prototype.play = function (from) {
    if (this.playing) return;
    var start = typeof from === "number" ? from : this.offset;
    if (start >= this.duration - 0.05) start = 0;
    this.offset = start;
    this.playing = true;
    if (this.audio) {
      try {
        this.audio.play(start, this.duration);
      } catch (e) {}
    }
    this.startAt = (window.performance && performance.now ? performance.now() : Date.now()) / 1000;
    this.raf = requestAnimationFrame(this._loop);
    this.tick();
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
    var t = this.time();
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