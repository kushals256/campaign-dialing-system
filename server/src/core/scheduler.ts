/**
 * A tiny time abstraction so the engine never touches the global clock/timers
 * directly. Production uses real timers; tests inject a virtual clock to make
 * concurrency and retry timing fully deterministic.
 */
export type TimerHandle = { readonly id: number };

export interface Scheduler {
  /** Current time in epoch ms. */
  now(): number;
  /** Run `fn` after `ms` have elapsed. Returns a cancelable handle. */
  setTimeout(fn: () => void, ms: number): TimerHandle;
  clearTimeout(handle: TimerHandle): void;
}

/** Scheduler backed by the real system clock and Node timers. */
export class RealScheduler implements Scheduler {
  private nextId = 1;
  private handles = new Map<number, NodeJS.Timeout>();

  now(): number {
    return Date.now();
  }

  setTimeout(fn: () => void, ms: number): TimerHandle {
    const id = this.nextId++;
    const timeout = setTimeout(() => {
      this.handles.delete(id);
      fn();
    }, ms);
    this.handles.set(id, timeout);
    return { id };
  }

  clearTimeout(handle: TimerHandle): void {
    const timeout = this.handles.get(handle.id);
    if (timeout) {
      clearTimeout(timeout);
      this.handles.delete(handle.id);
    }
  }
}
