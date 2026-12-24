// test/queue/retry.test.ts






































































































    expect(queue.enqueued[0].attempts).toBe(1);
  });

  it("gives up after exactly maxAttempts tries", async () => {
    const { scheduler, queue, dead } = setup({ maxAttempts: 3 });

    let current = job({ attempts: 0 });
    for (let i = 0; i < 2; i++) {
      const res = await scheduler.handleFailure(current, new Error("boom"));
      expect(res.status).toBe("retrying");
      current = queue.last();
    }

    const res = await scheduler.handleFailure(current, new Error("boom"));
    expect(res.status).toBe("dead");
    expect(queue.enqueued).toHaveLength(2);
    expect(dead.reasons()).toEqual(["exhausted"]);
  });

  it("never retries a poison job", async () => {
    const { scheduler, queue, dead } = setup({
      isPoison: (err) => err instanceof ValidationError,
    });

    const res = await scheduler.handleFailure(job(), new ValidationError("bad payload"));
    expect(res.status).toBe("dead");
    expect(queue.enqueued).toHaveLength(0);
    expect(dead.reasons()).toEqual(["poison"]);
  });

  it("schedules the retry instead of sleeping", async () => {
    const { scheduler, queue, clock } = setup({ random: () => 0.5 });
    await scheduler.handleFailure(job({ attempts: 2 }), new Error("boom"));
    expect(queue.lastOptions().notBefore).toBe(clock.now() + 1000);
  });
});

// the rest of the file is not part of this story
