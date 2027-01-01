---
"@kaperkunde/hasura": minor
---

`kk-hasura sync`, with and without `--check`, now fails when two folders in `migrationsDir` share a version, and names them. The app's own migrations count, and so do those sync is about to write; nothing is written then.

If the check starts to fail after this update, give one of the named migrations its own version. A database that already recorded the old version will see the renamed migration as new: where its SQL has run there already, mark it as applied (`hasura migrate apply --version <version> --skip-execution`) instead of running it again. Where a package's migration meets one of yours that creates the same objects, list the version in `adopted` instead.
