# Snapshot schema review through 1.13

The UI transports snapshot documents without reconstructing their domains. The exact schema allowlist in the download E2E test records reviewed formats; it is not the gateway compatibility gate. The gateway owns checksum validation, version migration, domain planning, external dependencies and restore execution. A new schema still needs review before extending the list.

Each row was reviewed against the Gateway commit it names, its `pkg/snapshot/doc.go` and the owner tests listed. Rows 1.10 to 1.12: Gateway `fe4e001d318caa62d790fc692cb17309e1fe749d`.

| Schema | Additions | Owner coverage |
|---|---|---|
| 1.10 | LB default reservation and max tokens | `lb_fullfield_test.go`, `golden_test.go` |
| 1.11 | Network identity; JWT priority class; objective strictness | `netidentity_test.go`, `codec_test.go`, `lb_fullfield_test.go` |
| 1.12 | BGP policy assignment; priority wake/band/queue knobs | `bgppolicyassignment_test.go`, `lb_fullfield_test.go` |
| 1.13 | Gateway `b02763e3677e6c970278e734ab977cc63a07fd18` (`v0.9.9.2`). Optional top-level `bgp_api_adopted` (static BGP speaker taken over by API intent; restamp-only migration: `doc.go:144-146`, `migrate.go:182`). LB `no_endpoint_status` travels with the rule: the full-field round-trip fixture sets it (`lb_fullfield_test.go:82`). `eppState`, `eppStateSince` and `eppLastError` are cleared before the digest (`digest.go:62`) | `bgp_adoption_test.go`, `bgp_intent_test.go`, `bgp_pending_test.go`, `bgp_review_test.go`, `lb_fullfield_test.go` (`TestLbRuleFullFieldRoundTrip`) |

Additive domains do not widen the coverage of migrated older documents. Builds that cannot understand a newer minor schema refuse it. The UI must retain the gateway's domain names, warnings and external recovery requirements rather than infer successful recovery from a version string.

The live full-restore UI test now seeds reservation, objective and all added priority-band fields, deletes that rule and checks every configured value after restoration. This covers configuration fidelity, not model execution or admission behavior. The gateway owner suite covers network identity and BGP assignment semantics with injected hooks; this is not live BGP routing qualification. Existing UI selected-domain, external recovery, checksum-tamper and full restore tests remain required.
