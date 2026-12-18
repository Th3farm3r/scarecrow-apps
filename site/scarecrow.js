/* Hold the scarecrow's empty head for two seconds. */
{
  const fig = document.querySelector(".figure svg"),
    head = document.getElementById("head"),
    ring = document.getElementById("ring"),
    gauge = document.querySelector(".gauge"),
    bird = document.getElementById("bird"),
    still = matchMedia("(prefers-reduced-motion:reduce)");
  const HOLD = 2000,
    SHOW = 4300,
    TEAR = 420;
  let t0 = 0,
    raf = 0,
    busy = false;

  // One bird lands on the arm after a while.
  const land = () => bird.classList.add("here"),
    leave = () => bird.classList.remove("here");
  const seen = new IntersectionObserver(
    (e) => {
      if (e[0].isIntersecting) {
        seen.disconnect();
        setTimeout(land, 5000);
      }
    },
    { threshold: 0.6 },
  );
  seen.observe(fig);

  const len = 195;
  const reset = () => {
    cancelAnimationFrame(raf);
    t0 = 0;
    ring.style.strokeDashoffset = len;
    gauge.textContent = "0%";
    fig.classList.remove("held");
  };
  reset();
  const step = (now) => {
    if (!t0) t0 = now;
    const p = Math.min(1, (now - t0) / HOLD);
    ring.style.strokeDashoffset = len * (1 - p);
    if (p > 0.45) {
      gauge.textContent = "?";
      fig.classList.add("held");
      leave();
    }
    if (p < 1) raf = requestAnimationFrame(step);
    else {
      reset();
      play();
    }
  };
  head.addEventListener("pointerdown", (e) => {
    if (busy || e.button) return;
    head.setPointerCapture(e.pointerId);
    // A second finger must not start a second count.
    cancelAnimationFrame(raf);
    t0 = 0;
    raf = requestAnimationFrame(step);
  });
  for (const x of ["pointerup", "pointercancel", "lostpointercapture"])
    head.addEventListener(x, reset);
  fig.addEventListener("contextmenu", (e) => e.preventDefault());

  function play() {
    if (busy) return;
    busy = true;
    const sky = document.createElement("div");
    sky.className = "sky";
    sky.innerHTML = "<canvas></canvas><p>What comes after the brain?</p>";
    document.body.append(sky);
    const c = sky.firstChild,
      g = c.getContext("2d"),
      dpr = Math.min(2, devicePixelRatio || 1);
    const W = innerWidth,
      H = innerHeight;
    c.width = W * dpr;
    c.height = H * dpr;
    g.scale(dpr, dpr);

    const back = g.createLinearGradient(0, 0, 0, H);
    [
      [0, "#0a1016"],
      [0.3, "#1a2b36"],
      [0.62, "#48626b"],
      [0.84, "#b08a45"],
      [0.93, "#5a4526"],
      [1, "#0c0f10"],
    ].forEach((s) => back.addColorStop(...s));

    // Every bird keeps its own place in a sheet that folds.
    const N = Math.round(Math.min(5200, 1900 + W * 2.6)),
      birds = [];
    for (let i = 0; i < N; i++) {
      const a = Math.random() * 6.283,
        r = Math.random() ** 0.8,
        z = Math.random() * 2 - 1;
      birds.push([
        Math.cos(a) * r,
        Math.sin(a) * r,
        z,
        Math.random() * 6.283,
        0.6 + Math.random() * 0.8,
      ]);
    }
    const size = Math.max(W, H * 0.8) * 0.4;
    const draw = (s) => {
      g.fillStyle = back;
      g.fillRect(0, 0, W, H);
      const cx = W * (0.5 + 0.1 * Math.sin(s * 0.9)),
        cy = H * (0.43 + 0.04 * Math.cos(s * 1.3));
      const open = 0.72 + 0.28 * Math.sin(s * 1.1 - 0.6);
      g.strokeStyle = "#04070a";
      g.lineCap = "round";
      for (let k = 0; k < 3; k++) {
        g.lineWidth = [0.9, 1.4, 2.1][k];
        g.beginPath();
        for (let i = k; i < N; i += 3) {
          const b = birds[i],
            x0 = b[0] * 1.25,
            tw = x0 * 2.6 + s * 1.5;
          const y0 = b[1] * 0.5 * open + 0.2 * Math.sin(x0 * 3.1 - s * 2.1),
            z0 = b[2] * 0.22;
          const y = y0 * Math.cos(tw) - z0 * Math.sin(tw) + 0.16 * Math.sin(x0 * 2.2 + s);
          const x = x0 + 0.1 * Math.sin(y0 * 5 + s * 1.7);
          const px = cx + x * size + Math.sin(s * 2 + b[3]) * 4,
            py = cy + y * size + Math.cos(s * 2.3 + b[3]) * 4;
          const w = [1.5, 2.6, 4.2][k] * b[4],
            f = Math.sin(s * 13 + b[3]) * w * 0.8;
          g.moveTo(px - w, py - f);
          g.lineTo(px, py);
          g.lineTo(px + w, py - f);
        }
        g.stroke();
      }
    };

    if (still.matches) {
      draw(1.6);
      sky.classList.add("calm", "words");
      const end = () => {
        sky.remove();
        busy = false;
        land();
      };
      const timer = setTimeout(end, SHOW);
      sky.onclick = () => {
        clearTimeout(timer);
        end();
      };
      return;
    }

    // The tear: strips of the sky come through, one after another, and stay. Nothing flashes.
    const strips = [];
    let y = 0;
    while (y < 100) {
      const h = 3 + Math.random() * 11;
      strips.push([y, Math.min(100, y + h), Math.random()]);
      y += h;
    }
    const tear = (p) => {
      const pts = strips.filter((s) => s[2] < p);
      sky.style.clipPath =
        p >= 1
          ? "none"
          : pts.length
            ? "path('" +
              pts
                .map((s) => `M0 ${(s[0] * H) / 100}H${W}V${(s[1] * H) / 100}H0Z`)
                .join("") +
              "')"
            : "inset(100%)";
      const m = document.querySelector("main");
      m.style.transform =
        p > 0 && p < 1 ? `translateX(${Math.round((Math.random() - 0.5) * 14)}px)` : "";
    };
    tear(0);
    let start = 0,
      cut = SHOW;
    sky.onclick = () => {
      if (start) cut = Math.min(cut, performance.now() - start);
    };
    const run = (now) => {
      if (!start) start = now;
      const t = now - start;
      draw(t / 1000);
      if (t < TEAR) tear(t / TEAR);
      else if (t < cut) {
        if (sky.style.clipPath !== "none") tear(1);
      } else tear(1 - (t - cut) / TEAR);
      if (t > 700) sky.classList.add("words");
      if (t < cut + TEAR) requestAnimationFrame(run);
      else {
        document.querySelector("main").style.transform = "";
        sky.remove();
        busy = false;
        setTimeout(land, 900);
      }
    };
    requestAnimationFrame(run);
  }

  addEventListener("keydown", (e) => {
    if (e.key === "Escape") document.querySelector(".sky")?.click();
  });
}
