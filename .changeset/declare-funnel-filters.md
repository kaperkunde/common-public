---
"@kaperkunde/stats": patch
---

`syncConfig` declares a funnel's filters in the form the Token Center takes
(`equals`, one value to keep). They were sent as the app wrote them, and the
center refused the whole declaration for it, so an app with any filter had no
funnel and no pages on the dashboard.

A filter with `include` and one value is sent as it is meant. One with
`exclude`, or with several values, has no form at the center: it is left out,
reported to `onError`, and the funnel is declared without it. To get such a
filter back, name the value to keep: `include: ["new"]` in place of
`exclude: ["existing"]`.

`StatsConfigRequest` and `StatsConfigView` carry the new wire types
`StatsFunnelDefinition` and `StatsFunnelFilter`, and the test sink answers 400
to a filter the center would refuse.
