# Reviewing API and metric updates

The UI records its exact API and metric producers in `api-spec/SOURCES.json`.
Generated TypeScript is a contract artifact, not evidence that the forms,
serializers, readback confirmation or monitoring views support every newer
producer feature. Inspect the pinned sources before interpreting compatibility.

## Checks required before replacing the pinned artifacts

| Check | Required evidence |
|---|---|
| Service argument confirmation | Every added argument has a reviewed write/readback rule, including omission, zero, replacement and rejection semantics. |
| Flow-control fields | Declared writable `fc_*` fields are supported by the form and serializer, or the update remains deferred. A field is not supported merely because generation accepts it. |
| Metric applicability | Review family class, packaging, activation and prerequisites. Absence is not an observed zero. |
| Custom-collector metric types | Independently verify collector value types before adding `DESC_RUNTIME_TYPES` pins. Copying a type from the manifest being checked is not independent evidence. |
| Generated output | Generation, mapping, contract tests, typechecking and the production build must pass without relaxing the checks above. |

## Deferred intake reviewed during the UI campaign closeout

An uncommitted candidate using producer revision
`ef8813af4d75dc3db0bc5a9d7e02e9abd3e46bd1` was reviewed using the existing
UI-side artifacts. It is **not adopted** by this closeout. The currently pinned
API specs, metric manifest and generated output remain unchanged.

The candidate fails five contract assertions, grouped as follows:

| Assertion | Disposition |
|---|---|
| All service arguments have readback confirmation rules | Defer: 12 newly declared arguments lack reviewed UI confirmation rules. |
| All declared writable flow-control fields are supported | Defer: nine of the added arguments are writable `fc_*` controls. |
| Gateway-applicable family inventory | Defer: the packaged/default inventory changes from 258 to 292. Counts alone cannot establish reviewed applicability. |
| Custom-collector family/type inventory | Defer: the inventory grows from 83 to 101 families. |
| Every custom-collector family has an independent type pin | Defer: 18 families lack independently reviewed pins. |

The added arguments are `ai_default_max_tokens`, `ai_default_reservation`,
`ai_objective_strict`, `fc_band_min_share_pct`, `fc_band_queue_pct`,
`fc_band_wait_ms`, `fc_band_weights`, `fc_critical_reserve_pct`,
`fc_llmd_headers`, `fc_shed_queue`, `fc_tenant_wake` and `fc_wake_policy`.
These omissions are not resolved by changing expected lists or counts.
A subsequent intake needs the evidence above and a separate compatibility
review. This review makes no claim about the behavior of a deployed producer.

## Intake of producer revision `00c49706f55dd1ce1372eb3ecadea5b7c6d5f2ad`

The gateway API spec and the metric manifest were re-vendored together from
gateway revision `00c49706f55dd1ce1372eb3ecadea5b7c6d5f2ad` (previously
`b02763e3677e6c970278e734ab977cc63a07fd18`), with `scripts/sync-specs.sh` from
a clean detached checkout. `api/swagger-extras.yml` is unchanged between the
two revisions. No operation or definition was added or removed.

### Service arguments

The spec adds five top-level `serviceArguments` properties, one member of
`mtls_frontend`, and a read-only object. No form offers any of them; a rule
that carries them is edited with the values as read. Each rule below was read
from the gateway source at that revision, not from the spec text.

| Argument | Omitted | Zero | Replace | Refused | Read back | Confirmation rule |
|---|---|---|---|---|---|---|
| `forwarded_for` | false | false | stores what the request carries, so an omitting replace clears it | not fullproxy; not IPv4 TCP; a backend protocol other than `http1`; socket-map mode `both` or `request` | `true`, or absent | as sent; false and absent are equal |
| `prefix_affinity_mode` | create: off; replace: keeps the stored mode | `off` | `off` or `radix` replaces | `null`; `radix` on a rule that is not fullproxy with `sse_mode` and an `fc_mode` of `observe` or `enforce`, or that has P/D, exact KV routing, the persistence selector (`sel` 3), an endpoint picker or an MCP version | `radix`, or absent | as sent; `off` and absent are equal |
| `prefix_affinity_match_pct` | create: the default (20) applies; replace: keeps the stored value | resets to the default | a positive value replaces | `null`; outside 0 to 100 | the value when it is not zero | as sent; zero and absent are equal |
| `prefix_affinity_balance_abs` | create: the default (3) applies; replace: keeps the stored value | resets to the default | a positive value replaces | `null`; outside 0 to 255 | the value when it is not zero | as sent; zero and absent are equal |
| `mtls_frontend.client_ca_cert_id` | no certificate ID | no certificate ID | stored with the object the request carries | under a verifying mode: given with `client_ca_path` or `client_ca_cert_data`, an invalid ID, or a certificate whose usage is not `ca` | as stored | compared as a member of `mtls_frontend` |
| `frontend_tls_effective` | read-only: ignored on input | | | | on a fullproxy rule that terminates TLS | never compared; listed in `READ_ONLY_SERVICE_ARGUMENTS`, so it is not sent |

