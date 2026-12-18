# Email first — official addresses before any other account

Every person and every department gets an address on the org domain **before** anything else is
signed up. Every later account then uses it, and the entity owns its own recovery trail.

## The order for a new person

1. Create `<handle>@{org.domain}` as an **alias** on the **members mailbox** (the second entry of
   `org.mail.mailboxes`). Then sign up everywhere else with that address (`signup.md`).
2. Departments get `<dept>@{org.domain}` as aliases on the **departments mailbox** (the first
   entry). Brands use `<brand>@{org.domain}` on the same first mailbox.
3. **Aliases only for now** (free, Namecheap Private Email). No new paid mailbox slot without
   asking: that is a payment gate.
4. Record each alias, no secret involved:
   `account.mjs record namecheap-alias-<alias-local> --owner person|org --notes "alias on <mailbox>"`
   (`person` for a member, `org` for a department or brand).

`account.mjs email plan [--members a,b] [--departments x,y]` does the arithmetic offline: it reads
`entity.json` (mailboxes, departments) and `machines/*.json` (each teammate's login and
departments), prints every alias needed and its mailbox, and flags a mailbox that would pass the cap.

## Where aliases live

- Aliases are created in the provider's panel (Namecheap Private Email has no API) through the
  vault Chrome, **on the org owner's Mac only** (`identity.md`). Open your own page, never touch
  his tabs; the login is already in the vault (`login.md`).
- **Cap: 10 aliases per mailbox.** Departments on the first mailbox, members on the second. Need
  more? Ask before buying a slot.
- The entity profile lists the mailboxes: `org.mail.mailboxes` in `~/.claude/state/entity.json`.

## Reading the codes

A sign-up sends a confirmation code or link to the new alias. The org owner's Mac reads it from
the shared mailbox, read-only (nothing is marked seen):

```bash
bash ~/kun/.claude/scripts/mail-code.sh --imap <mailbox> --to <alias> --from <sender-domain> --minutes 15 --wait 180
```

- `--imap <mailbox>` reads INBOX and Junk over IMAP/TLS: host `org.mail.imapHost`, password from
  Keychain service `privateemail-imap`, account = the mailbox address. `--to <alias>` selects a
  teammate's alias on the shared mailbox (To / Delivered-To / X-Original-To).
- Without `--imap` the script reads the founder's own inbox through Mail.app (unchanged).
- If the signup address has no reader (not on the org domain, not a listed mailbox), the plan adds
  a `[YOU]` line: ask the person for the code. Never assume.
- If a teammate prefers a personal address, add a per-alias forward rule and verify it live
  before relying on it.
- Print only the newest code or link, never a whole email. Facebook mails carry a street/ZIP
  footer; take the code from the subject.

## Gotchas

- **Outbound mail is blocked account-side** (Namecheap SMTP, support ticket NC-QNJ-2432 open;
  authentication error 535). Nothing in this flow sends mail. Do not retry sends, and do not
  promise an alias can reply.
- A catch-all mailbox may receive other aliases' mail; search by the `To` alias.
- Domain and inbox health (SPF, DKIM, DMARC, renewals) is the `domains` skill, not this one.
