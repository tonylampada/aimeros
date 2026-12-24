// src/queue/dead-letter.ts






  constructor(
    private readonly store: Store,
    private readonly queue: Queue,
    private readonly clock: Clock,
  ) {}

  async put(job: Job, err: unknown, reason: DeadReason): Promise<void> {
    await this.store.insert("dead_jobs", {
      ...job,
      reason,
      error: err instanceof Error ? err.message : String(err),
      diedAt: this.clock.now(),
    });
  }

  /** Put a dead job back on the queue with a clean attempt count. */
  async revive(id: JobId): Promise<Job | undefined> {
    const job = await this.store.take("dead_jobs", id);
    return job && this.queue.enqueue({ ...job, attempts: 0 });
  }
}

// the rest of the file is not part of this story
