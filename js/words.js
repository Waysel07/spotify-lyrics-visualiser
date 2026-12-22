// Words inside a line: estimated timing, the one focal word, and which lines get a punch.
// LRCLIB only times whole lines, so everything here is a guess that has to look intentional.

// Written without spaces: a whole line is one "word", and it never gets a focal word.
export const NO_SPACES = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Khmer}\p{Script=Myanmar}]/u;

const STOPWORDS = new Set(`
a an the and or but nor so yet if then than as of to in on at by for from with into onto upon about
over under out up down off through between after before till until while when where why how what who whom whose which
is am are was were be been being do does did done have has had having will would shall should can could may might must
i me my mine myself you your yours yourself we us our ours they them their theirs he him his she her hers it its itself
i'm i'll i've i'd you're you'll you've you'd we're we'll we've they're they'll it's that's there's what's don't won't can't
im ill ive id youre dont wont cant aint ain't gonna wanna gotta let's lets
this that these those there here not no yes all some any every just only very too also still even ever never
oh ooh ah uh yeah yea hey la na da woah whoa mm mmm like got get gets
`.trim().split(/\s+/));

const VOWELS = /[aeiouyàáâãäåæèéêëìíîïòóôõöøùúûüýÿœ]/giu;
const LETTER = /[\p{L}\p{N}]/gu;
const TRAILING_PAUSE = /[,;:.!?…\-–—]["'”’)]*$/u;

/** Splits a lyric line into display words. */
export const splitWords = (text) => String(text).trim().split(/\s+/).filter(Boolean);

/** The word without punctuation, lowercase, with curly apostrophes straightened. */
export const coreOf = (word) =>
  word.toLowerCase().replace(/[’`]/g, "'").replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');

/** Rough singing weight: vowels, length, and a breath after punctuation. */
export function wordWeight(word) {
  const vowels = (word.match(VOWELS) || []).length;
  const letters = (word.match(LETTER) || []).length;
  const pause = TRAILING_PAUSE.test(word) ? 1.5 : 0;
  return Math.max(1, vowels + 0.35 * letters) + pause;
}

/**
 * Estimates when each word of a line is sung.
 * The reveal uses at most 82 % of the line, and no more than ~380 ms a word (at least 0.9 s),
 * so a short line before a long pause settles early instead of crawling.
 * @returns {{start: number, end: number}[]} seconds; each word ends where the next starts
 */
export function estimateWordTimes(words, start, end) {
  if (!words.length) return [];
  const duration = Math.max(0, end - start);
  const usable = Math.min(duration * 0.82, Math.max(0.9, words.length * 0.38));
  const weights = words.map(wordWeight);
  const total = weights.reduce((a, b) => a + b, 0);
  let acc = 0;
  return weights.map((w) => {
    const from = start + (usable * acc) / total;
    acc += w;
    return { start: from, end: start + (usable * acc) / total };
  });
}

/**
 * Index of the one word per line that gets the emphasis, or -1.
 * Prefers long content words, then the last word, then words with ! or ?. Ties go to the later word.
 */
export function pickFocal(words) {
  let best = -1;
  let bestScore = 0;
  words.forEach((word, i) => {
    if (NO_SPACES.test(word)) return;
    const core = coreOf(word);
    const length = (core.match(LETTER) || []).length;
    if (length < 3 || STOPWORDS.has(core)) return;
    let score = length;
    if (i === words.length - 1) score += 2.5;
    if (/[!?]/.test(word)) score += 3;
    if (score >= bestScore) {
      best = i;
      bestScore = score;
    }
  });
  return best;
}

const lineKey = (text) => splitWords(text).map(coreOf).join(' ');

/**
 * Lines that start with a stage punch: the first line after a break, and the first line
 * of a block that repeats earlier words (usually a chorus). Everything else stays calm.
 * @returns {Set<number>} timeline indices
 */
export function punchLines(timeline) {
  const seen = new Set();
  const punches = new Set();
  let previousRepeated = false;
  timeline.forEach((item, i) => {
    if (item.type !== 'line') {
      previousRepeated = false;
      return;
    }
    const before = timeline[i - 1];
    const afterBreak = !before || before.type === 'gap' || item.start - before.sweepEnd > 1.5;
    const key = lineKey(item.text);
    const repeated = seen.has(key);
    if (afterBreak || (repeated && !previousRepeated)) punches.add(i);
    seen.add(key);
    previousRepeated = repeated;
  });
  return punches;
}