No `fc_*` field was added, so the flow-control check has nothing to review.

Tests pin that an edit of another field keeps the five writable values: the
replace body and the create body built from a form opened on such a rule, the
form's change set, and a change of one frontend mTLS member. A frontend mTLS
object whose mode is `disabled` is kept as well when the rule was read with
it: the gateway compares the stored object with the request's and takes a
difference as a change of a create-only value, which creates the rule's
endpoint pool again. Only the object the form's mode select fills in on a rule
that has none is left out. A rule stored without a mode reads back with an
empty one; the request leaves that member out.

A second difference found in this intake is closed: since this gateway
revision a replace of a `CHWBL` or `WRR_HASH` rule that changes a create-only
value removes the endpoint pool and creates it again. The edit dialog now
plans such a rule by the gateway's groups: endpoints, allowed sources, the
values the refresh applies, the values the gateway applies alone and the
in-place values keep the pool; any other value is announced as a rebuild.

### Metric families

The manifest grows from 360 to 368 families. All eight added families are
class `default`, packaged and `priority: diagnostic`; no registry entry
references them and no panel shows them.

| Families | Mechanism and type | Activation | Prerequisite |
|---|---|---|---|
| `loxilb_ai_prefix_affinity_decisions_total`, `loxilb_ai_prefix_affinity_learn_total`, `loxilb_ai_prefix_affinity_scan_skip_total` | custom collector; counter, read from `api/prometheus/radix_metrics.go` `Collect` (`CounterValue`) | `DP+C` | a fullproxy AI rule with `prefix_affinity_mode` `radix` |
| `loxilb_proxy_backend_pool_idle_connections`, `loxilb_proxy_tls_handshakes_pending` | `promauto` gauge | `DP+E` | stated as the datapath gate; present at 0 from the first collection |
| `loxilb_proxy_backend_pool_reuse_total`, `loxilb_proxy_backend_pool_unanswered_total` | `promauto` counter | `DP+E` | as above |
| `loxilb_proxy_tls_handshake_drops_total` | `promauto` counter with a `reason` label | `DP+P` | as above; the children are created at start |

Changed expected values, each with its reason:

| Value | Before | After | Reason |
|---|---|---|---|
| Gateway-applicable families | 304 | 312 | the eight added families are class `default` and packaged |
| Custom-collector families | 103 | 106 | the three prefix affinity families |
| Custom-collector counters | 44 | 47 | the same three; gauges (49) and histograms (10) are unchanged |
| Families behind the datapath gate | 193 | 201 | all eight carry `DP` |
| Of those, without a prerequisite | 59 | 59 | all eight state a prerequisite |
| Of those, whose prerequisite only restates the gate | 69 | 69 | the five new prerequisites use another text |

No family that was already vendored changed its type, labels, class,
packaging, mechanism, priority, activation, prerequisite or implementation
status. An absent family is not read as zero: the three prefix affinity
families read as conditional on their rule, and the five others read as
conditional because the manifest states a prerequisite for them, although they
are present whenever the datapath gate is open. That last point is recorded in
`api-spec/KNOWN_CONTRACT_GAPS.json`.

### Not adopted by this intake

No form control, view or panel is added. The surfaces the UI now vendors and
does not serve are recorded in `api-spec/KNOWN_CONTRACT_GAPS.json`, among them
the eight `LB-RADIX-*` contract relations and the `frontend_client_ca_cert_id`
capability. The `BfdEntry.interval` maximum of 4294967295 was recorded there
too; the BFD form now refuses a larger value.

