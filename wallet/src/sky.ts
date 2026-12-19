// What the website shows when the scarecrow's empty head is held. Nothing
// here ever flashes: the sky tears in once and tears out once.

const SHOW = 4300;
const TEAR = 420;
const COLOURS = [
  [0, "#0a1016"],
  [0.3, "#1a2b36"],
  [0.62, "#48626b"],
  [0.84, "#b08a45"],
  [0.93, "#5a4526"],
  [1, "#0c0f10"],
] as const;
type Bird = { x: number; y: number; z: number; turn: number; size: number };

export const skyIsUp = () => document.querySelector(".sky") !== null;

export function showSky(done: () => void) {
  if (skyIsUp()) return;
  const sky = document.createElement("div");
  sky.className = "sky";
  const canvas = document.createElement("canvas");
  const line = document.createElement("p");
  line.textContent = "What comes after the brain?";
  sky.append(canvas, line);
  const g = canvas.getContext("2d");
  if (!g) return;
  document.body.append(sky);
  const W = innerWidth;
  const H = innerHeight;
  const ratio = Math.min(2, devicePixelRatio || 1);
  canvas.width = W * ratio;
  canvas.height = H * ratio;
  g.scale(ratio, ratio);
  const back = g.createLinearGradient(0, 0, 0, H);
  for (const [at, colour] of COLOURS) back.addColorStop(at, colour);

  // Every bird keeps its own place in a sheet that folds.
  const birds: Bird[] = Array.from(
    { length: Math.round(Math.min(5200, 1900 + W * 2.6)) },
    () => {
      const a = Math.random() * 6.283;
      const r = Math.random() ** 0.8;
      return {
        x: Math.cos(a) * r,
        y: Math.sin(a) * r,
        z: Math.random() * 2 - 1,
        turn: Math.random() * 6.283,
        size: 0.6 + Math.random() * 0.8,
      };
    },
  );
  const size = Math.max(W, H * 0.8) * 0.4;
  const draw = (s: number) => {
    g.fillStyle = back;
    g.fillRect(0, 0, W, H);
    const cx = W * (0.5 + 0.1 * Math.sin(s * 0.9));
    const cy = H * (0.43 + 0.04 * Math.cos(s * 1.3));
    const open = 0.72 + 0.28 * Math.sin(s * 1.1 - 0.6);
    g.strokeStyle = "#04070a";
    g.lineCap = "round";
    for (const [k, wide, wing] of [
      [0, 0.9, 1.5],
      [1, 1.4, 2.6],
      [2, 2.1, 4.2],
    ] as const) {
      g.lineWidth = wide;
      g.beginPath();
      for (let i: number = k; i < birds.length; i += 3) {
        const bird = birds[i] as Bird;
        const x0 = bird.x * 1.25;
        const fold = x0 * 2.6 + s * 1.5;
        const y0 = bird.y * 0.5 * open + 0.2 * Math.sin(x0 * 3.1 - s * 2.1);
        const y =
          y0 * Math.cos(fold) -
          bird.z * 0.22 * Math.sin(fold) +
          0.16 * Math.sin(x0 * 2.2 + s);
        const x = x0 + 0.1 * Math.sin(y0 * 5 + s * 1.7);
        const px = cx + x * size + Math.sin(s * 2 + bird.turn) * 4;
        const py = cy + y * size + Math.cos(s * 2.3 + bird.turn) * 4;
        const w = wing * bird.size;
        const flap = Math.sin(s * 13 + bird.turn) * w * 0.8;
        g.moveTo(px - w, py - flap);
        g.lineTo(px, py);
        g.lineTo(px + w, py - flap);
      }
      g.stroke();
    }
  };

  let cut = SHOW;
  let start = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const page = document.querySelector<HTMLElement>(".field-screen:not(.is-wide)");
  const end = () => {
    clearTimeout(timer);
    removeEventListener("keydown", key, true);
    if (page) page.style.transform = "";
    sky.remove();
    done();
  };
  const leave = () => {
    if (timer) end();
    else if (start) cut = Math.min(cut, performance.now() - start);
  };
  const key = (event: KeyboardEvent) => {
    // Escape closes the sky only, and not what is behind it.
    event.stopPropagation();
    if (event.key === "Escape") leave();
  };
  addEventListener("keydown", key, true);
  sky.addEventListener("click", leave);

  if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
    draw(1.6);
    sky.classList.add("is-told");
    timer = setTimeout(end, SHOW);
    return;
  }
  // Strips of the sky come through, one after another, and stay.
  const strips: [number, number, number][] = [];
  for (let y = 0; y < 100; ) {
    const next = y + 3 + Math.random() * 11;
    strips.push([(y * H) / 100, (Math.min(100, next) * H) / 100, Math.random()]);
    y = next;
  }
  const tear = (part: number) => {
    const through = strips.filter(([, , when]) => when < part);
    sky.style.clipPath =
      part >= 1
        ? "none"
        : through.length > 0
          ? `path("${through.map(([from, to]) => `M0 ${from}H${W}V${to}H0Z`).join("")}")`
          : "inset(100%)";
    if (page)
      page.style.transform =
        part > 0 && part < 1
          ? `translateX(${Math.round((Math.random() - 0.5) * 14)}px)`
          : "";
  };
  tear(0);
  const run = (now: number) => {
    start ||= now;
    const t = now - start;
    draw(t / 1000);
    if (t < TEAR) tear(t / TEAR);
    else if (t >= cut) tear(1 - (t - cut) / TEAR);
    else if (sky.style.clipPath !== "none") tear(1);
    if (t > 700) sky.classList.add("is-told");
    if (t < cut + TEAR) requestAnimationFrame(run);
    else end();
  };
  requestAnimationFrame(run);
}
