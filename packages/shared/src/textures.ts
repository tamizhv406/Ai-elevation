// Procedural material textures as raw RGBA pixel arrays (no image assets, no canvas API), so both the web
// (THREE.DataTexture in WebGL) and mobile (expo-gl) renderers can use identical textures.

export interface TextureData {
  size: number;
  data: Uint8Array; // RGBA, size*size*4
  repeatMetres: number; // one texture tile covers this many metres
  alpha: boolean; // contains transparency (e.g. jaali perforations)
}

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) % 10000) / 10000;
  };
}

function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace("#", "");
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

const clamp = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : v | 0);

/** Smooth value noise for organic variation. */
function valueNoise(size: number, cells: number, rand: () => number): Float32Array {
  const grid = new Float32Array((cells + 1) * (cells + 1));
  for (let i = 0; i < grid.length; i++) grid[i] = rand();
  for (let i = 0; i <= cells; i++) grid[i * (cells + 1) + cells] = grid[i * (cells + 1)]; // tileable
  for (let j = 0; j <= cells; j++) grid[cells * (cells + 1) + j] = grid[j];
  const out = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const gx = (x / size) * cells;
      const gy = (y / size) * cells;
      const x0 = Math.floor(gx), y0 = Math.floor(gy);
      const fx = gx - x0, fy = gy - y0;
      const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
      const a = grid[y0 * (cells + 1) + x0], b = grid[y0 * (cells + 1) + x0 + 1];
      const c = grid[(y0 + 1) * (cells + 1) + x0], d = grid[(y0 + 1) * (cells + 1) + x0 + 1];
      out[y * size + x] = a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
    }
  }
  return out;
}

type Painter = (x: number, y: number, size: number) => number | [number, number] | null; // brightness delta (-1..1), optional alpha

