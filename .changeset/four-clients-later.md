---
"@kaperkunde/hasura": major
---

`@kaperkunde/hasura/client` now needs `@apollo/client` 4 (`^4.3.12`); version 3 no longer works. `passingFailure` reads Apollo 4's errors, so a pending write is still retried through a 5xx or a dropped connection and still let go when Hasura refuses it.

To migrate: install `@apollo/client@^4.3.12` and `rxjs@^7.3.0` (a peer dependency of Apollo 4), and follow Apollo's own migration guide for the app's code. In short, React hooks and `ApolloProvider` come from `@apollo/client/react`, `ApolloClient` takes no type argument (`UserConnection["client"]` is a plain `ApolloClient`), and errors arrive as themselves instead of an `ApolloError` with `networkError` and `graphQLErrors`. An error your own `getToken` throws also arrives as itself: `passingFailure` retries it only if it looks like a network failure (a `TypeError` from fetch, a timeout), so throw one of those for a failure that will pass. The `/server` and `/sync` entries do not change.
