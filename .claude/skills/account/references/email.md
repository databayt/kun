# Email first — official addresses before any other account

Every person and every department gets an address on the org domain **before** anything else is
signed up. Every later account then uses it, and the entity owns its own recovery trail.

## The order for a new person

1. Create `name@{org.domain}` as an **alias** on the org mailbox. Then sign up everywhere else
   with that address (`signup.md`).
2. Departments get `dept@{org.domain}` the same way (sales, marketing, support, ...).
3. **Aliases only for now** (free, Namecheap Private Email). No new paid mailbox slot without
   asking: that is a payment gate.

## Where aliases live

- Aliases are created in the provider's panel (Namecheap Private Email has no API) through the
  vault Chrome, **on the org owner's Mac only** (`identity.md`). Open your own page, never touch
  his tabs; the login is already in the vault (`login.md`).
- **Cap: 10 aliases per mailbox.** The first mailbox (hi@) already holds 3. Nine members plus
  departments exceed one mailbox, so: **departments on the first mailbox, members on the second**
  (the sales@ mailbox). Need more? Ask before buying a slot.
- The entity profile lists the mailboxes: `org.mail.mailboxes` in `~/.claude/state/entity.json`.

## Reading the codes

A sign-up sends a confirmation code or link to the new alias. The org owner's Mac reads it:

```bash
bash ~/kun/.claude/scripts/mail-code.sh --from <sender-domain> --minutes 15 --wait 180
```

- Today `mail-code.sh` reads the founder's hotmail via Mail.app. **Coming (wave 2):**
  `--imap <address>` (the provider's IMAP host, password from Keychain `privateemail-imap`) and
  `--to <alias>` so the org Mac reads a teammate's code from the shared mailbox. Until then read
  the mailbox by IMAP by hand (check hi@ via IMAP, not Mail.app) and print only the code.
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
