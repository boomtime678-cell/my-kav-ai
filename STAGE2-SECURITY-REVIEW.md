# MY KAV AI v2 – security phase 1 (review only)

Base: 7616a5c258aa3ce9a1ed5f1f649747bc8a8c27b8

## Changes
- Diagnostics: /errors GET and /selftest POST require an authenticated header. Configure DIAGNOSTICS_TOKEN (recommended, high-entropy independent secret) and x-diagnostics-token. If unset, x-songs-pass is accepted only if SONGS_PASS is configured. No authentication through query parameters; no unauthenticated selftest. Global single-flight and 60s cooldown. Unique temporary test filenames; no email address in successful test report.
- Song upload requires authorization before raw upload parsing, with 25 MB limit.
- History extension /history requires configured authorized phone and existing PERSONAL_PIN; a skipped or failed PIN cannot reveal history. History and main-call sessions have distinct namespaces. Missing call IDs fail closed. Guests without a configured personal PIN cannot access the history extension. No existing files are deleted.
- Private Google/memory context and its later turns are not written to ordinary history. The existing memory store and account connection are unchanged.
- Tool dispatch is allowlisted and limited to eight unique calls per question; identical calls reuse the prior result including ambiguous failures. Final synthesis has no callable tools. Empty non-blocked responses fall back without claiming action success. Explicit provider safety blocks are not retried.
- Gmail send consumes the pending draft before external dispatch. Technical spoken diagnostics require PIN; selected log lines omit personal queries/input and diagnostic raw errors are redacted.

## Verification
Run npm test and node --check server.js. Local tests use synthetic data and isolated, mocked routes/model calls; no live API writes. Before approving production, verify with actual Yemot callback behavior (including call ID and history PIN), ordinary calls, unauthorized callers, all existing Google reads, memory, TTS fallback, and desired write confirmation flows using an intentionally safe test target.

## Remaining security work
The existing public telephony webhook needs provider-supported authentication; require coordinated configuration and integration testing before enabling any new secret. The model-mediated voice confirmation flow still needs independently verified user confirmation and further prompt-injection resistance; deduplication is only per model turn, not durable exactly-once delivery. Log sanitation is targeted rather than exhaustive. Do not treat phase 1 as a complete security audit. Review previously exposed credentials separately. No billing, redeployment, secret changes, or old-system modifications in this branch. Live production unchanged.
