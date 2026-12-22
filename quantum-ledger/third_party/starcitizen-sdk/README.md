# Star Citizen SDK notice

`server/src/lib/telemetrySchema.ts` is adapted from the Protocol Buffers files in the
[Star Citizen SDK](https://github.com/cig-oss/starcitizen-sdk), release `sc-5.0.4`,
copyright Cloud Imperium Games. It is covered by the Star Citizen Developer Terms and
Licence in [LICENSE](LICENSE), not by Quantum Ledger's own license.

Changes: the messages were cut down to the fields Quantum Ledger reads, put in one
schema, and their comments were rewritten. Field names and numbers are unchanged.

When a new game release comes out, compare the schema with that release's SDK.
