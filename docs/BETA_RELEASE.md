# Community beta release gate

Candidate: 0.1.0-beta.1-rc.1

The beta is an exploratory, local-only community preview. It is not a production memory service, a medical device, a real account system, a shared notebook, or a dependable reminder system.

## Before promoting the candidate

- [ ] Review changes on a separate branch and retain the last known-good deploy.
- [ ] `npm test` passes on the candidate; Netlify preview completes and scans for exposed secrets.
- [ ] Verify the public site only publishes `public/`; no credentials, personal data, private deployment files, or backend connections.
- [ ] Confirm non-production preview visibility or apply preview-only protection if available. Treat previews as public until verified; use fictional examples only.
- [ ] On physical iPhone Safari (including home-screen install if tested), Android Chrome and desktop, confirm first-run, text capture, reload, memory search, journal interruption recovery, reminder display, simplified mode and restoration of the regular layout.
- [ ] With keyboard-only navigation, zoom, and an available screen reader, check core flows, readable labels, focus, save/error feedback, and ability to exit or recover from interruptions. Record devices and assistive technology not tested.
- [ ] With fictional data only, verify export/restore behavior, error messages on storage failure, and that no unsupported notification or sync feature promises delivery.
- [ ] Check the public feedback route and private-reporting instructions; no telemetry or personal records collected by the app. Testers should never submit real memories or identifying photos.
- [ ] Document issues and unresolved limitations, obtain maintainer approval, then merge to main and verify the published build and live site.
- [ ] Monitor sponsored hosting usage and keep auto-recharge disabled. Revert to the previous known-good deployment if a regression reaches production.

## Scope

Do not introduce real accounts, cloud sync, real reminder delivery, private/shared authorization, or production migrations in this release. Those need separate backend design, consent and isolation testing.

The [tester guide](../public/beta-testing.html) offers optional, low-pressure steps using fictional data. Beta status is earned by the checks above; the candidate name alone does not mean they have passed.
