// Draws the network as farmland. Every miner has a plot, as wide as their part
// of the payout window. In front of it stand the newest blocks, as round bales.
//
// Crop, bales and stubble are painted once and then only moved, which costs
// far less than drawing each stalk again.

/** A number from 0 to 1 that is always the same for the same `n` and `salt`. */
export const chance = (n: number, salt: number) => {
  let h = Math.imul(n ^ (salt * 0x9e3779b1), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

type Rgb = [number, number, number];
const hex = (text: string): Rgb =>
  [1, 3, 5].map((i) => Number.parseInt(text.slice(i, i + 2), 16)) as Rgb;
const blend = (a: Rgb, b: Rgb, t: number): Rgb =>
  [0, 1, 2].map((i) => (a[i] ?? 0) + ((b[i] ?? 0) - (a[i] ?? 0)) * t) as Rgb;
const css = (c: Rgb, alpha = 1) => `rgb(${c.map(Math.round).join(" ")} / ${alpha})`;

const YOU = hex("#e0aa32");
/** A miner with more than half. */
const TOO_LARGE = hex("#b4492e");
const OTHERS = [
  "#7d9450",
  "#9aa365",
  "#638a55",
  "#a9aa78",
  "#74966a",
  "#8c9a58",
  "#86987a",
].map(hex);
/** `over` is the miner with more than half of the window, if any: it turns red. */
const toneOf = (miner: number, over: number | null) =>
  miner === over
    ? TOO_LARGE
    : miner === 0
      ? YOU
      : (OTHERS[(miner - 1) % OTHERS.length] as Rgb);
export const cssOf = (miner: number, over: number | null = null) =>
  css(toneOf(miner, over));

// Hour, top of the sky, foot of the sky, the light on the land.
const SKY: [number, Rgb, Rgb, Rgb][] = [
  [0, hex("#070c16"), hex("#1b2838"), hex("#7386b8")],
  [5, hex("#0f1a2b"), hex("#3a4455"), hex("#7d89ae")],
  [6.7, hex("#3b5475"), hex("#eda56c"), hex("#e0a78c")],
  [8.6, hex("#5d93bb"), hex("#dbe5e2"), hex("#fff3dc")],
  [14.6, hex("#5a90b8"), hex("#e2e6dc"), hex("#fff0d2")],
  [16.4, hex("#41587a"), hex("#eda24f"), hex("#f2b076")],
  [17.8, hex("#141f33"), hex("#5a4a52"), hex("#8d84a6")],
  [19.5, hex("#070c16"), hex("#1b2838"), hex("#7386b8")],
  [24, hex("#070c16"), hex("#1b2838"), hex("#7386b8")],
];
function skyAt(hour: number) {
  const next = Math.max(
    1,
    SKY.findIndex(([at]) => at > hour),
  );
  const a = SKY[next - 1] as (typeof SKY)[number];
  const b = SKY[next] as (typeof SKY)[number];
  const t = (hour - a[0]) / (b[0] - a[0]);
  return {
    top: blend(a[1], b[1], t),
    foot: blend(a[2], b[2], t),
    light: blend(a[3], b[3], t),
  };
}

// ---- What is painted once ----

function paint(
  width: number,
  height: number,
  how: (g: CanvasRenderingContext2D) => void,
) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const g = canvas.getContext("2d");
  if (g) how(g);
  return canvas;
}

const TILE = 1024;
const SIZES = [132, 66, 30] as const;

/** A stretch of standing crop. Left and right edge fit together. */
function paintCrop(tone: Rgb, high: number): HTMLCanvasElement {
  return paint(TILE, high, (g) => {
    const k = high / 132;
    g.lineCap = "round";
    const stalks = Math.round(430 / Math.max(0.42, k));
    for (let i = 0; i < stalks; i += 1) {
      const late = i / stalks;
      const x0 = chance(i, 61) * TILE;
      const tall = high * (0.66 + chance(i, 62) * 0.24 + late * 0.04);
      const lean = (chance(i, 63) - 0.35) * 15 * k;
      const colour = blend(
        blend(tone, [40, 44, 20], 0.34 * (1 - late)),
        [255, 246, 214],
        chance(i, 64) * 0.3 * late,
      );
      for (const x of [x0, x0 - TILE, x0 + TILE]) {
        if (x < -30 || x > TILE + 30) continue;
        const tipX = x + lean;
        const tipY = high - tall;
        g.strokeStyle = css(blend(colour, [60, 66, 30], 0.3));
        g.lineWidth = Math.max(0.7, 1.5 * k);
        g.beginPath();
        g.moveTo(x, high);
        g.quadraticCurveTo(x, high - tall * 0.55, tipX, tipY);
        if (i % 3 === 0) {
          const side = i % 2 ? 1 : -1;
          g.moveTo(x, high - tall * 0.4);
          g.quadraticCurveTo(
            x + side * 7 * k,
            high - tall * 0.66,
            x + side * 15 * k,
            high - tall * 0.5,
          );
        }
        g.stroke();
        // The ear hangs over a little: grains in pairs, and fine hairs.
        const turn = 0.35 + lean * 0.02;
        const long = (17 + chance(i, 65) * 6) * k;
        g.strokeStyle = css(colour);
        if (k < 0.4) {
          g.lineWidth = 2.6 * k + 0.6;
          g.beginPath();
          g.moveTo(tipX, tipY);
          g.lineTo(tipX + Math.sin(turn) * long, tipY - Math.cos(turn) * long);
          g.stroke();
          continue;
        }
        g.fillStyle = css(colour);
        for (let grain = 0; grain < 6; grain += 1) {
          const at = (grain / 6) * long;
          const gx = tipX + Math.sin(turn) * at;
          const gy = tipY - Math.cos(turn) * at;
          for (const side of [-1, 1]) {
            g.beginPath();
            g.ellipse(
              gx + side * 1.7 * k,
              gy,
              1.5 * k,
              3 * k,
              turn + side * 0.45,
              0,
              6.3,
            );
            g.fill();
          }
        }
        g.strokeStyle = css(blend(colour, [255, 250, 225], 0.35), 0.6);
        g.lineWidth = 0.6 * k;
        g.beginPath();
        for (let hair = 0; hair < 4; hair += 1) {
          const at = long * (0.4 + hair * 0.2);
          const way = turn + (hair % 2 ? 0.28 : -0.28);
          const hx = tipX + Math.sin(turn) * at;
          const hy = tipY - Math.cos(turn) * at;
          g.moveTo(hx, hy);
          g.lineTo(hx + Math.sin(way) * 13 * k, hy - Math.cos(way) * 13 * k);
        }
        g.stroke();
      }
    }
    // Deeper in the crop it is darker.
    const deep = g.createLinearGradient(0, high * 0.25, 0, high);
    deep.addColorStop(0, "rgb(24 26 10 / 0)");
    deep.addColorStop(0.55, "rgb(24 26 10 / .5)");
    deep.addColorStop(1, "rgb(20 20 8 / .85)");
    g.globalCompositeOperation = "source-atop";
    g.fillStyle = deep;
    g.fillRect(0, 0, TILE, high);
  });
}
const crops = new Map<string, HTMLCanvasElement>();
/** How far the wind may move a row, beyond each side. */
const PAD = 16;
const strips = new Map<string, HTMLCanvasElement>();
let stripsOf = "";
const ratioOf = (g: CanvasRenderingContext2D) => g.getTransform().a || 1;

/** A row of crop across the whole field, at the screen's own pixels. */
function stripOf(row: number, tone: Rgb, tall: number, W: number, ratio: number) {
  const all = `${W} ${ratio}`;
  if (all !== stripsOf || strips.size > 600) {
    strips.clear();
    stripsOf = all;
  }
  const name = `${row} ${tone.join()} ${tall.toFixed(2)}`;
  let strip = strips.get(name);
  if (strip) return strip;
  const tile = cropOf(tone, tall);
  const scale = tall / tile.height;
  const width = Math.ceil((W + 2 * PAD) * ratio);
  const height = Math.ceil(tall * ratio);
  strip = paint(width, height, (s) => {
    s.scale(ratio, ratio);
    let source = (chance(row, 141) * TILE - PAD / scale) % TILE;
    if (source < 0) source += TILE;
    let x = 0;
    while (x < W + 2 * PAD) {
      const take = Math.min(TILE - source, (W + 2 * PAD - x) / scale);
      s.drawImage(tile, source, 0, take, tile.height, x, 0, take * scale + 0.5, tall);
      x += take * scale;
      source = 0;
    }
  });
  strips.set(name, strip);
  return strip;
}

function cropOf(tone: Rgb, high: number) {
  const size = SIZES.findLast((size) => size >= high * 0.8) ?? SIZES[0];
  const name = `${tone.join()} ${size}`;
  let tile = crops.get(name);
  if (!tile) {
    tile = paintCrop(tone, size);
    crops.set(name, tile);
  }
  return tile;
}

const BALE = 260;
/** The flat end of a round bale: straw wound in a spiral. */
const baleFace = () =>
  paint(BALE, BALE, (g) => {
    const R = BALE / 2 - 8;
    g.translate(BALE / 2, BALE / 2);
    g.fillStyle = "#a98747";
    g.beginPath();
    g.arc(0, 0, R, 0, 6.3);
    g.fill();
    g.save();
    g.clip();
    for (let i = 0; i < 5200; i += 1) {
      const r = R * Math.sqrt(chance(i, 71)) * 1.02;
      const a = chance(i, 72) * 6.283;
      const long = 0.06 + (chance(i, 73) * 13) / (r + 14);
      const turn = ((r / R) * 9 + a / 6.283) % 1;
      const shade = 0.5 + 0.5 * Math.sin(turn * 6.283);
      const tone = blend(
        blend([92, 66, 28], [226, 192, 116], 0.2 + shade * 0.55),
        [255, 238, 188],
        chance(i, 74) ** 4 * 0.9,
      );
      g.strokeStyle = css(tone, 0.75);
      g.lineWidth = 0.8 + chance(i, 75) * 1.5;
      g.beginPath();
      g.arc((chance(i, 76) - 0.5) * 7, (chance(i, 77) - 0.5) * 7, r, a, a + long);
      g.stroke();
    }
    const core = g.createRadialGradient(0, 0, 0, 0, 0, R * 0.22);
    core.addColorStop(0, "rgb(50 32 10 / .7)");
    core.addColorStop(1, "rgb(50 32 10 / 0)");
    g.fillStyle = core;
    g.fillRect(-R, -R, 2 * R, 2 * R);
    const rim = g.createRadialGradient(0, 0, R * 0.8, 0, 0, R);
    rim.addColorStop(0, "rgb(50 32 10 / 0)");
    rim.addColorStop(1, "rgb(50 32 10 / .5)");
    g.fillStyle = rim;
    g.fillRect(-R, -R, 2 * R, 2 * R);
    g.restore();
    // Loose ends.
    for (let i = 0; i < 130; i += 1) {
      const a = chance(i, 78) * 6.283;
      const out = R + chance(i, 79) * 6;
      g.strokeStyle = css(blend([140, 108, 52], [236, 208, 140], chance(i, 80)), 0.8);
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(Math.cos(a) * (R - 5), Math.sin(a) * (R - 5));
      g.lineTo(Math.cos(a + 0.05) * out, Math.sin(a + 0.05) * out);
      g.stroke();
    }
  });
/** Its round side, which runs back to the right. */
const baleSide = () =>
  paint(BALE * 1.4, BALE, (g) => {
    const R = BALE / 2 - 8;
    const back = R * 0.62;
    const rise = R * 0.1;
    const wraps = 110;
    for (let i = wraps; i >= 0; i -= 1) {
      const t = i / wraps;
      const tone = blend(
        blend([120, 92, 44], [222, 188, 112], chance(i, 81)),
        [80, 58, 26],
        t * 0.25,
      );
      g.fillStyle = css(tone);
      g.beginPath();
      g.arc(BALE / 2 + back * t, BALE / 2 - rise * t, R * (1 - t * 0.05), 0, 6.3);
      g.fill();
    }
    g.globalCompositeOperation = "source-atop";
    for (let i = 0; i < 900; i += 1) {
      const t = chance(i, 82);
      const a = -1.6 + chance(i, 83) * 3.1;
      const r = R * (1 - t * 0.05);
      g.strokeStyle = css(blend([88, 62, 26], [246, 220, 156], chance(i, 84)), 0.5);
      g.lineWidth = 0.7 + chance(i, 85);
      g.beginPath();
      g.arc(
        BALE / 2 + back * t,
        BALE / 2 - rise * t,
        r - 1,
        a,
        a + 0.1 + chance(i, 86) * 0.22,
      );
      g.stroke();
    }
    const down = g.createLinearGradient(0, 0, 0, BALE);
    down.addColorStop(0, "rgb(255 244 210 / .28)");
    down.addColorStop(0.3, "rgb(60 40 12 / .05)");
    down.addColorStop(1, "rgb(40 26 8 / .75)");
    g.fillStyle = down;
    g.fillRect(0, 0, BALE * 1.4, BALE);
  });

/** Mown ground: short stubble in rows, and some straw left lying. */
const stubble = () =>
  paint(1400, 220, (g) => {
    const soil = g.createLinearGradient(0, 0, 0, 220);
    soil.addColorStop(0, "#77633a");
    soil.addColorStop(0.3, "#92794a");
    soil.addColorStop(1, "#6d5730");
    g.fillStyle = soil;
    g.fillRect(0, 0, 1400, 220);
    for (let i = 0; i < 9000; i += 1) {
      const t = chance(i, 91) ** 0.8;
      const y = Math.floor(t * 15) * (220 / 15) + chance(i, 92) * 5;
      const k = 0.35 + (y / 220) * 1.1;
      const x = chance(i, 93) * 1400;
      g.strokeStyle = css(blend([96, 74, 36], [224, 196, 126], chance(i, 94)), 0.6);
      g.lineWidth = 0.6 + k * 0.7;
      g.beginPath();
      if (i % 9 === 0) {
        const a = (chance(i, 95) - 0.5) * 0.8;
        g.moveTo(x, y);
        g.lineTo(x + Math.cos(a) * 20 * k, y + Math.sin(a) * 9 * k);
      } else {
        g.moveTo(x, y);
        g.lineTo(x + (chance(i, 95) - 0.5) * 3, y - (4 + chance(i, 96) * 6) * k);
      }
      g.stroke();
    }
  });

const cloud = (salt: number) =>
  paint(480, 200, (g) => {
    const puffs: [number, number, number][] = [];
    for (let heap = 0; heap < 5; heap += 1) {
      const x = 90 + heap * 75 + (chance(heap, salt) - 0.5) * 40;
      const high = 22 + chance(heap, salt + 1) * 46 * (1 - Math.abs(heap - 2) * 0.22);
      for (let i = 0; i < 26; i += 1) {
        const a = chance(i + heap * 40, salt + 2) * 3.14;
        const far = chance(i + heap * 40, salt + 3) ** 0.6;
        puffs.push([
          x + Math.cos(a) * far * 52,
          150 - Math.sin(a) * far * high,
          12 + (1 - far) * 22,
        ]);
      }
    }
    // Grey below first, then white above it.
    for (const [drop, tone, alpha] of [
      [5, "196 206 214", 0.2],
      [0, "255 255 255", 0.24],
    ] as const) {
      for (const [x, y, size] of puffs) {
        const puff = g.createRadialGradient(x, y + drop, 0, x, y + drop, size);
        puff.addColorStop(0, `rgb(${tone} / ${alpha})`);
        puff.addColorStop(0.6, `rgb(${tone} / ${alpha * 0.6})`);
        puff.addColorStop(1, `rgb(${tone} / 0)`);
        g.fillStyle = puff;
        g.fillRect(x - size, y + drop - size, 2 * size, 2 * size);
      }
    }
  });

const scarecrow = () =>
  paint(400, 560, (g) => {
    g.lineCap = "round";
    g.lineJoin = "round";
    const wood = (x1: number, y1: number, x2: number, y2: number, wide: number) => {
      g.strokeStyle = "#4b3a24";
      g.lineWidth = wide;
      g.beginPath();
      g.moveTo(x1, y1);
      g.lineTo(x2, y2);
      g.stroke();
      g.strokeStyle = "rgb(150 120 80 / .5)";
      g.lineWidth = wide * 0.25;
      g.stroke();
    };
    wood(200, 150, 200, 556, 15);
    wood(34, 206, 366, 198, 12);
    const tuft = (x: number, y: number, way: number, count: number, long: number) => {
      for (let i = 0; i < count; i += 1) {
        const a = way + (chance(i + x, 101) - 0.5) * 1.2;
        const far = long * (0.6 + chance(i + y, 102) * 0.5);
        g.strokeStyle = css(blend([150, 112, 46], [238, 204, 120], chance(i, 103)));
        g.lineWidth = 2.4;
        g.beginPath();
        g.moveTo(x, y);
        g.lineTo(x + Math.cos(a) * far, y + Math.sin(a) * far);
        g.stroke();
      }
    };
    tuft(46, 214, 2.7, 16, 46);
    tuft(354, 208, 0.45, 16, 46);
    for (let x = 138; x <= 262; x += 14) tuft(x, 420, 1.57, 6, 40);
    const coat = new Path2D(
      "M148 182 L52 190 L46 236 L136 246 L128 330 L116 424 L140 414 L156 430 L176 416 L200 432 L222 416 L244 430 L262 414 L286 424 L272 330 L264 244 L354 230 L350 184 L252 180 L200 190 Z",
    );
    const cloth = g.createLinearGradient(60, 180, 330, 430);
    cloth.addColorStop(0, "#5d6f78");
    cloth.addColorStop(0.5, "#44545d");
    cloth.addColorStop(1, "#2d3940");
    g.fillStyle = cloth;
    g.fill(coat);
    g.save();
    g.clip(coat);
    g.strokeStyle = "rgb(16 22 26 / .4)";
    g.lineWidth = 5;
    for (const line of [
      "M200 190 L202 430",
      "M148 182 C150 220 140 240 136 250",
      "M252 180 C250 220 260 236 264 248",
      "M160 280 C156 330 150 380 146 420",
      "M240 290 C246 340 250 380 256 420",
    ])
      g.stroke(new Path2D(line));
    g.fillStyle = "#8a5a3a";
    g.fillRect(214, 318, 34, 36);
    g.restore();
    g.strokeStyle = "#e0c590";
    g.lineWidth = 2;
    g.setLineDash([5, 4]);
    g.strokeRect(217, 321, 28, 30);
    g.setLineDash([]);
    g.fillStyle = "#b4492e";
    g.fill(
      new Path2D("M160 174 C180 194 222 194 242 172 L248 190 C224 212 178 212 154 192 Z"),
    );
    // The head is a gauge, and stands at nothing.
    tuft(164, 168, 2.4, 8, 22);
    tuft(238, 166, 0.8, 8, 22);
    const sack = g.createRadialGradient(184, 106, 6, 200, 122, 58);
    sack.addColorStop(0, "#f3e6c4");
    sack.addColorStop(1, "#c7ad78");
    g.fillStyle = sack;
    g.strokeStyle = "#e3b23c";
    g.lineWidth = 12;
    g.beginPath();
    g.arc(200, 124, 47, 0, 6.3);
    g.fill();
    g.stroke();
    g.fillStyle = "#2c2a20";
    g.font = '700 30px "Libre Franklin", Arial, sans-serif';
    g.textAlign = "center";
    g.fillText("0%", 200, 139);
    const hat = new Path2D(
      "M98 92 C140 74 262 72 304 88 C300 98 280 100 262 98 L244 26 C232 12 172 12 160 28 L140 100 C122 102 104 100 98 92 Z",
    );
    const felt = g.createLinearGradient(110, 10, 290, 100);
    felt.addColorStop(0, "#8d6d42");
    felt.addColorStop(1, "#4d381f");
    g.fillStyle = felt;
    g.fill(hat);
    g.fillStyle = "#2f2415";
    g.fill(new Path2D("M147 74 C180 64 226 64 255 72 L259 88 C226 78 178 80 143 90 Z"));
  });

type Painted = {
  face: HTMLCanvasElement;
  side: HTMLCanvasElement;
  ground: HTMLCanvasElement;
  clouds: HTMLCanvasElement[];
  crow: HTMLCanvasElement;
};
let painted: Painted | undefined;
const all = () =>
  (painted ??= {
    face: baleFace(),
    side: baleSide(),
    ground: stubble(),
    clouds: [cloud(111), cloud(121), cloud(131)],
    crow: scarecrow(),
  });

// ---- The scene ----

export type Plot = { miner: number; from: number; to: number };
export type Spark = { miner: number; place: number; age: number };
export type Scene = {
  /** The newest share shown. */
  at: number;
  /** Its time, in Unix seconds, for the light of that hour. */
  time: number;
  /** Whether this wallet found the block at this height. */
  yours: (block: number) => boolean;
  /** The share height of the block at this height, once it is known. */
  shareOf: (block: number) => number | undefined;
  /** Seconds, for the wind. */
  now: number;
  plots: Plot[];
  /** The block at the right, which can be between two while they roll. */
  roll: number;
  /** Seconds since a block came, for the light that runs over the land. */
  wave: number | null;
  sparks: Spark[];
  picked: { miner: number } | { block: number } | null;
  /** The miner with more than half of the window, if any. */
  over: number | null;
  still: boolean;
  /** How long the scarecrow's head has been held, from 0 to 1. */
  held: number;
  /** Whether a bird sits on his arm: 0 is away, 1 is there. */
  bird: number;
};

const ROWS = 40;
const HALF = 21;
/** How high the horizon and the front edge of the crop are. */
const FAR = 0.37;
const FRONT = 0.795;
const widthAt = (u: number) => 0.86 + 0.2 * u;
const xAt = (part: number, u: number, W: number) => W / 2 + (part - 0.5) * W * widthAt(u);
const GAP = 0.142;
export const baleX = (block: number, roll: number, W: number, H: number) =>
  W - H * 0.19 - (roll - block) * Math.max(H * 0.232, W * GAP);

/** What is at a point: a block, a miner's plot, or nothing. */
export function find(x: number, y: number, W: number, H: number, scene: Scene) {
  if (y > H * (FRONT - 0.02)) {
    for (
      let block = Math.floor(scene.roll) + 1;
      block > scene.roll - 12 && block > 0;
      block -= 1
    ) {
      if (Math.hypot(x - baleX(block, scene.roll, W, H), y - H * 0.87) < H * 0.1)
        return { block };
    }
    return null;
  }
  const u = (y / H - FAR) / (FRONT - FAR);
  if (u < -0.05) return null;
  const part = (x - W / 2) / (W * widthAt(Math.max(0, u + 0.06))) + 0.5;
  const plot = scene.plots.find(({ from, to }) => part >= from && part < to);
  return plot ? { miner: plot.miner } : null;
}

const CROW_ROW = 24;
function crowAt(W: number, H: number, { held, now }: Pick<Scene, "held" | "now">) {
  const u = (CROW_ROW / (ROWS - 1)) ** 1.75;
  const foot = H * (FAR + 0.035 + (FRONT - FAR - 0.023) * u);
  const high = H * 0.37;
  // He shivers while his head is held.
  const shiver = held > 0.45 ? Math.sin(now * 70) * 1.3 : 0;
  return { x: W * 0.775 - high * 0.36 + shiver, top: foot - high * 0.94, high };
}
/** Whether a point is on the scarecrow's head. */
export function onHead(x: number, y: number, W: number, H: number) {
  const { x: left, top, high } = crowAt(W, H, { held: 0, now: 0 });
  return Math.hypot(x - left - high * 0.357, y - top - high * 0.19) < high * 0.17;
}

/** The ring of his head as it fills, and the bird on his arm. */
function drawHead(
  g: CanvasRenderingContext2D,
  W: number,
  H: number,
  scene: Scene,
  light: Rgb,
) {
  const { x, top, high } = crowAt(W, H, scene);
  const k = high / 560;
  if (scene.held > 0) {
    const cx = x + 200 * k;
    const cy = top + 124 * k;
    g.strokeStyle = "#20241f";
    g.lineWidth = 12 * k;
    g.beginPath();
    // The brim hides the top, so the ring begins and ends under it.
    g.arc(cx, cy, 47 * k, -0.62, -0.62 + (3.14 + 1.24) * scene.held);
    g.stroke();
    if (scene.held > 0.45) {
      g.fillStyle = "#dfca99";
      g.fillRect(cx - 31 * k, cy - 14 * k, 62 * k, 36 * k);
      g.fillStyle = "#2c2a20";
      g.font = `700 ${38 * k}px "Libre Franklin", Arial, sans-serif`;
      g.textAlign = "center";
      g.fillText("?", cx, cy + 17 * k);
    }
  }
  if (scene.bird > 0) {
    const away = (1 - scene.bird) ** 2;
    g.save();
    g.translate(x + (300 + away * 420) * k, top + (199 - away * 380) * k);
    g.scale(2.1 * k, 2.1 * k);
    g.globalAlpha = Math.min(1, scene.bird * 2);
    g.fillStyle = css(blend([18, 22, 24], light, 0.05));
    if (away > 0.02 && !scene.still) {
      const flap = Math.sin(scene.now * 22) * 9;
      g.beginPath();
      g.moveTo(-16, -8 - flap);
      g.quadraticCurveTo(-4, -10, 0, -6);
      g.quadraticCurveTo(6, -10, 17, -8 - flap);
      g.quadraticCurveTo(4, -2, 0, 0);
      g.quadraticCurveTo(-4, -2, -16, -8 - flap);
      g.fill();
    } else {
      g.translate(-160, -116);
      g.fill(BIRD);
      g.strokeStyle = g.fillStyle;
      g.lineWidth = 1.6;
      g.stroke(LEGS);
    }
    g.restore();
  }
}
const BIRD = new Path2D(
  "M150 112c-3-9 3-15 10-15 2-5 9-5 10 0l5 2-5 2c0 7-5 12-12 12l-14 6z",
);
const LEGS = new Path2D("M158 112v5M162 112v5");

/** The sky and the far crop, or the near crop and what stands before it. */
export function draw(
  g: CanvasRenderingContext2D,
  W: number,
  H: number,
  scene: Scene,
  part: "back" | "front",
) {
  const { now, still } = scene;
  const { ground, crow } = all();
  const date = new Date(scene.time * 1000);
  const hour = date.getHours() + date.getMinutes() / 60;
  const sky = skyAt(hour);
  const far = H * FAR;
  const front = H * FRONT;
  const night = Math.max(0, 1 - (sky.light[0] - 115) / 100);
  if (part === "back") {
    drawSky(g, W, far, sky, hour, night, now, still);
    g.fillStyle = "#6f7442";
    g.fillRect(0, far, W, H - far);
    g.drawImage(ground, 0, 0, 1400, 220, 0, front - H * 0.03, W, H - front + H * 0.03);
  }
  const first = part === "back" ? 0 : HALF;
  const end = part === "back" ? HALF : ROWS;
  for (let row = first; row < end; row += 1) {
    const u = (row / (ROWS - 1)) ** 1.75;
    // The far row reaches up to the horizon and not over it.
    const foot = far + H * 0.035 + (front - far - H * 0.023) * u;
    const tall = H * (0.035 + 0.125 * u);
    const sway = still
      ? 0
      : Math.sin(now * 1.05 + row * 0.42) * tall * 0.045 +
        Math.sin(now * 2.3 + row * 1.7) * tall * 0.012;
    for (const { miner, from, to } of scene.plots) {
      const x0 = xAt(from, u, W) + 1 + u * 1.5;
      const x1 = xAt(to, u, W) - 1 - u * 1.5;
      if (x1 - x0 < 1) continue;
      if (part === "front") {
        // A row is the same stretch of crop whatever the plots: it is painted
        // once, and the wind only moves it.
        const strip = stripOf(row, toneOf(miner, scene.over), tall, W, ratioOf(g));
        const from = Math.max(0, x0);
        const width = Math.min(W, x1) - from;
        if (width <= 0) continue;
        const ratio = strip.width / (W + 2 * PAD);
        g.drawImage(
          strip,
          Math.round((from + PAD) * ratio),
          0,
          Math.round(width * ratio),
          strip.height,
          Math.round((from + sway) * ratio) / ratio,
          Math.round((foot - tall) * ratio) / ratio,
          Math.round(width * ratio) / ratio,
          strip.height / ratio,
        );
        continue;
      }
      const tile = cropOf(toneOf(miner, scene.over), tall);
      const scale = tall / tile.height;
      // Each row begins elsewhere in the painted stretch, so that none repeat.
      let source = (chance(row, 141) * TILE + x0 / scale) % TILE;
      if (source < 0) source += TILE;
      let x = x0;
      while (x < x1) {
        const take = Math.min(TILE - source, (x1 - x) / scale);
        g.drawImage(
          tile,
          source,
          0,
          take,
          tile.height,
          x + sway,
          foot - tall,
          take * scale + 0.5,
          tall,
        );
        x += take * scale;
        source = 0;
      }
    }
    if (row === CROW_ROW) {
      const { x, top, high } = crowAt(W, H, scene);
      // The light below is laid over the land later, so only the part that
      // stands against the sky is coloured here.
      const cut = Math.max(0, Math.min(560, ((far - top) / high) * 560));
      g.drawImage(
        inLight(crow, sky.light),
        0,
        0,
        400,
        cut,
        x,
        top,
        high * 0.714,
        (cut / 560) * high,
      );
      g.drawImage(
        crow,
        0,
        cut,
        400,
        560 - cut,
        x,
        top + (cut / 560) * high,
        high * 0.714,
        (1 - cut / 560) * high,
      );
    }
  }
  // Haze over what is far, and the light of the hour over all of it.
  if (part === "back") {
    const haze = g.createLinearGradient(0, far, 0, far + H * 0.085);
    haze.addColorStop(0, css(sky.foot, 0.42 * (1 - night * 0.6)));
    haze.addColorStop(1, css(sky.foot, 0));
    g.fillStyle = haze;
    g.fillRect(0, far, W, H * 0.085);
    return;
  }
  const shade = g.createLinearGradient(0, front - H * 0.05, 0, front + H * 0.045);
  shade.addColorStop(0, "rgb(22 18 6 / 0)");
  shade.addColorStop(0.62, "rgb(22 18 6 / .72)");
  shade.addColorStop(1, "rgb(22 18 6 / 0)");
  g.fillStyle = shade;
  g.fillRect(0, front - H * 0.05, W, H * 0.095);
  g.globalCompositeOperation = "multiply";
  g.fillStyle = css(sky.light);
  g.fillRect(0, far, W, H - far);
  g.globalCompositeOperation = "source-over";
  drawWind(g, W, H, scene, night);
  drawSparks(g, W, H, scene);
  drawHead(g, W, H, scene, sky.light);
  drawBalesKept(g, W, H, scene, sky.light);
  drawSigns(g, W, H, scene, night);
}

let lit: { key: string; canvas: HTMLCanvasElement } | undefined;
/** A picture in the light of the hour. */
function inLight(picture: HTMLCanvasElement, light: Rgb) {
  const key = light.map((part) => Math.round(part / 6)).join();
  if (lit?.key !== key) {
    const canvas = paint(picture.width, picture.height, (g) => {
      g.drawImage(picture, 0, 0);
      g.globalCompositeOperation = "multiply";
      g.fillStyle = css(light);
      g.fillRect(0, 0, picture.width, picture.height);
      g.globalCompositeOperation = "destination-in";
      g.drawImage(picture, 0, 0);
    });
    lit = { key, canvas };
  }
  return lit.canvas;
}

function drawSky(
  g: CanvasRenderingContext2D,
  W: number,
  far: number,
  sky: ReturnType<typeof skyAt>,
  hour: number,
  night: number,
  now: number,
  still: boolean,
) {
  const air = g.createLinearGradient(0, 0, 0, far);
  air.addColorStop(0, css(sky.top));
  air.addColorStop(0.55, css(blend(sky.top, sky.foot, 0.45)));
  air.addColorStop(1, css(sky.foot));
  g.fillStyle = air;
  g.fillRect(0, 0, W, far + 2);
  if (night > 0.1) {
    for (let i = 0; i < 130; i += 1) {
      g.fillStyle = css([236, 240, 250], night * (0.25 + chance(i, 24) * 0.7));
      const size = 0.7 + chance(i, 23) ** 3 * 1.7;
      g.fillRect(chance(i, 21) * W, chance(i, 22) * far * 0.85, size, size);
    }
  }
  const day = hour > 6.5 && hour < 17;
  const way = day ? (hour - 6.5) / 10.5 : ((hour + 24 - 17) % 24) / 13.5;
  const x = W * (0.1 + way * 0.8);
  const y = far * (0.98 - Math.sin(way * Math.PI) * 0.72);
  const glow = g.createRadialGradient(x, y, 0, x, y, day ? far * 0.85 : far * 0.3);
  glow.addColorStop(0, day ? "rgb(255 244 208 / .95)" : "rgb(220 228 244 / .5)");
  glow.addColorStop(
    day ? 0.05 : 0.12,
    day ? "rgb(255 240 200 / .5)" : "rgb(200 212 236 / .16)",
  );
  glow.addColorStop(1, "rgb(255 236 190 / 0)");
  g.fillStyle = glow;
  g.fillRect(0, 0, W, far);
  g.fillStyle = day ? "#fff6d8" : "#e6eaf2";
  g.beginPath();
  g.arc(x, y, far * 0.042, 0, 6.3);
  g.fill();
  const { clouds } = all();
  g.globalAlpha = 0.75 * (1 - night * 0.85);
  for (let i = 0; i < 5; i += 1) {
    const image = clouds[i % clouds.length] as HTMLCanvasElement;
    const wide = W * (0.15 + chance(i, 54) * 0.14);
    const drift = still ? 0 : now * 0.0009 * (1 + chance(i, 52));
    const cx = (((chance(i, 51) + i * 0.27 + drift) % 1.5) - 0.3) * W;
    g.drawImage(image, cx, far * (0.02 + chance(i, 53) * 0.42), wide, wide * 0.36);
  }
  g.globalAlpha = 1;
  // Hills, then a line of trees.
  for (const [away, high, salt] of [
    [0.74, 0.17, 1],
    [0.52, 0.1, 2],
  ] as const) {
    g.fillStyle = css(
      blend(
        blend([6, 10, 16], [64, 88, 72], 1 - night * 0.8),
        sky.foot,
        away * (1 - night * 0.45),
      ),
    );
    g.beginPath();
    g.moveTo(0, far + 2);
    for (let px = 0; px <= W + 10; px += 10) {
      const t = (px / W) * 5 + salt * 9;
      g.lineTo(
        px,
        far - far * high * (0.55 + 0.3 * Math.sin(t) + 0.15 * Math.sin(t * 2.3 + 1)),
      );
    }
    g.lineTo(W, far + 2);
    g.fill();
  }
  g.fillStyle = css(
    blend(blend([5, 8, 10], [48, 70, 46], 1 - night * 0.85), sky.foot, 0.2 * (1 - night)),
  );
  g.beginPath();
  for (let i = 0; i < 260; i += 1) {
    const px = (i / 260) * W;
    const size =
      far * (0.012 + chance(Math.floor(i / 5), 57) ** 2 * 0.032 + chance(i, 58) * 0.01);
    g.moveTo(px + size * 1.3, far);
    g.ellipse(px, far - size * 0.6, size * 1.3, size, 0, 0, 6.3);
  }
  g.fill();
}

/** Gusts that brighten the crop as they pass, and the light of a new block. */
function drawWind(
  g: CanvasRenderingContext2D,
  W: number,
  H: number,
  scene: Scene,
  night: number,
) {
  g.save();
  g.beginPath();
  g.moveTo(xAt(0, 0, W), H * FAR);
  g.lineTo(xAt(1, 0, W), H * FAR);
  g.lineTo(xAt(1, 1, W), H * FRONT);
  g.lineTo(xAt(0, 1, W), H * FRONT);
  g.clip();
  if (!scene.still) {
    g.globalCompositeOperation = "soft-light";
    for (let i = 0; i < 2; i += 1) {
      const t = (scene.now * (0.035 + i * 0.008) + i * 0.37) % 1;
      const x = (t * 1.6 - 0.3) * W;
      const y = H * (0.5 + i * 0.09);
      const r = W * 0.17;
      const gust = g.createRadialGradient(0, 0, 0, 0, 0, r);
      gust.addColorStop(0, `rgb(255 250 225 / ${0.4 * (1 - night * 0.6)})`);
      gust.addColorStop(1, "rgb(255 250 225 / 0)");
      g.save();
      g.translate(x, y);
      g.scale(1, 0.24);
      g.fillStyle = gust;
      g.fillRect(-r, -r, 2 * r, 2 * r);
      g.restore();
    }
  }
  const { picked } = scene;
  const plot =
    picked &&
    "miner" in picked &&
    scene.plots.find(({ miner }) => miner === picked.miner);
  if (plot) {
    g.globalCompositeOperation = "soft-light";
    g.fillStyle = "rgb(255 255 240 / .75)";
    g.beginPath();
    g.moveTo(xAt(plot.from, 0, W), H * FAR);
    g.lineTo(xAt(plot.to, 0, W), H * FAR);
    g.lineTo(xAt(plot.to, 1, W), H * FRONT);
    g.lineTo(xAt(plot.from, 1, W), H * FRONT);
    g.fill();
  }
  if (scene.wave !== null) {
    const t = scene.wave / 2.4;
    const y = H * (FRONT - (FRONT - FAR) * t ** 0.7);
    const wide = H * 0.09 * (1.15 - t);
    const band = g.createLinearGradient(0, y - wide, 0, y + wide);
    const strong = 0.5 * Math.sin(Math.min(1, t) * Math.PI);
    band.addColorStop(0, "rgb(255 232 160 / 0)");
    band.addColorStop(0.5, `rgb(255 232 160 / ${strong})`);
    band.addColorStop(1, "rgb(255 232 160 / 0)");
    g.globalCompositeOperation = "screen";
    g.fillStyle = band;
    g.fillRect(0, y - wide, W, 2 * wide);
  }
  g.restore();
}

/** Where a share was just found, a glint in that miner's plot. */
function drawSparks(g: CanvasRenderingContext2D, W: number, H: number, scene: Scene) {
  for (const { miner, place, age } of scene.sparks) {
    const plot = scene.plots.find((plot) => plot.miner === miner);
    if (!plot || age > 1.6) continue;
    const u = 0.25 + chance(place, 151) * 0.6;
    const x = xAt(
      plot.from + (plot.to - plot.from) * (0.15 + chance(place, 152) * 0.7),
      u,
      W,
    );
    const y = H * (FAR + (FRONT - FAR) * u) - H * (0.05 + 0.09 * u) - age * H * 0.02;
    const bright = Math.sin(Math.min(1, age / 1.6) * Math.PI);
    const r = H * 0.028;
    const glint = g.createRadialGradient(x, y, 0, x, y, r);
    glint.addColorStop(0, `rgb(255 252 235 / ${bright})`);
    glint.addColorStop(0.2, `rgb(255 226 140 / ${bright * 0.6})`);
    glint.addColorStop(1, "rgb(255 226 140 / 0)");
    g.fillStyle = glint;
    g.fillRect(x - r, y - r, 2 * r, 2 * r);
  }
}

let bales: { key: string; canvas: HTMLCanvasElement } | undefined;

/** The bales stand still unless a block rolls in: they are kept as a picture. */
function drawBalesKept(
  g: CanvasRenderingContext2D,
  W: number,
  H: number,
  scene: Scene,
  light: Rgb,
) {
  const ratio = ratioOf(g);
  const last = Math.floor(scene.roll) + 1;
  const shown = [];
  for (let block = Math.max(1, last - 14); block <= last; block += 1) {
    const share = scene.shareOf(block);
    if (share !== undefined && share <= scene.at)
      shown.push(scene.yours(block) ? -block : block);
  }
  const picked = scene.picked && "block" in scene.picked ? scene.picked.block : 0;
  const key = [
    scene.roll.toFixed(3),
    shown.join(),
    picked,
    light.map((part) => Math.round(part)).join(),
    W,
    H,
    ratio,
  ].join(" ");
  if (bales?.key !== key) {
    const canvas =
      bales?.canvas.width === Math.round(W * ratio) &&
      bales.canvas.height === Math.round(H * ratio)
        ? bales.canvas
        : paint(Math.round(W * ratio), Math.round(H * ratio), () => {});
    const b = canvas.getContext("2d");
    if (!b) return drawBales(g, W, H, scene, light);
    b.setTransform(1, 0, 0, 1, 0, 0);
    b.clearRect(0, 0, canvas.width, canvas.height);
    b.setTransform(ratio, 0, 0, ratio, 0, 0);
    drawBales(b, W, H, scene, light);
    bales = { key, canvas };
  }
  g.drawImage(bales.canvas, 0, 0, W, H);
}

function drawBales(
  g: CanvasRenderingContext2D,
  W: number,
  H: number,
  scene: Scene,
  light: Rgb,
) {
  const { face, side } = all();
  const R = H * 0.078;
  const y = H * 0.872;
  const size = (R * BALE) / (BALE / 2 - 8);
  g.textAlign = "center";
  const last = Math.floor(scene.roll) + 1;
  for (let block = Math.max(1, last - 14); block <= last; block += 1) {
    const x = baleX(block, scene.roll, W, H);
    if (x < -R * 2 || x > W + R * 2) continue;
    const share = scene.shareOf(block);
    if (share === undefined || share > scene.at) continue;
    const shadow = g.createRadialGradient(0, 0, 0, 0, 0, R * 1.5);
    shadow.addColorStop(0, "rgb(12 10 4 / .62)");
    shadow.addColorStop(0.6, "rgb(12 10 4 / .34)");
    shadow.addColorStop(1, "rgb(12 10 4 / 0)");
    g.save();
    g.translate(x + R * 0.36, y + R * 0.95);
    g.scale(1.1, 0.2);
    g.fillStyle = shadow;
    g.fillRect(-R * 1.5, -R * 1.5, R * 3, R * 3);
    g.restore();
    g.drawImage(side, x - size / 2, y - size / 2, size * 1.4, size);
    g.save();
    g.translate(x, y);
    g.rotate(x / R);
    g.drawImage(face, -size / 2, -size / 2, size, size);
    g.restore();
    // Light from above stays above while the bale turns.
    const down = g.createLinearGradient(x, y - R, x, y + R);
    down.addColorStop(0, "rgb(255 246 214 / .25)");
    down.addColorStop(0.45, "rgb(60 40 12 / 0)");
    down.addColorStop(1, "rgb(30 18 4 / .55)");
    g.fillStyle = down;
    g.beginPath();
    g.arc(x, y, R, 0, 6.3);
    g.fill();
    const dim = 1 - (light[0] + light[1] + light[2]) / 765;
    if (dim > 0.02) {
      g.fillStyle = `rgb(12 18 40 / ${dim * 0.85})`;
      g.beginPath();
      g.arc(x, y, R * 1.02, 1.6, 4.72);
      g.arc(x + R * 0.64, y - R * 0.1, R * 0.97, -1.6, 1.6);
      g.fill();
    }
    if (scene.yours(block)) {
      // A block you found has your colour tied around it.
      const cloth = g.createLinearGradient(0, y - R, 0, y + R);
      cloth.addColorStop(0, css(blend([252, 204, 92], [70, 62, 80], dim)));
      cloth.addColorStop(0.45, css(blend([222, 160, 40], [60, 50, 60], dim)));
      cloth.addColorStop(1, css(blend([92, 58, 10], [26, 22, 30], dim)));
      g.strokeStyle = cloth;
      g.lineWidth = R * 0.17;
      g.beginPath();
      g.arc(x + R * 0.33, y - R * 0.055, R * 0.9, -1.36, 1.36);
      g.stroke();
    }
    const { picked } = scene;
    if (picked && "block" in picked && picked.block === block) {
      g.strokeStyle = "#fff6d8";
      g.lineWidth = 3;
      g.beginPath();
      g.arc(x, y, R + 5, 0, 6.3);
      g.stroke();
    }
    g.font = `600 ${Math.max(12, H * 0.024)}px "Libre Franklin", Arial, sans-serif`;
    g.fillStyle = "rgb(0 0 0 / .55)";
    g.fillText(block.toLocaleString("en-US"), x + R * 0.2 + 1, H * 0.985 + 1);
    g.fillStyle = "#f6f0de";
    g.fillText(block.toLocaleString("en-US"), x + R * 0.2, H * 0.985);
  }
}

/** Wooden signs: yours, and the largest miner's if that is not you. */
function drawSigns(
  g: CanvasRenderingContext2D,
  W: number,
  H: number,
  scene: Scene,
  night: number,
) {
  for (const { miner, from, to } of scene.plots) {
    if (
      miner > 1 &&
      !(scene.picked && "miner" in scene.picked && scene.picked.miner === miner)
    )
      continue;
    const u = 0.5;
    const x = xAt((from + to) / 2, u, W);
    const foot = H * (FAR + (FRONT - FAR) * u);
    const name = miner === 0 ? "You" : miner === 1 ? "Largest" : `Miner ${miner}`;
    const text = `${name} ${((to - from) * 100).toFixed(0)}%`;
    const size = Math.max(13, H * 0.029);
    g.font = `700 ${size}px "Rokkitt", Georgia, serif`;
    const wide = g.measureText(text).width + size * 1.1;
    const high = size * 1.55;
    const top = foot - H * 0.155;
    g.fillStyle = "#4b3820";
    g.fillRect(x - size * 0.13, top, size * 0.26, foot - top - H * 0.075);
    g.fillStyle = "rgb(0 0 0 / .3)";
    g.fillRect(x - wide / 2 + 2, top - high / 2 + 3, wide, high);
    const wood = g.createLinearGradient(0, top - high / 2, 0, top + high / 2);
    const tone = blend([206, 172, 118], [96, 86, 84], night * 0.6);
    wood.addColorStop(0, css(blend(tone, [255, 240, 210], 0.22)));
    wood.addColorStop(1, css(blend(tone, [60, 40, 16], 0.2)));
    g.fillStyle = wood;
    g.beginPath();
    g.roundRect(x - wide / 2, top - high / 2, wide, high, 3);
    g.fill();
    g.strokeStyle = "rgb(70 46 16 / .28)";
    g.lineWidth = 1;
    g.beginPath();
    for (const line of [0.3, 0.68]) {
      g.moveTo(x - wide / 2 + 2, top - high / 2 + high * line);
      g.lineTo(x + wide / 2 - 2, top - high / 2 + high * line + 1);
    }
    g.stroke();
    g.fillStyle = "#2b2012";
    g.textAlign = "center";
    g.fillText(text, x, top + size * 0.34);
  }
}
