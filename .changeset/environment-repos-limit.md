---
"@kaperkunde/agent-sessions": minor
---

`provider_info` says whether a provider's environments hold repositories:
`limits.environment_repos` is the most `repos` that `create_environment` takes, 10
with `environments.repos` and 0 without. It is read from that member, so a backend
sets nothing more. A client should go by it and not by whether `create_environment`
has the argument, which is in every provider's schema now. In `ProviderInfoSchema`
it is optional: a provider on an older version leaves it out.
