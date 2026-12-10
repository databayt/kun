# Account recipes

A recipe is one JSON file per service in `services/<id>.json`: how an organisation, person or brand
signs up, logs in, gets keys, shares access, renews and proves the account works, plus the dated
lessons learned doing it. Recipes are public and entity-neutral; the shape is `schema.json`.

## Placeholders

`{org.name}` `{org.domain}` `{org.mailbox}` `{person.name}` `{person.handle}` `{person.email}`
`{brand}` (the brand id, e.g. `mkan`) `{brand.id}` `{brand.name}` `{brand.handle}` `{BRAND}` (the id uppercased, non-alphanumerics to `_`)
— filled at plan time from the private entity profile. Env var names carry `{BRAND}` (for example
`FACEBOOK_PAGE_ACCESS_TOKEN_{BRAND}` becomes `..._MKAN`); prose may use `{brand.name}`.

## Three layers

| Layer | Where | Public |
| --- | --- | --- |
| Recipes | `kun/.claude/accounts/services/*.json` | yes |
| Entity profile | `~/.claude/state/entity.json` (org, person, brands, mail) | no, per machine |
| Ledger | `~/.claude/accounts.json` (what exists, owner, keychain pointers, renewAt) | no |

### The entity profile, exactly

`~/.claude/state/entity.json` (private, per machine; `account.mjs init` writes it):

```json
{
  "slug": "acme", "keychainService": "acme",
  "org": { "name": "Acme", "domain": "acme.test", "owner": "<handle>", "mailbox": "hi@acme.test",
           "mail": { "provider": "namecheap-private-email", "mailboxes": ["hi@acme.test"], "imapHost": "mail.acme.test" } },
  "person": { "name": "…", "handle": "…", "email": "…", "login": "…" },
  "brands": [ { "id": "cakes", "name": "Cakes", "handle": "cakes.test" } ],
  "departments": ["sales"]
}
```

`org.mailbox` falls back to `org.mail.mailboxes[0]`. Keychain naming, everywhere: service =
`keychainService || slug || "kun"`, account = the env var name, ledger pointer `<service>/<ENV>`.

Secrets live only in the OS credential store; the ledger holds pointers `<service>/<account>`.

## Add one

1. Copy a similar recipe, set `id` (kebab, equals the filename), `category`, `owners`, `identity`, `cost`.
2. Write `signup.steps`, `login`, `keys` as short imperative lines a small model can run one by one.
   Mark every human-only point in `signup.gates` (captcha, sms, payment, kyc, public-post,
   owner-approval, anti-bot), not in prose. Set `adapter` where a task adapter exists.
2b. Optional `needs: ["<recipe-id>"]` lists recipes that must be recorded first (plan prints
   `0b) Needs first`), and `proof` is the real test printed after verify (e.g. a test post read back
   and removed). `public-post` marks only steps that publish content; account or page creation
   is `owner-approval`; a zone/nameserver change is always an owner-approval step.
3. `verify` uses env var names only (`$VAR`); a `cli.probe` can stand in for it.
4. Add each lesson as `{ "date": "YYYY-MM-DD", "text": "..." }`, stated generally.
5. Validate against `schema.json`, then run the never-list grep below.

## Never in a recipe

A phone number, street address, personal email, real account, app, user or page id, ticket number,
token, password, or a login-only alias. Where the owning identity is uncertain, stay generic and
add the gotcha "verify which identity owns the console before creating resources".

Check before committing: grep the folder for phone-number shapes, personal mail domains, 12+ digit ids and
token prefixes; the result must be empty.