const PATTERNS: Record<string, { repeat: number; make: (size: number, rand: () => number) => Painter; alpha?: boolean }> = {
  plaster: {
    repeat: 1.5,
    make: (size, rand) => {
      const n1 = valueNoise(size, 8, rand), n2 = valueNoise(size, 48, rand);
      return (x, y) => {
        const idx = y * size + x;
        const micro = (n2[idx] - 0.5) * 0.14;
        const trowel = Math.sin((x + y) * 0.14 + n1[idx] * 5) * 0.025;
        return (n1[idx] - 0.5) * 0.08 + micro + trowel;
      };
    },
  },
  concrete: {
    repeat: 2.4,
    make: (size, rand) => {
      const n1 = valueNoise(size, 6, rand), n2 = valueNoise(size, 48, rand);
      return (x, y) => {
        const board = Math.floor((y / size) * 8);
        let v = (n1[y * size + x] - 0.5) * 0.14 + (n2[y * size + x] - 0.5) * 0.1 + (board % 2 ? 0.025 : -0.025);
        const yMod = y % (size / 8);
        if (yMod < 1.2) v -= 0.18;
        else if (yMod < 2.2) v += 0.05;
        const tx = x % (size / 4), ty = y % (size / 4);
        const dTie = Math.hypot(tx - size / 8, ty - size / 8);
        if (dTie < 2.2) v -= 0.32; // form-tie recess
        else if (dTie < 3.4) v += 0.06;
        return v;
      };
    },
  },
  stone: {
    repeat: 1.8,
    make: (size, rand) => {
      const n = valueNoise(size, 32, rand);
      const fine = valueNoise(size, 64, rand);
      const rows = 6;
      const offsets = Array.from({ length: rows }, () => rand());
      const shades = Array.from({ length: 64 }, () => (rand() - 0.5) * 0.22);
      return (x, y) => {
        const rh = size / rows;
        const r = Math.floor(y / rh);
        const bw = size / 3;
        const xx = (x + offsets[r] * size) % size;
        const c = Math.floor(xx / bw);
        const yIn = y % rh, xIn = xx % bw;
        if (yIn < 2.2 || xIn < 2.2) return -0.42; // crisp recessed mortar joint
        const bevel = yIn < 3.5 || xIn < 3.5 ? 0.06 : 0;
        const idx = y * size + x;
        return shades[(r * 7 + c) % 64] + (n[idx] - 0.5) * 0.12 + (fine[idx] - 0.5) * 0.08 + bevel;
      };
    },
  },
  stacked_stone: {
    repeat: 1.2,
    make: (size, rand) => {
      const strips: { y0: number; h: number; shade: number; off: number }[] = [];
      let y = 0;
      while (y < size) {
        const h = 4 + Math.floor(rand() * 10);
        strips.push({ y0: y, h, shade: (rand() - 0.5) * 0.4, off: rand() * size });
        y += h;
      }
      const n = valueNoise(size, 32, rand);
      return (x, yy) => {
        const s = strips.find((st) => yy >= st.y0 && yy < st.y0 + st.h)!;
        if (yy === s.y0) return -0.45;
        const seg = Math.floor(((x + s.off) % size) / (size / 5));
        return s.shade + (seg % 2 ? 0.05 : -0.05) + (n[yy * size + x] - 0.5) * 0.2;
      };
    },
  },
  marble: {
    repeat: 1.6,
    make: (size, rand) => {
      const n = valueNoise(size, 6, rand), m = valueNoise(size, 20, rand);
      return (x, y) => {
        const v = Math.sin((x / size) * 6.28 * 2 + n[y * size + x] * 10 + m[y * size + x] * 3);
        const vein = Math.pow(1 - Math.abs(v), 12);
        const slab = (x % (size / 2) < 1 || y % (size / 2) < 1) ? -0.15 : 0;
        return -vein * 0.35 + (m[y * size + x] - 0.5) * 0.05 + slab;
      };
    },
  },
  wood: {
    repeat: 1.0,
    make: (size, rand) => {
      const n = valueNoise(size, 12, rand);
      const f = valueNoise(size, 48, rand);
      const planks = 4;
      const shade = Array.from({ length: planks }, () => (rand() - 0.5) * 0.16);
      return (x, y) => {
        const p = Math.floor((y / size) * planks);
        const yIn = y % (size / planks);
        if (yIn < 1.5) return -0.36;
        const idx = y * size + x;
        const grain = Math.sin((y / size) * 110 + n[idx] * 16 + f[idx] * 4) * 0.095;
        return shade[p] + grain + (f[idx] - 0.5) * 0.05;
      };
    },
  },
  wood_slat: {
    repeat: 0.8,
    make: (size, rand) => {
      const n = valueNoise(size, 14, rand);
      return (x, y) => {
        const slat = size / 8;
        const xIn = x % slat;
        if (xIn < slat * 0.2) return -0.62; // deep shadow gap between slats
        if (xIn < slat * 0.26) return 0.09; // chamfer highlight on slat edge
        return Math.sin((x / size) * 135 + n[y * size + x] * 12) * 0.07 + (Math.floor(x / slat) % 2 ? 0.045 : -0.03);
      };
    },
  },
  brick: {
    repeat: 0.9,
    make: (size, rand) => {
      const shades = Array.from({ length: 128 }, () => (rand() - 0.5) * 0.25);
      const n = valueNoise(size, 40, rand);
      return (x, y) => {
        const rows = 12;
        const rh = size / rows;
        const r = Math.floor(y / rh);
        const bw = size / 4;
        const xx = (x + (r % 2) * (bw / 2)) % size;
        if (y % rh < 2 || xx % bw < 2) return 0.35; // light mortar
        return shades[(r * 5 + Math.floor(xx / bw)) % 128] + (n[y * size + x] - 0.5) * 0.12;
      };
    },
  },
  tile: {
    repeat: 0.6,
    make: () => (x, y, size) => (x % (size / 2) < 2 || y % (size / 2) < 2 ? -0.25 : 0),
  },
  roof_tile: {
    repeat: 1.2,
    make: (size, rand) => {
      const shades = Array.from({ length: 64 }, () => (rand() - 0.5) * 0.15);
      return (x, y) => {
        const rows = 6;
        const rh = size / rows;
        const r = Math.floor(y / rh);
        const t = (y % rh) / rh;
        const tw = size / 5;
        const xx = (x + (r % 2) * (tw / 2)) % size;
        const curve = Math.sin(((xx % tw) / tw) * Math.PI) * 0.12;
        return curve - t * 0.25 + shades[(r * 5 + Math.floor(xx / tw)) % 64];
      };
    },
  },
  standing_seam: {
    repeat: 1.5,
    make: (size, rand) => {
      const sheen = valueNoise(size, 24, rand);
      return (x, y) => {
        const p = size / 4;
        const d = x % p;
        const brushed = (sheen[y * size + x] - 0.5) * 0.06;
        return (d < 2 ? 0.28 : d < 4 ? -0.3 : 0) + brushed;
      };
    },
  },
  jaali: {
    repeat: 0.6,
    alpha: true,
    make: () => (x, y, size) => {
      const cell = size / 4;
      const cx = (x % cell) - cell / 2, cy = (y % cell) - cell / 2;
      // Quatrefoil-like perforation.
      const r = Math.hypot(cx, cy);
      const lobe = Math.min(Math.hypot(cx - cell * 0.18, cy), Math.hypot(cx + cell * 0.18, cy), Math.hypot(cx, cy - cell * 0.18), Math.hypot(cx, cy + cell * 0.18));
      const hole = lobe < cell * 0.17 || r < cell * 0.2;
      return hole ? [0, 0] : [-0.02, 1];
    },
  },
};

export const TEXTURE_PATTERNS = Object.keys(PATTERNS);

/** Generate an RGBA texture tinted with `colorHex`. Returns null for "none". */
export function generateTexture(pattern: string, colorHex: string, size = 128, seed = 7): TextureData | null {
  const spec = PATTERNS[pattern];
  if (!spec) return null;
  const rand = rng(seed + pattern.length * 101);
  const paint = spec.make(size, rand);
  const [r, g, b] = hexToRgb(colorHex);
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const res = paint(x, y, size);
      let delta = 0;
      let a = 255;
      if (Array.isArray(res)) {
        delta = res[0];
        a = Math.round(res[1] * 255);
      } else if (typeof res === "number") delta = res;
      const k = 1 + delta;
      const i = (y * size + x) * 4;
      data[i] = clamp(r * k);
      data[i + 1] = clamp(g * k);
      data[i + 2] = clamp(b * k);
      data[i + 3] = a;
    }
  }
  return { size, data, repeatMetres: spec.repeat, alpha: !!spec.alpha };
}