## Intake of producer revision `901db0b645afc47b7ca09d4faf6b887df5c7760e`

The gateway API spec, its extras and the metric manifest were re-vendored
together from gateway revision `901db0b645afc47b7ca09d4faf6b887df5c7760e`
(previously `00c49706f55dd1ce1372eb3ecadea5b7c6d5f2ad`), with
`scripts/sync-specs.sh` from a clean detached checkout. No operation,
definition, property or enum was added or removed, and no type or schema
limit changed. One response is new; the other changes to the two specs are
texts, some of which state behavior more exactly.

### API

| Change | What the UI does |
|---|---|
| `POST /config/tunnel/vxlan` declares 404 for a missing endpoint interface. The gateway already answered so at the previous revision | The error names the endpoint interface that does not exist, and the dialog stays open as typed |
| `BfdEntry`: the minimum interval also holds for an existing session, and every new session needs a `sourceIp` | The form refuses both with a field error before anything is sent |
| `sync` of an IPv4 or IPv6 address: the codes 0 to 5 are described | The table shows each code as text, and 5 (in progress) not as an error |
| A create of a listed firewall rule, mirror or policer answers 409 and changes nothing (a firewall mark made by the gateway is the exception) | The pages stop a listed duplicate before sending |

No service argument was added, so the confirmation rules are unchanged. The
other changed texts need no change in the UI.

### Metric families

No family was added or removed, and none changed its type, labels, class,
packaging, mechanism, priority or implementation status. The counts of
gateway-applicable (312) and custom-collector (106) families are unchanged.

- 69 families had a prerequisite that only restated the datapath gate. It is
  empty now, so the gate decides how an absent one reads.
- `loxilb_lb_conn_count_corrections_total` is present from the start (`E`,
  was `C`): its collector sends one unlabelled value on every scrape. No
  panel shows it.

Changed expected values:

| Value | Before | After |
|---|---|---|
| Families behind the datapath gate | 201 | 201 |
| Of those, without a prerequisite | 59 | 128 |
| Of these, read as missing when absent with the gate open | 47 | 114 |
| Of these, read as not yet used when absent with the gate open | 12 | 14 |
| Of those, whose prerequisite only restates the gate | 69 | 0 |

What an operator sees: on the Security page and in the proxy pools of the QoS
page, an absent metric of these families read "None reported". With the
datapath up it now reads "Missing", or "None since start" for L4 error
events; with the datapath down it reads "Not available".

### Contract gaps

Closed: the prerequisites that only restated the gate, and the picker
connection state, which the rule detail view already showed. Closed since: the
BFD limits, which the form now checks, and the `sync` codes of IP addresses,
which the table now shows as text. The `sync` codes of a mirror were added
since, and closed by the next intake.

## Intake of producer revision `416275b4cfc4c9e9731fd98a1da29b80a07b5cb1`

The gateway API spec was re-vendored from gateway revision
`416275b4cfc4c9e9731fd98a1da29b80a07b5cb1` (previously
`901db0b645afc47b7ca09d4faf6b887df5c7760e`), with `scripts/sync-specs.sh` from
a clean detached checkout. The extras and the metric manifest are the same at
both revisions. Only the mirror paths and definitions changed: the gateway now
creates a SPAN attached to a port and refuses every other mirror.

### API

| Change | What the UI does |
|---|---|
| `mirrorInfo.type` accepts 0 (SPAN) only; 1 (RSPAN) and 2 (ERSPAN) are refused | The form lists RSPAN and ERSPAN disabled with the reason |
| `targetObject.attachment` accepts 1 (port) only | The form already offered the port only |
| `mirrorInfo` and a `port` of at least one character are required | The form already sent both, and cannot be submitted without a port |
| A VLAN, an address or a tunnel ID other than 0 or empty answers 400 | The form keeps these fields locked and never sends them |
| `POST /config/mirror` declares 422, and the delete no longer declares 409 | A 422 is shown as an invalid request, and the dialog stays open as typed |
| `MirrorGetEntry.sync` states the codes 0 to 5 | The table already shows these texts |

