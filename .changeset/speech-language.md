---
"@kaperkunde/tokens": minor
---

`SpeechRequest.language`: the BCP-47 tag of the text read aloud (`"nl-NL"`),
optional, so a short word such as "de tuin" is not read with the phonetics of a
guessed language. `createTokenCenter().speech()` sends it in the request body
unchanged. The center canonicalises it (a string of at most 35 characters that
`Intl.getCanonicalLocales` accepts, else `invalid_request` with path
`language`), tells a Realtime voice the language and sends an ElevenLabs Turbo
or Flash v2.5 voice its base language; other voices ignore it. Leaving it out
behaves exactly as before (Token Center contract change 84).
