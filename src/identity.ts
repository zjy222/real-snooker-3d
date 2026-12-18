// The same cut-corner frame and 方 mark are engraved on the equipment and used in the UI.
const frame = 'M10 3H42L49 10V42L42 49H10L3 42V10Z';
const mark = 'M11 18H41M23 18C23 29 19 35 12 40M23 25H36L33 40H26';
export const seal = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 52 52" width="46" height="46" aria-hidden="true" fill="none" stroke="currentColor">
  <path d="${frame}" stroke-width="2.4"/>
  <path d="${mark}" stroke-width="3.6"/>
  <circle cx="26" cy="11.2" r="3.2" fill="currentColor" stroke="none"/>
</svg>`;

export function stamp(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, ink: string) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / 52, size / 52);
  ctx.strokeStyle = ctx.fillStyle = ink;
  ctx.lineWidth = 2.4;
  ctx.stroke(new Path2D(frame));
  ctx.lineWidth = 3.6;
  ctx.stroke(new Path2D(mark));
  ctx.beginPath();
  ctx.arc(26, 11.2, 3.2, 0, 2 * Math.PI);
  ctx.fill();
  ctx.restore();
}
