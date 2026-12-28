# Remember Together
**A noncommercial, accessibility-focused memory assistant.**

Remember Together aims to reduce the cognitive burden of everyday life for people with memory difficulties, including acquired brain injuries. It should adapt to people, rather than ask people to adapt to it. The goal is to support independence and meaningful human connection, not to replace either.

## Community preview (beta candidate)

This repository is a clean, self-contained starting point for open collaboration. It contains fictional example entries and a browser-local simulation of features from the application. It is **not** the private production service.

Try quick capture, memory search, daily journal, reminders, customizable appearance, Simplified Mode, guided routines, and other everyday-support tools. The interface is intentionally adult-oriented and avoids streaks, rankings, pressure, and memory testing.

**Important limitations:** Sharing is simulated; no other person receives data. There are no real accounts, cloud sync, cloud video uploads, or delivered push notifications. The preview stores changes in the current browser without encryption or automatic backup. Clearing site data or using a different browser can remove access to them. Do not put sensitive information in this preview or depend on it for important tasks. It is not a medical device or a substitute for clinical care.

## Try the candidate

Use the [beta testing guide](public/beta-testing.html) and share a fictional-data-only observation through GitHub Issues. See the [beta release gate](docs/BETA_RELEASE.md) for what remains to be verified. This candidate is not a finished beta release.

## Run locally (no database or paid services)

1. Download or clone this repository.
2. With Node.js 20 or newer, run `npm start` from the repository directory. No `npm install` is needed.
3. Open http://127.0.0.1:8000 in your browser. Try the fictional records, then create a practice entry.
4. Stop the server with Ctrl+C.

Node.js 20+ is sufficient for the automated checks: run `npm test`. There are no npm dependencies. No credentials or environment variables are required.

## Contribute

We welcome accessibility testing, feedback and fixes. Start with the [source map and developer guide](docs/DEVELOPMENT.md). Read [CONTRIBUTING.md](CONTRIBUTING.md) and the [Code of Conduct](CODE_OF_CONDUCT.md). Please use only fictional examples in issues, screenshots, tests and pull requests. Report security/privacy issues privately using GitHub's private vulnerability-reporting feature if available; see [SECURITY.md](SECURITY.md).

The next milestones are improved mobile and assistive-technology testing, better recovery/export safeguards, and a separately designed multi-user backend with verified consent and access isolation. Real shared spaces and accounts will not be enabled until those safeguards are tested.

## Hosting

The preview can be hosted on static hosting without a database, serverless functions or scheduled jobs. The Netlify configuration publishes only `public/`. The app includes the visible attribution [This site is powered by Netlify](https://www.netlify.com/). Follow the [hosting checklist](docs/DEVELOPMENT.md#host-a-preview) to publish a separate community preview.

## License

MIT. The project itself is noncommercial; the MIT license permits reuse under its terms, including commercial reuse.
