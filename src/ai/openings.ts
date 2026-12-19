// A profile plus its mirror make two distinct breaks. Keep the route in the
// low decimal digit so a recorded seed always reproduces the same decision.
const count = 10;
export function openingOrder(seed: number) {
  const start = (seed >>> 0) % count;
  return Array.from({ length: count }, (_, i) => {
    const index = (start + i) % count;
    return { profile: Math.floor(index / 2), wing: index % 2 ? -1 : 1 };
  });
}

export class OpeningRotation {
  private remaining: number[] = [];
  private last = -1;

  next(): number {
    if (!this.remaining.length) this.remaining = Array.from({ length: count }, (_, i) => i);
    const choices = this.remaining.filter((i) => i !== this.last);
    this.last = choices[Math.floor(Math.random() * choices.length)];
    this.remaining.splice(this.remaining.indexOf(this.last), 1);
    return Math.floor(Math.random() * 1000000) * count + this.last;
  }
}
