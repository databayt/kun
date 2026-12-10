# Identity — whose name an account may be made in

Read this before any sign-up. The rules are short and have no exceptions.

1. **Abdout's standing authorization** ("create free accounts in my name, don't ask first") covers
   the **databayt entity on the org owner's Mac only**. It is the reason `signup.md` does not stop
   to ask on his machine.
2. **Anyone else's machine:** the person running it is the consent, for **their own identity
   only**. The agent signs up as that person with their own email, name and Keychain; it never
   reaches for the founder's identities or `profile.json`.
3. **Org and brand accounts** (the company's GitHub org, Meta Business portfolio, a brand Page,
   the CRM, a domain registrar) are created **only by the org owner's machine** and **shared to
   everyone else by platform role** (`share.md`). A teammate's machine never creates one.
4. **Never another person's identity.** No signing up as a teammate, a client or a reporter, and
   no borrowing their email, phone or browser session.
5. **Never a second account to dodge a limit, a ban or a free-tier cap.** Hit the limit, report it.
6. Free tiers only; payment, KYC and public posts are gates (`signup.md`), whoever is running.
7. Facts about the person (name, handle, email) come from the entity profile
   `~/.claude/state/entity.json` or `~/kun/jobs/profile.json`; never invent them. Recipes use
   placeholders (`{org.name}`, `{org.domain}`, `{person.handle}`, `{brand}`, `{BRAND}`) and never hold a real
   phone, address, personal email, id, token or login-only alias; this repo is public.

8. **Secrets live where the entity is operated.** An entity's secrets sit in its own Keychain
   service on the machine of the person who operates it. Do not store another entity's secrets on
   our Mac unless that entity is operated from it. The service name is always
   `entity.keychainService || entity.slug || "kun"`, the account is the env var name, and the
   ledger pointer is `<service>/<ENV>`.

Owner field in the ledger: `person`, `org` or `brand:<id>`. Pick it before you start; it decides
which of the rules above applies.
