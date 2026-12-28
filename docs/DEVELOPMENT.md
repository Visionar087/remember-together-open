# Developing Remember Together

## Start from a clean copy

Install Node.js 20 or newer, then run:

```sh
git clone https://github.com/Visionar087/remember-together-open.git
cd remember-together-open
npm test
npm start
```

Open http://127.0.0.1:8000. Nothing needs to be installed with npm. There are no
environment files, credentials, database migrations, or build steps.
Use a fresh browser profile to test first-run behavior.

## Find your change

| Path | Role |
| --- | --- |
| `public/index.html` | App sections, labels, forms, and dialogs |
| `public/style.css` | Themes, layouts, and responsive styling |
| `public/app.js` | UI, state, and local persistence; search for `demoBoot`, `demoSeed`, and `demoJournalRead` for the sample-data adapter |
| `tests/` | Dependency-free checks, including preview, search, routines, and accessibility-related preferences |
| `netlify.toml` | Static hosting configuration; publishes only `public/` |

Start with a small change: edit a fictional seed entry or clarify a form label,
write a test if behavior changes, then run the checks. Some internals retain
account and API-shaped names so existing features can share the local sample
adapter. They do not represent a live backend. Do not wire the demo to a private
instance or loosen its network restrictions to support a feature.

## Before opening a pull request

- Run `npm test`. GitHub checks run on Node 22 and 24; they do not deploy the site themselves. Netlify independently builds and publishes the community site from main.
- From a fresh browser, verify that the preview opens with sample data and
  without asking for credentials. Create a fictional memory, reload, and find it
  again. Clear this origin's site data only when you are done with practice data.
- For a UI change, also try it at phone width, with keyboard-only navigation,
  and with browser zoom. Check focus and readable labels. Note any assistive
  technology you could not test.
- Use fictional material in screenshots, issues, and tests. Local browser
  storage is not encrypted or backed up; shared labels do not send data.
- See [CONTRIBUTING](../CONTRIBUTING.md) and [SECURITY](../SECURITY.md).

## Host a preview

Publish only `public/` on a separate static site. On Netlify, use `npm test` as the Build command and `public` as the Publish directory; both are specified in `netlify.toml`. For a manual upload,
upload the contents as a single site with `index.html` at the root.
Do not add secrets, functions, scheduled jobs, or real user data. Open the
resulting URL signed out, test the workflow above, and check the linked Netlify
credit in the footer before sharing the URL for Open Source plan review.
