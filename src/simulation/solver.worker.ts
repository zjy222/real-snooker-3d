import { handlers, type Tasks } from './jobs';

function run<K extends keyof Tasks>({ kind, input }: { kind: K; input: Tasks[K] }) {
  self.postMessage(handlers[kind](input));
}
self.onmessage = event => run(event.data);
