// Deterministic zero-dependency property-based testing toolkit with shrinking.

export function createRng(seed = Number(process.env.PBT_SEED || 0x20261231)) {
  let state = seed >>> 0;
  return {
    seed: state,
    next() {
      state = (state + 0x6d2b79f5) >>> 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    },
    int(min, max) {
      return min + Math.floor(this.next() * (max - min + 1));
    },
    bool(p = 0.5) {
      return this.next() < p;
    },
    pick(items) {
      return items[this.int(0, items.length - 1)];
    },
  };
}

export function arbInt(min, max) {
  return {
    gen: (rng) => rng.int(min, max),
    shrink(val) {
      const out = [];
      if (val !== 0 && 0 >= min && 0 <= max) out.push(0);
      if (val > min) out.push(Math.floor((val + min) / 2));
      if (val > min + 1) out.push(val - 1);
      return out;
    },
  };
}

export function arbBool() {
  return {
    gen: (rng) => rng.bool(),
    shrink: (val) => (val ? [false] : []),
  };
}

export function arbElement(items) {
  return {
    gen: (rng) => rng.pick(items),
    shrink: (val) => (items[0] !== val ? [items[0]] : []),
  };
}

export function arbOneOf(arbs) {
  return {
    gen: (rng) => rng.pick(arbs).gen(rng),
    shrink: () => [],
  };
}

const DEFAULT_ALPHABET =
  'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_- ';

export function arbString({ min = 0, max = 32, alphabet = DEFAULT_ALPHABET } = {}) {
  const chars = Array.from(alphabet);
  return {
    gen(rng) {
      const len = rng.int(min, max);
      let s = '';
      for (let i = 0; i < len; i += 1) s += rng.pick(chars);
      return s;
    },
    shrink(val) {
      const arr = Array.from(val);
      if (arr.length <= min) return [];
      const half = arr.slice(0, Math.max(min, Math.floor(arr.length / 2))).join('');
      const minusOne = arr.slice(0, arr.length - 1).join('');
      return half === minusOne ? [minusOne] : [half, minusOne];
    },
  };
}

const CAPTION_ALPHABET = [
  ...'abcXYZ0123456789',
  ...'가나다라마바사아자차카타파하ㅇㅎㅋ',
  ...'스토리캡션댓글테스트',
  ' ',
  '\n',
  '"',
  "'",
  '\\',
  '&',
  '=',
  '%',
  '?',
  '#',
  '@',
  '!',
  '+',
  '🎉',
  '🔥',
  '✨',
];

export function arbUnicodeCaption({ min = 1, max = 60 } = {}) {
  return {
    gen(rng) {
      const len = rng.int(min, max);
      let s = '';
      for (let i = 0; i < len; i += 1) s += rng.pick(CAPTION_ALPHABET);
      // Ensure non-whitespace core when min >= 1
      if (min >= 1 && !s.trim()) s = '가' + s;
      return s;
    },
    shrink(val) {
      const arr = Array.from(val);
      if (arr.length <= min) return [];
      const shorter = arr.slice(0, Math.max(min, Math.floor(arr.length / 2))).join('');
      return shorter.trim() || min === 0 ? [shorter] : ['가'];
    },
  };
}

export function arbArray(itemArb, { min = 0, max = 8 } = {}) {
  return {
    gen(rng) {
      const len = rng.int(min, max);
      const out = [];
      for (let i = 0; i < len; i += 1) out.push(itemArb.gen(rng));
      return out;
    },
    shrink(arr) {
      if (arr.length <= min) return [];
      const out = [arr.slice(0, Math.max(min, Math.floor(arr.length / 2)))];
      if (arr.length - 1 >= min) out.push(arr.slice(0, -1));
      return out;
    },
  };
}

export function arbRecord(shape) {
  const keys = Object.keys(shape);
  return {
    gen(rng) {
      const out = {};
      for (const k of keys) out[k] = shape[k].gen(rng);
      return out;
    },
    shrink(obj) {
      const out = [];
      for (const k of keys) {
        if (!shape[k].shrink) continue;
        for (const shrunk of shape[k].shrink(obj[k])) {
          out.push({ ...obj, [k]: shrunk });
        }
      }
      return out;
    },
  };
}

export function arbMediaPk() {
  const digits = '0123456789';
  return {
    gen(rng) {
      const len = rng.int(12, 19);
      let s = String(rng.int(1, 9));
      for (let i = 1; i < len; i += 1) s += digits[rng.int(0, 9)];
      return s;
    },
    shrink: () => [],
  };
}

export function forAll(arb, predicate, { runs = 60, seed } = {}) {
  const rng = createRng(seed);
  for (let i = 0; i < runs; i += 1) {
    const sample = arb.gen(rng);
    try {
      predicate(sample, i);
    } catch (err) {
      let best = sample;
      let bestErr = err;
      if (arb.shrink) {
        for (let step = 0; step < 12; step += 1) {
          let improved = false;
          for (const cand of arb.shrink(best)) {
            try {
              predicate(cand, i);
            } catch (nextErr) {
              best = cand;
              bestErr = nextErr;
              improved = true;
              break;
            }
          }
          if (!improved) break;
        }
      }
      const wrapped = new Error(
        `Property failed after ${i + 1} runs (seed=${rng.seed})\nCounterexample: ${JSON.stringify(
          best
        )}\nCause: ${bestErr?.message || bestErr}`
      );
      wrapped.cause = bestErr;
      throw wrapped;
    }
  }
}

export async function forAllAsync(arb, predicate, { runs = 40, seed } = {}) {
  const rng = createRng(seed);
  for (let i = 0; i < runs; i += 1) {
    const sample = arb.gen(rng);
    try {
      await predicate(sample, i);
    } catch (err) {
      let best = sample;
      let bestErr = err;
      if (arb.shrink) {
        for (let step = 0; step < 8; step += 1) {
          let improved = false;
          for (const cand of arb.shrink(best)) {
            try {
              await predicate(cand, i);
            } catch (nextErr) {
              best = cand;
              bestErr = nextErr;
              improved = true;
              break;
            }
          }
          if (!improved) break;
        }
      }
      const wrapped = new Error(
        `Async property failed after ${i + 1} runs (seed=${rng.seed})\nCounterexample: ${JSON.stringify(
          best
        )}\nCause: ${bestErr?.message || bestErr}`
      );
      wrapped.cause = bestErr;
      throw wrapped;
    }
  }
}
