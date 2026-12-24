// src/config/schema.ts












  concurrency: z.number().int().min(1).max(256).default(8),
  visibilityTimeoutMs: z.number().int().positive().default(30_000),
  retry: z
    .object({
      maxAttempts: z.number().int().min(1).max(50).default(5),
      baseMs: z.number().int().positive().default(500),
      capMs: z.number().int().positive().default(300_000),
      jitter: z.enum(["none", "equal", "full"]).default("full"),
    })
    .default({}),
});

// the rest of the file is not part of this story
