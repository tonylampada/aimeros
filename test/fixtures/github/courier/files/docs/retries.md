# Retries
















Every job gets a fixed number of attempts, set by `retry.maxAttempts`.

## Backoff and jitter

Retries wait a random time up to `baseMs * 2^attempt`, capped at `capMs`
(five minutes by default). This is full jitter: after an outage, a thousand
failed jobs spread out instead of all coming back in the same second.

| jitter  | delay before attempt n           |
| ------- | -------------------------------- |
| `none`  | `min(capMs, baseMs * 2^n)`       |
| `equal` | half of that, plus a random half |
| `full`  | random between 0 and that        |

## Poison jobs

A job is poison when retrying cannot help, for example a payload that fails
validation. Pass `isPoison` to send those straight to the dead-letter table.

## The dead-letter table

// the rest of the file is not part of this story
