import type { Job, JobResult } from "./types";
import { backoffDelay, type BackoffPolicy } from "./backoff";
import { DeadLetter } from "./dead-letter";
import { counters } from "../metrics/counters";

export interface RetryOptions {
  maxAttempts: number;
  backoff: BackoffPolicy;
  /** Errors that can never succeed, such as a payload that fails validation. */
  isPoison?: (err: unknown) => boolean;
}

export class RetryScheduler {
  constructor(
    private readonly queue: Queue,
    private readonly deadLetter: DeadLetter,
    private readonly opts: RetryOptions,
    private readonly clock: Clock = systemClock,
    private readonly random: () => number = Math.random,
  ) {}

  /** Called by the worker when a handler throws or rejects. */
  async handleFailure(job: Job, err: unknown): Promise<JobResult> {
    const { maxAttempts, backoff, isPoison } = this.opts;

    if (isPoison?.(err)) {
      counters.inc("jobs.poisoned");
      await this.deadLetter.put(job, err, "poison");
      return { status: "dead", error: describe(err) };
    }

    if (job.attempts + 1 >= maxAttempts) {
      counters.inc("jobs.exhausted");
      await this.deadLetter.put(job, err, "exhausted");
      return { status: "dead", error: describe(err) };
    }

    const delayMs = backoffDelay(backoff, job.attempts, this.random);
    counters.observe("jobs.retry_delay_ms", delayMs);

    await this.queue.enqueue(
      { ...job, attempts: job.attempts + 1, lastError: describe(err) },
      { notBefore: this.clock.now() + delayMs },
    );
    return { status: "retrying", retryInMs: delayMs };
  }

  /** Jobs waiting for their notBefore time, oldest first. */
  async pending(limit = 100): Promise<Job[]> {
    return this.queue.scheduled({ limit, order: "notBefore" });
  }
}

function describe(err: unknown): string {
  if (err instanceof Error) return `${err.name}: ${err.message}`;
  return typeof err === "string" ? err : JSON.stringify(err);
}

// the rest of the file is not part of this story
