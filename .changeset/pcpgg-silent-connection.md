---
"@kaperkunde/pcpgg-protocol": patch
---

The connector reconnects by itself after a connection that dies without being closed (packets lost, or the computer moved to another network). It used to wait for the socket's `close` event, which then never comes, and kept reporting `online`.

- With the default settings it notices silence within 50 seconds (two ping intervals) and dials again about a second later.
- An attempt that is not online within 20 seconds is given up and tried again.
- Nothing a given-up socket still sends or reports touches the connection that took its place.
- `stop()` finishes within 3 seconds, also on a dead connection.

The wire protocol, the relay and the options stay as they are. Apps change nothing.
