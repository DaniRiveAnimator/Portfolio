// Butterflies, in the look of the hero tree's Rive file (Butterfly_wing_front
// / _back artboards): two wings of the same two-lobed shape, a light one and
// a darker one, hinged at the body and flapping by squashing towards it.
//
// Built to cost next to nothing:
//   * The wing pair is drawn once into a small bitmap, shared by every
//     butterfly, so a butterfly is three plain elements around one cached
//     image, with nothing to rasterise per butterfly.
//   * Flapping is one CSS animation of transform per butterfly (both wings
//     fold towards the body, so the pair is squashed from its centre), and a
//     flight is one Web Animation of transform/opacity: all on the compositor,
//     no script per frame.

// The wing outline, from the Rive file's vertices (hinge at 0,0, wing
// pointing left; see the artboard's PointsPath).
const WING_PATH =
  "M0 0C-1.27 47.73-26.36 53.95-38.8 37.01C-51.24 20.06-31.66 8.9-31.66 8.9C-31.66 8.9-82.4 6.68-72.88-32.99C-63.37-72.66 1.27-47.73 0 0Z";
// The pair's size in path units (each wing's bounds plus outline room).
const PAIR_WIDTH = 176;
const PAIR_HEIGHT = 132;
// Bitmap resolution, in pixels per path unit: enough for the biggest
// butterfly (~50px across) on a 3x screen.
const SPRITE_SCALE = 1;

let sprite;
function getWingsSprite() {
  if (sprite) return sprite;
  const canvas = document.createElement("canvas");
  canvas.width = PAIR_WIDTH * SPRITE_SCALE;
  canvas.height = PAIR_HEIGHT * SPRITE_SCALE;
  const context = canvas.getContext("2d");
  const wing = new Path2D(WING_PATH);
  context.scale(SPRITE_SCALE, SPRITE_SCALE);
  context.lineWidth = 3;
  // Light wing on the left, hinge at x = 86; dark wing mirrored on the
  // right, hinge at x = 90 (the outline's room either side of the body).
  for (const [x, mirror, fill, stroke] of [
    [86, 1, "#FDA1EA", "#FFC4F3"],
    [90, -1, "#FB74D6", "#FFA1E5"],
  ]) {
    context.save();
    context.translate(x, 76);
    context.scale(mirror, 1);
    context.fillStyle = fill;
    context.strokeStyle = stroke;
    context.fill(wing);
    context.stroke(wing);
    context.restore();
  }
  sprite = canvas.toDataURL("image/png");
  return sprite;
}

// The inside of a .butterfly-body: the wing pair.
export function butterflyWingsHtml() {
  return `<img class="butterfly-wings" src="${getWingsSprite()}" alt="" draggable="false">`;
}

function makeButterfly() {
  const butterfly = document.createElement("div");
  butterfly.className = "butterfly";
  butterfly.innerHTML = `<div class="butterfly-body">${butterflyWingsHtml()}</div>`;
  return butterfly;
}

const random = (min, max) => min + Math.random() * (max - min);

// A wavy flight from where it sits (0,0,z0) out to (dx, dy, z0 + dz), as
// keyframes. It turns to face where it's heading (its head is "up"), and
// grows a little as it comes towards the viewer. Its first keyframe is how
// it sits on the page before take-off (the flight's backwards fill).
function flightKeyframes(dx, dy, z0, dz) {
  const steps = 8;
  const phase = random(0, Math.PI * 2);
  const waves = random(1.4, 2.2);
  const wobble = random(25, 55);
  const length = Math.hypot(dx, dy) || 1;
  const nx = -dy / length;
  const ny = dx / length;
  const points = Array.from({ length: steps + 1 }, (_, index) => {
    const t = index / steps;
    const along = 1 - (1 - t) ** 2;
    const sway = Math.sin(t * Math.PI * waves + phase) * wobble * Math.min(1, t * 3);
    return { t, x: dx * along + nx * sway, y: dy * along + ny * sway, z: z0 + dz * Math.min(1, t * 1.6) };
  });
  let previousAngle = 0;
  return points.map((point, index) => {
    const next = points[Math.min(index + 1, steps)];
    const prev = points[Math.max(index - 1, 0)];
    let angle = (Math.atan2(next.x - prev.x, -(next.y - prev.y)) * 180) / Math.PI;
    while (angle - previousAngle > 180) angle -= 360;
    while (angle - previousAngle < -180) angle += 360;
    previousAngle = angle;
    const grow = 1 + Math.min(1, point.t * 2) * 0.25;
    return {
      offset: point.t,
      transform: `translate3d(${point.x.toFixed(1)}px, ${point.y.toFixed(1)}px, ${point.z.toFixed(1)}px) rotate(${angle.toFixed(1)}deg) scale(${grow.toFixed(3)})`,
      opacity: point.t > 0.8 ? (1 - point.t) / 0.2 : 1,
    };
  });
}

