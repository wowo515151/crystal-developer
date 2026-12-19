# Chain A completed-result reuse

The optional `createCachedChainAExecutor` owns a process-local cache for the fixed finite-point projection and pair-distance histogram. Existing `executeChain` calls do not enable it. A host may retain the returned executor and call `execute` again with a definition and geometry inputs. The returned chain evidence keeps its existing shape.

Keys bind the complete node, method, chain schema, host module instance, source geometry and parent identity. A changed parent invalidates its descendants even when a projected value happens to be equal. Unchanged branches may reuse their completed values and original receipts. The host can inspect bounded counters with `snapshot` and clear retained entries with `clear`. Clearing also prevents in-flight runs from repopulating the previous generation.

The default limits are 32 entries and 1 MiB of canonical serialized keys and results. Host options may lower or raise the entry limit up to 64 and may not exceed 1 MiB. Least-recently-used entries are evicted. These bounds describe serialized storage, not JavaScript heap usage.

The shared executor still validates inputs, schedules work and enforces deadlines. Only successfully returned complete runs can populate the cache. Cancelled, timed-out, failed or unsettled work cannot publish entries. An uncooperative task retains its scheduler slot until settlement or trusted hard-stop acknowledgment. Imported or reopened evidence has no cache-seeding interface and remains untrusted. This feature does not establish chemical identity, scientific qualification or durable reuse.
