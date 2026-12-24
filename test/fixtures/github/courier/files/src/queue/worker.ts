// src/queue/worker.ts




















  private async runOne(job: Job): Promise<void> {
    const started = this.clock.now();
    try {
      const handler = this.handlers.get(job.kind);
      if (!handler) throw new UnknownJobKind(job.kind);
      await handler(job.payload, { attempt: job.attempts, signal: this.abort.signal });
      counters.inc("jobs.succeeded");
      await this.queue.ack(job.id);
    } catch (err) {
      const result = await this.retry.handleFailure(job, err);
      this.log.warn("job failed", { id: job.id, kind: job.kind, ...result });
    } finally {
      counters.observe("jobs.duration_ms", this.clock.now() - started);
    }
  }

  private async loop(): Promise<void> {
    while (!this.stopping) {
      const job = await this.queue.reserve(this.opts.visibilityTimeoutMs);
      if (!job) continue;
      this.track(this.runOne(job));
    }
  }

  async stop(): Promise<void> {
    this.stopping = true;
    this.abort.abort();
    await Promise.allSettled(this.inflight);
    this.log.info("worker stopped", { inflight: this.inflight.size });
  }
}

// the rest of the file is not part of this story
