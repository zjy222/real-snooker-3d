import { handlers, type Tasks, type Results } from './jobs';

/** One in flight, one replaceable request. Continuous mouse movement never builds a queue. */
export class Solver {
  private worker?: Worker;
  private unavailable = false;
  private current?: { finish: (value: unknown) => void; retry: () => void };
  private queued?: () => void;
  private timer?: number;

  submit<K extends keyof Tasks>(kind: K, input: Tasks[K], done: (value: Results[K]) => void) {
    if (this.current) {
      this.queued = () => this.submit(kind, input, done);
      return;
    }
    const retry = () => done(handlers[kind](input));
    if (this.unavailable || typeof Worker === 'undefined') return retry();
    this.current = { finish: result => done(result as Results[K]), retry };
    try {
      if (!this.worker) {
        this.worker = new Worker(new URL('./solver.worker.ts', import.meta.url), { type: 'module' });
        this.worker.onmessage = event => this.complete(true, event.data);
        this.worker.onerror = this.worker.onmessageerror = () => this.complete(false);
      }
      this.timer = window.setTimeout(() => this.complete(false), 8000);
      this.worker.postMessage({ kind, input });
    } catch {
      this.complete(false);
    }
  }

  private complete(ok: boolean, value?: unknown) {
    window.clearTimeout(this.timer);
    const { current, queued } = this;
    this.current = this.queued = undefined;
    if (!ok) {
      this.worker?.terminate();
      this.worker = undefined;
      this.unavailable = true;
    }
    if (ok) current?.finish(value);
    else if (!queued) current?.retry();
    queued?.();
  }
}
