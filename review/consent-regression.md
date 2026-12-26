# Source-bound synthetic revocation/deletion reproductions

Tests-only handoff for upstream issues#2,#3,#4 at base3df71e97522a052bf80dba00b66112fe2a9cffd4. No production application fixes, original chats, credentials, Telegram account or real model calls. Implementer remains Noah/Claude.

Run from repository root with recent Node supporting stripTypeScriptTypes:

`node --experimental-strip-types --test review/consent-regression.mjs`

Expected current result:7 tests,4 positive controls pass,3 safety expectations fail (exit1). The three failures are evidence of outstanding defects, not passing tests and not a full app/security certification.

1. A delayed history lookup permits recognition to start after revocation.
2. A waiting manual AI request reaches the model spy after revocation.
3. A delete event without chatId leaves a private-chat transcript on disk, while channel transcripts must remain separately scoped.

Imports actual upstream Assistant/Transcriber modules. The exact createAsk/manual route bodies are evaluated without provider SDK imports and with explicit schema/adapter test doubles; this is not SDK-validation or live network coverage. Synthetic state is created in the OS temporary directory and precisely those test directories are cleaned afterward.

Please integrate equivalent tests into the normal suite and fix#2/#3/#4, then rerun both controls and safety cases. No production consent/status decisions or automatic release are implied.
