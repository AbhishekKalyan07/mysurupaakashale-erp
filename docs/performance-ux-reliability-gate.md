# Performance, UX & Reliability Gate

Right-sized for one college (200–300 faculty), expansion-ready. Every phase must report a pass/fail/N/A table for this gate with exact `file:line` evidence before completion. No evidence = not pass. N/A requires a reason and a re-check trigger.

## PERFORMANCE, UX & RELIABILITY GATE

29. Redis only for rate limits, OTP counters, short verification cache with synchronous invalidation on revoke.
30. Debounce search, cancel stale requests. Lazy-load below-fold images. Faculty photos resized WebP/AVIF, EXIF stripped, dimensions set.
31. Paginate all list APIs; no unbounded queries. Check N+1 in directory/attendance/reports; indexes + slow-query logging in dev.
32. Verify Brotli/gzip at Vercel/Cloudflare after deploy; do not hand-roll compression.
33. Skeleton loaders, empty states with next action, error states with retry. Optimistic UI only where rollback safe, never revoke/issue/attendance finalisation.
34. Prevent layout shifts; responsive mobile-first; smooth transitions respecting `prefers-reduced-motion`.
35. Stateless app; heavy work via job queue/outbox with retries, dead-letter, idempotency keys.
36. External calls timeout + bounded retry/backoff + circuit-breaker behaviour. No custom load balancer/horizontal infra at current scale; managed platform handles it.
37. Automated backups + tested restore. Structured logging with request IDs, no PII/secrets. OpenTelemetry in production. Integration tests with real PostgreSQL.
38. Automated rollback: staging/preview, smoke tests, manual prod approval initially, instant rollback on error/latency breach, backward-compatible migrations.
39. p95 monitoring: p50/p95/p99 + error rate for verification, login/OTP, attendance, admin directory. Targets: verification p95 < 800ms, admin p95 < 1.5s. Alert on sustained breach/5xx/OTP/verification spikes.

## Phase Completion Gate

Phase completion gate: `format:check`, `lint`, `typecheck`, `unit`, `integration`, `build`, `e2e`, dependency audit (`audit:deps`), secret scan (`gitleaks`), AND both gate tables pass.