// Butterflies sitting on a book page that take off together and fly out of
// the book. `container` is a preserve-3d layer in the book's 3D scene: the
// book-wide .book-butterflies (lying over a page, between two sheets) or a
// .sheet-butterflies layer on a sheet's face (so they ride that page as it
// turns). Until `launchAt` (ms) they sit on the
// page, gently opening and closing their wings (.is-resting); then they
// take off one after another over `spread` ms, flapping, and rise out
// towards the viewer. `area` is where in the container they sit ({ x, y,
// width, height } as shares of it), `z` how high above it, `size` their
// wingspan (px, before the book's scale). `drift` sends most of them to
// one side (-1 left, 1 right) instead of alternating. `onDone` runs once
// every one of them has finished its flight (not when cancelled).
// Every butterfly removes itself when its flight ends.
export function launchBookButterflies(
  container,
  { area, z = 0, launchAt = 0, spread = 700, count = 5, size = 64, drift = 0, onDone },
) {
  if (!container || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    onDone?.();
    return () => {};
  }
  const width = container.offsetWidth;
  const height = container.offsetHeight;
  const flights = [];
  const timers = [];
  // Spots spread over the area: one per column band, so they don't pile up.
  for (let index = 0; index < count; index += 1) {
    const butterfly = makeButterfly();
    const band = (index + random(0.2, 0.8)) / count;
    const across = area.width >= area.height ? band : random(0.15, 0.85);
    const down = area.width >= area.height ? random(0.2, 0.8) : band;
    butterfly.style.left = `${(width * (area.x + area.width * (0.1 + across * 0.8))).toFixed(1)}px`;
    butterfly.style.top = `${(height * (area.y + area.height * (0.1 + down * 0.8))).toFixed(1)}px`;
    butterfly.style.setProperty("--butterfly-width", `${(size * random(0.85, 1.15)).toFixed(1)}px`);
    butterfly.style.setProperty("--flap", `${random(150, 210).toFixed(0)}ms`);
    butterfly.style.setProperty("--rest", `${random(2.2, 3.2).toFixed(2)}s`);
    butterfly.style.setProperty("--rest-delay", `${-random(0, 3).toFixed(2)}s`);
    butterfly.classList.add("is-resting");
    container.append(butterfly);
    const side = drift ? (index % 4 === 3 ? -drift : drift) : index % 2 ? 1 : -1;
    const delay = launchAt + (index / Math.max(1, count - 1)) * spread + random(0, 120);
    const flight = butterfly.animate(
      flightKeyframes(side * random(0.3, 0.8) * width, -random(0.7, 1.2) * height, z, random(220, 420)),
      { duration: random(2600, 3400), delay, easing: "linear", fill: "both" },
    );
    // Stop resting and start flapping just before take-off.
    timers.push(window.setTimeout(() => butterfly.classList.remove("is-resting"), Math.max(0, delay - 120)));
    flight.onfinish = () => butterfly.remove();
    flights.push({ flight, butterfly });
  }
  if (onDone) Promise.all(flights.map(({ flight }) => flight.finished)).then(onDone, () => {});
  // Cancels any still in the air (the book unmounting).
  return () => {
    timers.forEach((timer) => window.clearTimeout(timer));
    flights.forEach(({ flight, butterfly }) => {
      flight.cancel();
      butterfly.remove();
    });
  };
}
