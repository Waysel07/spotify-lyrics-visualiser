// Playback position, interpolated with performance.now() between Spotify polls.

const SEEK_THRESHOLD = 0.75;

export class Clock {
  constructor() {
    this.reset();
  }

  reset(position = 0, playing = false, duration = 0, now = performance.now()) {
    this.position = position;
    this.anchor = now;
    this.playing = playing;
    this.duration = duration;
  }

  time(now = performance.now()) {
    const t = this.playing ? this.position + (now - this.anchor) / 1000 : this.position;
    const clamped = Math.max(0, t);
    return this.duration ? Math.min(clamped, this.duration) : clamped;
  }

  /**
   * Applies a reported position. Seeks and play/pause changes snap; small differences
   * are eased in so jittery reports don't make the highlight stutter.
   */
  sync(reported, playing, now = performance.now()) {
    const predicted = this.time(now);
    const diff = reported - predicted;
    const snap = playing !== this.playing || !playing || Math.abs(diff) > SEEK_THRESHOLD;
    this.position = snap ? reported : predicted + diff * 0.2;
    this.anchor = now;
    this.playing = playing;
  }

  setPlaying(playing, now = performance.now()) {
    this.position = this.time(now);
    this.anchor = now;
    this.playing = playing;
  }

  seek(position, now = performance.now()) {
    this.position = Math.max(0, this.duration ? Math.min(position, this.duration) : position);
    this.anchor = now;
  }
}
