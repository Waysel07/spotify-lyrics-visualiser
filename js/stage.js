// Draws the lyrics in the chosen preset:
//   editorial, kinetic  one line at a time, words arriving on their estimated onsets
//   glass               a left-aligned scrolling column with a fill sweeping the current line

import { indexAt } from './lyrics.js';
import { NO_SPACES, estimateWordTimes, pickFocal, punchLines, splitWords } from './words.js';

export const PRESETS = ['editorial', 'glass', 'kinetic'];

const RTL = /[\p{Script=Arabic}\p{Script=Hebrew}]/u;
const SETTLE = 'cubic-bezier(.16, 1, .3, 1)';
const CATCH_UP = 0.6; // words further behind than this (after a seek) appear without animating
const COLUMN_BEFORE = 4;
const COLUMN_AFTER = 6;

const clamp01 = (v) => Math.max(0, Math.min(1, v));

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// How words arrive and lines leave. Longer words take a little longer, so nothing feels stamped out.
const MOTION = {
  editorial: {
    wordIn: (length) => ({
      keyframes: [
        { opacity: 0, transform: 'translateY(.12em) scale(.9)', filter: 'blur(8px)' },
        { opacity: 1, transform: 'none', filter: 'blur(0)' },
      ],
      duration: 260 + Math.min(120, length * 14),
      easing: SETTLE,
    }),
    lineOut: {
      keyframes: [
        { opacity: 1, transform: 'none', filter: 'blur(0)' },
        { opacity: 0, transform: 'translateY(-6px)', filter: 'blur(4px)' },
      ],
      duration: 240,
      easing: 'ease-out',
    },
  },
  kinetic: {
    wordIn: (length) => ({
      keyframes: [
        { opacity: 0, transform: 'scale(.72)', filter: 'blur(6px)' },
        { opacity: 1, transform: 'scale(1.06)', filter: 'blur(0)', offset: 0.55 },
        { opacity: 1, transform: 'scale(1)', filter: 'blur(0)' },
      ],
      duration: 200 + Math.min(80, length * 10),
      easing: 'cubic-bezier(.22, 1, .36, 1)',
    }),
    lineOut: {
      keyframes: [{ opacity: 1, transform: 'scale(1)' }, { opacity: 0, transform: 'scale(.92)' }],
      duration: 120,
      easing: 'ease-in',
    },
  },
};
const CALM_IN = { keyframes: [{ opacity: 0 }, { opacity: 1 }], duration: 220, easing: 'ease-out' };
const CALM_OUT = { keyframes: [{ opacity: 1 }, { opacity: 0 }], duration: 160, easing: 'ease-out' };

function sizeClass(text) {
  if (text.length > 90) return 'very-long';
  if (text.length > 48) return 'long';
  if (text.length < 14) return 'short';
  return '';
}

/** A line as word spans. Returns the line element and the spans. */
function buildWords(info, text) {
  const line = el('p', `line ${sizeClass(text)}`.trim());
  line.dir = RTL.test(text) ? 'rtl' : 'auto';
  const spans = info.words.map((word, i) => {
    if (i) line.append(' ');
    const span = el('span', 'w', word);
    if (i === info.focal) span.classList.add('focal');
    if (NO_SPACES.test(word) || word.length > 18) span.classList.add('breakable');
    line.append(span);
    return span;
  });
  return { line, spans };
}

function buildDots() {
  const box = el('div', 'dots');
  box.setAttribute('aria-hidden', 'true');
  const dots = [el('span', 'dot'), el('span', 'dot'), el('span', 'dot')];
  box.append(...dots);
  return { box, dots };
}

export class Stage {
  constructor(root, { reducedMotion, onLine }) {
    this.root = root;
    this.reduced = reducedMotion;
    this.onLine = onLine;
    this.preset = 'editorial';
    this.camera = el('div', 'camera');
    this.flash = el('div', 'flash');
    this.source = null;
    this.clear();
    addEventListener('resize', () => this.relayout());
    document.fonts?.ready.then(() => this.relayout());
  }

  get calm() {
    return this.reduced.matches;
  }

  clear() {
    this.mode = 'empty';
    this.idleTitle = null;
    this.timeline = [];
    this.lines = [];
    this.index = null;
    this.node = null;
    this.rows = null;
    this.column = null;
    this.plain = null;
    this.camera.getAnimations().forEach((a) => a.cancel());
    this.camera.replaceChildren();
    this.root.replaceChildren(this.camera, this.flash);
  }

  /** Switches the look and redraws whatever is showing. */
  setPreset(preset) {
    if (preset === this.preset) return;
    this.preset = preset;
    const source = this.source;
    if (source?.mode === 'synced') this.showSynced(source.timeline, true);
    else if (source?.mode === 'plain') this.showPlain(source.lines, source.duration);
  }

