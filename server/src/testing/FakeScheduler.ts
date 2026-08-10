import type { Scheduler, TimerHandle } from "../core/scheduler.js";

interface Task {
  id: number;
  time: number;
  fn: () => void;
}

/** Flush the microtask queue so awaited promise continuations run. */
export function flushMicrotasks(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

/**
 * A virtual-clock Scheduler for tests. Time only moves when `advance()` is
 * called, and between firing each timer we flush microtasks so that awaited
 * mock-call continuations (which run the rest of the engine) execute before the
 * next timer fires. This makes concurrency and retry timing fully deterministic.
 */
export class FakeScheduler implements Scheduler {
  private current = 0;
  private seq = 1;
  private tasks: Task[] = [];

  now(): number {
    return this.current;
  }

  setTimeout(fn: () => void, ms: number): TimerHandle {
    const id = this.seq++;
    this.tasks.push({ id, time: this.current + Math.max(0, ms), fn });
    return { id };
  }

  clearTimeout(handle: TimerHandle): void {
    this.tasks = this.tasks.filter((t) => t.id !== handle.id);
  }

  /** Advance virtual time by `ms`, running due timers in chronological order. */
  async advance(ms: number): Promise<void> {
    const target = this.current + ms;
    // Keep going while any task is due at or before the target time. Tasks
    // scheduled *during* processing are picked up on the next iteration.
    for (;;) {
      const next = this.tasks
        .filter((t) => t.time <= target)
        .sort((a, b) => a.time - b.time || a.id - b.id)[0];
      if (!next) break;

      this.tasks = this.tasks.filter((t) => t.id !== next.id);
      this.current = next.time;
      next.fn();
      await flushMicrotasks();
    }
    this.current = target;
  }

  /** Number of still-pending timers (useful for assertions). */
  get pending(): number {
    return this.tasks.length;
  }
}
