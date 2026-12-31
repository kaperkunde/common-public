# @kaperkunde/pcpgg-protocol

[pcp.gg](https://pcp.gg)'s tunnel, shared by the relay (in pcp.gg) and the
connector that runs inside [PCP](https://github.com/kaperkunde/pcp).

| Import                                 | What it is                                                                                                                                                             |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@kaperkunde/pcpgg-protocol`           | The wire protocol: frames, the stream multiplexer, the control messages, `PROTOCOL_VERSION`                                                                            |
| `@kaperkunde/pcpgg-protocol/connector` | `startConnector`: dials out to the relay and answers each connection by dialling PCP. No dependencies beyond Node 24; a target may be a function, looked up per stream |
| `@kaperkunde/pcpgg-protocol/relay`     | `createRelay`: routes encrypted connections by name (SNI) without terminating TLS, answers ACME HTTP-01 challenges, and asks a `Directory` whose key is whose          |

The relay's `Directory` (how the pcp.gg app is reached, and with what secret)
stays with the app: this package holds only the interface.

## When a connection drops

The connector pings the relay every 5 seconds. It sits out a stall of up to 15
seconds and gives a dead connection up within 20, then dials again. Streams
that were open end with it, on both sides, and nothing is replayed: a request
without an answer may still have been carried out.

Both sides say how a connection ended, in counts and times only:

- The connector calls `onConnectionEnd` with the `reason` (`closed`, `silent`
  or `timeout`), the close code, `silentMs` and the number of open `streams`,
  and logs the same in one line.
- The relay logs `tunnel.down` (`reason`, `code`, `silentMs`, `streams`) and
  `tunnel.replaced` (`silentMs`, `streams`). Replaced after a long silence is a
  connection that had died; replaced without one can be two connectors with the
  same key.

## Rules this code keeps

pcp.gg promises it cannot read what passes between an assistant and an
owner's PCP. The relay therefore never terminates TLS for an owner's name,
port 80 forwards only the ACME challenge, and nothing logs a connection's
address or bytes. A change that touches any of that changes pcp.gg's
`/security` page and privacy notice in the same release.

A protocol change bumps `PROTOCOL_VERSION`, gets a test here, and is a major
version of this package: PCP and pcp.gg take it together.