  showMessage(title, detail, action) {
    this.clear();
    this.mode = 'message';
    this.source = { mode: 'message' };
    const box = el('div', 'message');
    box.append(el('h1', '', title));
    if (detail) box.append(el('p', '', detail));
    if (action) {
      const button = el('button', 'text-button', action.label);
      button.type = 'button';
      button.addEventListener('click', action.run);
      box.append(button);
    }
    this.camera.append(box);
  }

  /** @param {boolean} quiet redraw after a preset change: no punch on the first line */
  showSynced(timeline, quiet = false) {
    this.clear();
    this.mode = 'synced';
    this.source = { mode: 'synced', timeline };
    this.timeline = timeline;
    this.quiet = quiet;
    const punches = punchLines(timeline);
    this.lines = timeline.map((item, i) => {
      if (item.type !== 'line') return null;
      const words = splitWords(item.text);
      const end = timeline[i + 1]?.start ?? item.sweepEnd + 1.5;
      return { words, times: estimateWordTimes(words, item.start, end), focal: pickFocal(words), punch: punches.has(i), end };
    });
    if (this.preset === 'glass') this.buildColumn();
  }

  showPlain(lines, duration) {
    this.clear();
    this.mode = 'plain';
    this.source = { mode: 'plain', lines, duration };
    this.duration = duration || lines.length * 4;
    const mask = el('div', 'plain-mask');
    const column = el('div', 'plain');
    column.append(...lines.map((line) => {
      const p = el('p', '', line);
      p.dir = 'auto';
      return p;
    }));
    mask.append(column);
    this.camera.append(mask);
    this.plain = { column, height: column.offsetHeight, last: null };
  }

  /** @param {number} t lyric time in seconds */
  update(t) {
    if (this.mode === 'plain') return this.updatePlain(t);
    if (this.mode !== 'synced') return;

    let index = indexAt(this.timeline, t);
    // A tiny backwards correction from a poll must not flip back to the previous line.
    if (this.index !== null && index === this.index - 1 && this.timeline[this.index].start - t < 0.25) {
      index = this.index;
    }
    if (index !== this.index) {
      const previous = this.index;
      this.index = index;
      if (this.rows) this.activateRow(index, previous);
      else this.activateSingle(index, previous);
      const item = this.timeline[index];
      if (item?.type === 'line') this.onLine?.(item.text);
      this.quiet = false;
    }
    if (this.rows) this.updateRow(t);
    else this.updateSingle(t);
  }

  updatePlain(t) {
    // Hold at the top for the first moments, finish a little before the song ends.
    const progress = clamp01((t - this.duration * 0.05) / (this.duration * 0.85));
    const y = Math.round(-progress * this.plain.height * 2) / 2;
    if (y !== this.plain.last) {
      this.plain.last = y;
      this.plain.column.style.transform = `translate3d(0, ${y}px, 0)`;
    }
  }

  fillDots(dots, progress) {
    dots.forEach((dot, i) => {
      const value = Math.round(clamp01(progress * 3 - i) * 40) / 40;
      if (dot.value !== value) {
        dot.value = value;
        dot.style.setProperty('--fill', value);
      }
    });
  }

  /* ------------------------------------------------------------ one line at a time */

  activateSingle(index, previous) {
    if (this.node) this.leave(this.node);
    this.node = null;
    const item = this.timeline[index];
    if (!item) return;

    const slot = el('div', 'slot');
    let node;
    if (item.type === 'gap') {
      const { box, dots } = buildDots();
      slot.append(box);
      node = { slot, dots, item };
    } else {
      const info = this.lines[index];
      const { line, spans } = buildWords(info, item.text);
      slot.append(line);
      node = { slot, line, info, item, push: -1, words: spans.map((span, i) => ({ el: span, on: false, time: info.times[i] })) };
      if (info.punch && !this.quiet && previous !== null && this.preset === 'kinetic' && !this.calm) this.punch();
    }
    this.camera.append(slot);
    this.node = node;
    if (this.quiet) slot.animate(CALM_IN.keyframes, { duration: CALM_IN.duration, easing: CALM_IN.easing });
  }

  updateSingle(t) {
    const node = this.node;
    if (!node) return;
    const { item } = node;
    if (node.dots) {
      this.fillDots(node.dots, clamp01((t - item.start) / (item.end - item.start)));
      return;
    }
    const motion = this.calm ? null : MOTION[this.preset];
    for (const word of node.words) {
      const on = t >= word.time.start;
      if (on === word.on) continue;
      word.on = on;
      word.el.classList.toggle('on', on);
      if (!on && word.anim) {
        // A backward seek or offset change: stop the entrance so its keyframes can't keep the word visible.
        word.anim.cancel();
        word.anim = null;
      }
      if (on && t - word.time.start < CATCH_UP) {
        const m = motion ? motion.wordIn(word.el.textContent.length) : CALM_IN;
        word.anim = word.el.animate(m.keyframes, { duration: m.duration, easing: m.easing });
      }
    }
    // Editorial lines drift towards the camera while they're held, like a slow push-in.
    if (this.preset === 'editorial' && !this.calm) {
      const push = Math.round(clamp01((t - item.start) / (node.info.end - item.start)) * 300) / 10000;
      if (push !== node.push) {
        node.push = push;
        node.line.style.transform = `scale(${1 + push})`;
      }
    }
  }

