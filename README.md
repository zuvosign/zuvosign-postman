# ZuvoSign API for Postman

The ZuvoSign API as a Postman collection, made from the OpenAPI document, with two environments.

* `collection/zuvosign.postman_collection.json`: "Run in order", a walk through the API in test mode (35 requests that
  save the ids the next ones need and check their answers), then every operation of the reference by topic, each with
  an example body and saved example answers.
* `environments/zuvosign.postman_environment.json`: the API at `https://api.zuvosign.com`.
* `environments/zuvosign-local.postman_environment.json`: a local test server.

## Use it

1. Make a test key in ZuvoSign, Developers, API keys (it starts with `zs_test_`), with every permission. Test mode emails nobody.
2. In Postman: Import, then the collection and the environment. Pick the environment "ZuvoSign" at the top right.
3. Paste the key into the environment's `api_key` (a secret variable). Never put a key in the collection.
4. Open "Run in order" and run the folder. Every request should pass its tests.

From the command line with Newman:

```
npx newman@6.2.3 run collection/zuvosign.postman_collection.json -e environments/zuvosign.postman_environment.json \
  --env-var "api_key=$ZUVOSIGN_API_KEY" --folder "Run in order"
```

A live key (`zs_live_`) is refused unless you set `allow_live` to `true` in the environment.

## Keep it up to date

`node scripts/generate.mjs` makes the files again from `openapi.json` (the API's OpenAPI document, the same as
https://zuvosign.com/developers/openapi.json); `npm run check`
fails when a committed file is out of date, checks the collection against Postman's collection schema v2.1.0
(in `schemas/`) and checks that every operation is present with examples.

Docs: https://zuvosign.com/developers/docs. Help: https://zuvosign.com/contact.

MIT licence (see LICENSE).
