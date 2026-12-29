---
"@kaperkunde/pcpgg-protocol": patch
---

The connector reconnects when its line to pcp.gg goes dead. Before, a silence
of 2.5 pings made it call `close()` and wait for the close event, which Node's
WebSocket only sends once the relay answers the closing handshake: over a dead
line that is when TCP gives up, a quarter of an hour or more, and all that time
the status said `online` and no retry was scheduled. Now a silence marks the
tunnel `offline` at once ("pcp.gg stopped answering."), schedules the next
attempt and leaves the old socket behind; whatever that socket does later (its
close, a late message) is ignored, so it cannot touch the attempt that replaced
it. A relay that does not accept the WebSocket within `openTimeoutMs` (30 s)
counts as unreachable, and a graceful close (`stop()`, a protocol error) waits
for the relay at most `closeTimeoutMs` (5 s). `stop()` called twice returns the
same promise.