  leave(node) {
    const m = this.calm ? CALM_OUT : MOTION[this.preset]?.lineOut || CALM_OUT;
    const exit = node.slot.animate(m.keyframes, { duration: m.duration, easing: m.easing, fill: 'forwards' });
    exit.onfinish = () => node.slot.remove();
  }

  /** A short camera punch-in with a decaying shake, and a one-frame white flash. */
  punch() {
    this.camera.animate(
      [
        { transform: 'scale(1)' },
        { transform: 'scale(1.045) translate(3px, -2px)', offset: 0.22 },
        { transform: 'scale(1.015) translate(-2px, 1px)', offset: 0.5 },
        { transform: 'scale(1)' },
      ],
      { duration: 340, easing: SETTLE },
    );
    this.flash.animate([{ opacity: 0.09 }, { opacity: 0.09, offset: 0.35 }, { opacity: 0 }], { duration: 100 });
  }

  /* ------------------------------------------------------------ scrolling column */

  buildColumn() {
    const column = el('div', 'column');
    this.rows = this.timeline.map((item, i) => {
      const row = el('div', 'row');
      row.dataset.d = 'far';
      if (item.type === 'gap') {
        const { box, dots } = buildDots();
        row.classList.add('gap');
        row.append(box);
        column.append(row);
        return { el: row, dots, item };
      }
      const { line, spans } = buildWords(this.lines[i], item.text);
      row.append(line);
      column.append(row);
      return { el: row, item, words: spans.map((span, w) => ({ el: span, state: '', fill: -1, time: this.lines[i].times[w] })) };
    });
    this.camera.append(column);
    this.column = column;
    this.measure();
  }

  measure() {
    if (!this.rows) return;
    this.tops = this.rows.map((row) => row.el.offsetTop);
    this.anchor = innerHeight * (innerWidth < 700 ? 0.3 : 0.36);
  }

  setWordState(word, state) {
    if (word.state === state) return;
    if (word.state) word.el.classList.remove(word.state);
    if (state) word.el.classList.add(state);
    word.state = state;
  }

  activateRow(index, previous) {
    const lo = Math.max(0, Math.min(index, previous ?? index) - COLUMN_AFTER - 1);
    const hi = Math.min(this.rows.length - 1, Math.max(index, previous ?? index) + COLUMN_AFTER + 1);
    for (let i = lo; i <= hi; i++) {
      const row = this.rows[i];
      const d = i - index;
      row.el.dataset.d = d < -COLUMN_BEFORE || d > COLUMN_AFTER ? 'far' : String(d);
      row.el.classList.toggle('active', d === 0);
      if (d !== 0 && row.words) {
        for (const word of row.words) {
          this.setWordState(word, d < 0 ? 'sung' : '');
          word.fill = -1;
        }
      }
    }
    if (previous === null && index > 0) {
      // Jumped in mid-song: everything above is already sung.
      for (let i = 0; i < lo; i++) this.rows[i].words?.forEach((word) => this.setWordState(word, 'sung'));
    }
    const top = this.tops[Math.max(0, index)] ?? 0;
    this.column.style.transform = `translate3d(0, ${Math.round(this.anchor - top)}px, 0)`;
  }

  updateRow(t) {
    const row = this.rows[this.index];
    if (!row) return;
    if (row.dots) {
      this.fillDots(row.dots, clamp01((t - row.item.start) / (row.item.end - row.item.start)));
      return;
    }
    for (const word of row.words) {
      const { start, end } = word.time;
      const progress = clamp01((t - start) / Math.max(0.12, end - start));
      this.setWordState(word, progress >= 1 ? 'sung' : progress > 0 ? 'singing' : '');
      if (word.state !== 'singing') continue;
      const fill = Math.round(progress * 30) / 30;
      if (fill !== word.fill) {
        word.fill = fill;
        word.el.style.setProperty('--fill', fill);
      }
    }
  }

  relayout() {
    if (this.plain) this.plain.height = this.plain.column.offsetHeight;
    if (!this.rows) return;
    this.measure();
    if (this.index !== null) {
      const top = this.tops[Math.max(0, this.index)] ?? 0;
      this.column.style.transform = `translate3d(0, ${Math.round(this.anchor - top)}px, 0)`;
    }
  }
}
