# Execution and recovery

## Workflow format

A workflow is a JSON object with `name`, `sample`, `nodes` and `edges`. See the [complete order example](../mamad_flow/templates/01-orders.json) under the `flow` property. Import the inner object. A workflow supports up to 60 nodes and 150 directed edges. There is one trigger. Duplicate edges, cycles, unknown settings and edges into the trigger are rejected. You can save incomplete drafts. Every non-trigger needs an incoming edge before launch.

| Expression | Result |
| --- | --- |
| `{{ input.amount }}` | Original amount with its JSON type |
| `{{ data.total }}` | Value inherited along the current path |
| `{{ steps.format.reference }}` | Output of the executed step whose ID is `format` |
| `Order {{ input.items.0.id }}` | Text with the first item's ID interpolated |

Paths only read JSON fields and array indices. Substitution runs once. Missing fields fail a step, except when explicitly testing for existence. A step receives the original input overlaid by the accumulated data from each incoming path that actually ran. A condition emits `yes` or `no` and a boolean `matched`. The engine executes a join once if any incoming edge is selected. Later edges in the stored array win on key collisions. Use explicit `steps` references to resolve ambiguity. A skipped step has no output.

## Queue and recovery

A file lock allows one server per data directory. A single worker claims queued runs in order. A long delay or network wait also delays later runs. SQLite stores the graph and input at submission time. Later edits leave queued runs unchanged. The scheduler uses elapsed intervals, queues at most one catch-up per overdue flow on restart and advances the next due time in the same transaction. The queue holds 100 pending runs. A full queue returns HTTP 429 and leaves overdue schedules pending.

Each completed step commits its output. A Save record step commits the local record in the same transaction. On restart, interrupted runs are marked failed. A resume creates a child run that copies successful outputs, selected ports and the original graph and payload. The worker evaluates unfinished steps only. A parent can have one direct child. Resume the last attempt to continue a chain. A new run is appropriate after changing the graph, inputs or referenced connections.

HTTP 429, server errors and transport failures can retry up to three times after 1, 2 and 4 seconds. The default is zero retries. HTTP POST and PUT use a stable `Idempotency-Key` per run lineage and step. Correct handling depends on the destination. A network timeout, crash or cancellation can leave delivery uncertain. In particular a synchronous SMTP send can finish after cancellation. Check the recipient or service before resuming. Stopping a run never rolls back prior effects.

## Operational limits

- Graphs are limited to 384 KiB. Webhook bodies, samples and individual data contexts have a 128 KiB limit. Connector responses are limited to 100,000 decoded bytes. Webhooks require a JSON object.
- The editor lists the last 100 runs, 100 versions and 250 records per workflow. JSON record download contains that displayed window. Deleting a workflow deletes all of its history. Back up the data folder before deletion.
- Connections bind to fixed operator-configured destinations. HTTPS redirects are disabled. Keep tokens out of URLs and payload fields. Only allow trusted endpoints. Watch for reflected private values in service responses.
- Third-party plugins execute as the current OS user, including in test mode. Use only code you trust. Install and explicitly allow a plugin at startup before enabling it in the local library.
- The workspace session header and host checks reduce accidental cross-origin access. Anyone with local access can load a session. Use a private machine. No public webhook relay or hosted marketplace is included.