RSPAN is withdrawn for plain loxilb too, whose spec still lists it. loxilb
refuses an RSPAN with a VLAN and programs one without a VLAN like a SPAN, so
nothing that worked is lost.

A mirror that is already stored as RSPAN or ERSPAN keeps its name in the list
and its detail view. A stored mirror without a destination port copies nothing;
the page shows the empty port and does not flag it.

### Subset contract

The gateway spec is no longer a superset of the loxilb spec in the two enums
above. `src/api/loxilb-subset.contract.test.ts` names these two exceptions by
path and value and pins both sides; any other missing value still fails. The
capability map lists only what the gateway adds, so it does not show them.

### Contract gaps

Closed: the `sync` codes of a mirror. The other gateway entries are unchanged
and name the new revision.

## Intake of producer revision `9ca91954020994e81faddda140498d609411139e`

The gateway API spec was re-vendored from gateway revision
`9ca91954020994e81faddda140498d609411139e` (previously
`416275b4cfc4c9e9731fd98a1da29b80a07b5cb1`), with `scripts/sync-specs.sh` from
a clean detached checkout. The extras and the metric manifest are the same at
both revisions. Two descriptions changed; no path, field, type or limit did.

### API

| Change | What the UI does |
|---|---|
| `api_key_auth` `required` also accepts the key as the Authorization Bearer value when no usable `X-Api-Key` is sent | The help text of the policy says so for a newer gateway |
| On the JWT modes and in the other cases the spec lists, one read with more than one HTTP/1.1 request answers 400 | Nothing; an answer to API clients |
| A reservation larger than `tokens_per_min` can ever hold answers 429 `token_reservation_too_large`, without `Retry-After` | Nothing; an answer to API clients |

### Behaviour changes since `v0.9.9.2` that the sections above do not name

They arrived with earlier revisions, mostly as changed descriptions. The UI
supports `v0.9.9.2` and newer, so its texts hold for both.

| Change | What the UI does |
|---|---|
| Fullproxy rules on one listener must agree on `connectionLimit`, `timeoutTcpInspect`, `timeoutMemberConnect` and `timeoutMemberData` | Not compared before sending; the rule page shows the gateway's sentence, which names the argument. No control for the two member timeouts; recorded as a contract gap |
| The same for the TLS versions and ciphers, HSTS and the client-certificate arguments | As above; no control for the TLS versions, the ciphers, HSTS, the client CRL path and a client CA given inline or by certificate ID |
| A rule that repeats host, path and model with another `path_match_mode` is refused | An edit tells the operator to delete the rule first; a create is sent, and the gateway's sentence is shown |
| `sockMapMode` `both` and `request` are refused on a listener that routes each request | No control; recorded as a contract gap. The gateway's sentence is shown |
| `timeoutTcpInspect` also bounds the TLS handshake, as a separate window | The help text says so for a newer gateway |
| The per-user rate-limit list returns the model limits | The column shows them; its tooltip says that an older gateway leaves them out |
| `port` and `portMax` outside 0 to 65535 are refused | The form already checks the port range |
| A certificate that a rule uses to verify clients cannot be deleted | The delete form names the rule |
| `DELETE /config/bgp/neigh/{ip}` accepts a missing `remoteAs` | The UI always sends it, as `v0.9.9.2` needs it |

### Contract gaps

New: the arguments that must agree between the rules of one listener and have no
control in the form. The other gateway entries name the new revision; one of
them now mentions the certificate delete form.

## Local browser regression versus integrated qualification

Run `npm run test:browser-local` for the real Process page and DataGrid with
fixture server-facing hooks. It uses a loopback-only Vite server, blocks
nonlocal browser requests, and requires no credentials or testbed setup.
Selection uses real pointer actions followed by retrying checkbox and detail
panel assertions; it also checks deselection, refresh and successful emptiness.
The same selection helper is used by the standard integrated Process spec.

This is local UI regression evidence. It does not validate process collection,
management authentication, a packaged deployment or a live backend. Integrated
E2E remains a separate testbed workflow. Earlier partial reruns cannot be added
together and reported as a fresh full-suite pass; skipped cases and CLI/UI
coverage gaps retain their original evidence boundaries.
