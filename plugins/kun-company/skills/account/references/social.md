# Social — brand pages and what each platform lets you do

Pages are **brand** accounts (`owner: brand:<id>`), created only by the org owner's Mac and
shared by role (`identity.md`, `share.md`). This file is account creation and tokens. Wiring a
Page into the publishing pipeline (env, the four code files, the proof post) is the `facebook`
skill; copy is `draft`, delivery is `publish`.

## Meta (Facebook + Instagram)

- One **Meta Business portfolio** owns the brand Pages and the app. Search Pages by **id**, never
  by name (a name returns look-alikes in other countries). Two portfolios with the same name
  hide a Page from the one you can see: read `GET /{page}?fields=name,business` to learn the
  owner.
- The Meta app must be type **Business**. A **Consumer** app can never request Pages
  permissions ("Invalid Scopes"), and the type cannot be changed after creation.
- Publishing runs on a **System User** token (type `SYSTEM_USER`, `expires_at: 0`), not a human
  login. Two gates, in order: the portfolio must own the app (Business settings -> Accounts ->
  Apps), then the System User needs an explicit app role (_Manage app_), else the token wizard
  says "No permissions available" with no hint why.
- Page tokens derive from it: `GET /{page}?fields=access_token`. They cannot be revoked
  individually; revoking the System User's tokens kills every sibling brand. Only do that after
  a leak, on purpose.
- Verify any token: `debug_token` must show `type: PAGE` (or `SYSTEM_USER`) and
  `expires_at: 0`; a personal grant also has `data_access_expires_at`, renewed by re-consenting
  (Edit settings in the dialog) before it lapses. The canary warns 21 days ahead.
- **Adding a new Page to an app that already has Pages:** Generate Access Token silently
  re-issues the old grant. Use **Edit settings** in the dialog, Select all, Save; never revoke the
  app to "start clean". Full steps: `facebook`.
- Adding a Page to a portfolio is a checkpointed action (two-step verification mid-flow).
- Secrets go to Keychain (`keychain` skill), never a tracked file. A token shown in a Meta UI
  is exposed: offer rotation.
- **Instagram** posts through the Page link. Linking trap: Business Suite's _Connect Instagram_
  uses whichever IG account the default Chrome profile is signed in to; sign the target account in
  first (Switch), link, then switch back, or you steal another brand's link. Needs
  `instagram_basic` + `instagram_content_publish` and a Business/Creator account.
- Codes for these sign-ups arrive at the brand's org alias (`email.md`).

## Other platforms

| Platform | Lesson                                                                                                                                                                                                                                                                                                                                               |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| TikTok   | The web sign-up is bot-flagged: create the account in the **phone app**. The developer app starts as a draft with a sandbox target; before review drop unneeded scopes (`video.upload`), rotate the sandbox secret, and use a private brand account as the demo. Jobs that need a long login run in their own headless Chrome (global `browser.md`). |
| X        | Accounts only, **no API spend** (his choice).                                                                                                                                                                                                                                                                                                        |
| LinkedIn | Publishing needs an app plus the **Community Management API**, which waits on a review (mail goes to the social@ alias). Start with a showcase page.                                                                                                                                                                                                 |
| YouTube  | Google identity; create under the brand's Google account.                                                                                                                                                                                                                                                                                            |

## Pace and rules

- Pace one new platform account per brand per day; new accounts get flagged when created in bulk.
- Never solve a CAPTCHA; the gate rules of `signup.md` apply (CAPTCHA, SMS, public posts).
- Never print a code or token: enter them through a CDP script reading a file or Keychain.
- Public docs carry handles only, never ids, tokens or phone numbers.
- Brand handle is chosen by the owner; do not invent one.
