// Python's random.Random for a string seed, as far as the route game needs it.
//
// Every shared game link names its puzzle by a seed, and those links were made
// when the API ran on Python. Drawing the same numbers it did keeps them
// opening the same puzzle. The generator is the Mersenne Twister (MT19937);
// seeding and choosing follow CPython's Lib/random.py and _randommodule.c.
const SIZE = 624;
const PERIOD = 397;

export class PythonRandom {
  readonly #state = new Uint32Array(SIZE);
  #next = SIZE;

  private constructor(key: Uint32Array) {
    const state = this.#state;
    state[0] = 19650218;
    for (let i = 1; i < SIZE; i++) {
      state[i] = Math.imul(1812433253, state[i - 1] ^ (state[i - 1] >>> 30)) + i;
    }
    let i = 1;
    const wrap = () => {
      if (++i === SIZE) {
        state[0] = state[SIZE - 1];
        i = 1;
      }
    };
    for (let k = 0; k < Math.max(SIZE, key.length); k++) {
      const j = k % key.length;
      state[i] = (state[i] ^ Math.imul(state[i - 1] ^ (state[i - 1] >>> 30), 1664525)) + key[j] + j;
      wrap();
    }
    for (let k = 1; k < SIZE; k++) {
      state[i] = (state[i] ^ Math.imul(state[i - 1] ^ (state[i - 1] >>> 30), 1566083941)) - i;
      wrap();
    }
    state[0] = 0x80000000;
  }

  static async fromSeed(seed: string): Promise<PythonRandom> {
    // Python reads the seed's bytes, followed by their SHA-512, as one big
    // number, and seeds with its 32-bit digits from the lowest up.
    const text = new TextEncoder().encode(seed);
    const hash = new Uint8Array(await crypto.subtle.digest("SHA-512", text));
    const bytes = new Uint8Array([...text, ...hash]).reverse();
    const key = new Uint32Array(Math.ceil(bytes.length / 4));
    bytes.forEach((byte, i) => {
      key[i >> 2] |= byte << (8 * (i % 4));
    });
    return new PythonRandom(key);
  }

  choice<T>(options: readonly T[]): T {
    // As many bits as the count takes, drawn again until they fall below it.
    const unusedBits = Math.clz32(options.length);
    let index: number;
    do {
      index = this.#uint32() >>> unusedBits;
    } while (index >= options.length);
    return options[index];
  }

  #uint32(): number {
    if (this.#next === SIZE) this.#refill();
    let y = this.#state[this.#next++];
    y ^= y >>> 11;
    y ^= (y << 7) & 0x9d2c5680;
    y ^= (y << 15) & 0xefc60000;
    return (y ^ (y >>> 18)) >>> 0;
  }

  #refill() {
    const state = this.#state;
    for (let i = 0; i < SIZE; i++) {
      const y = (state[i] & 0x80000000) | (state[(i + 1) % SIZE] & 0x7fffffff);
      state[i] = state[(i + PERIOD) % SIZE] ^ (y >>> 1) ^ (y & 1 ? 0x9908b0df : 0);
    }
    this.#next = 0;
  }
}
