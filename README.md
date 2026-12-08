# Dream Atlas · E-Sheep

A public, installable dream journal and user-built dream map. The repository contains app code only, never personal diary exports or dream records.

## What the app does

- Write dreams or record audio locally in the browser.
- Add personal motifs, feelings, places, figures, categories, and map links.
- Import a Diary dream-group JSON file and export a local Dream Atlas backup.
- Install the site as a home-screen PWA. The static shell can open offline after its first successful visit.
- Invite AI only after creating a link between two dreams. AI returns reflection questions; it does not create or edit the map.

## Privacy

Dream text and audio are stored in IndexedDB for this site on the current device/browser profile. The public website does not automatically upload or sync journal entries. Backups are unencrypted JSON files.

When the user explicitly confirms an AI reflection, the selected written dream notes, their labels, and the user-created link are sent through the Vercel function in `api/reflect.js` to the OpenAI Responses API. Recordings are not sent. The request sets `store: false`, so the app does not create a retrievable Responses conversation. OpenAI's API data controls and temporary retention rules still apply. Users should not send notes they do not want processed by the AI service.

## Deploy on Vercel

Import `18540707m-hub/E-sheep-Public` into Vercel.

- Root Directory: repository root (`./`)
- Framework Preset: **Other**
- Build Command: blank
- Output Directory: default (`.` when there is no `public` directory)
- Environment Variable: `OPENAI_API_KEY` (mark it sensitive; never put it in GitHub or browser code)
- Optional: `OPENAI_MODEL`; defaults to `gpt-6-luna`

Vercel deploys the static files and the `api/reflect.js` Node function from the same project. A push to the connected GitHub production branch triggers a new deployment.

## Protecting the public API

The function validates request shape and size, caps model output, and applies a small best-effort per-instance rate limit. Because serverless instances do not share memory, this code limit is not a durable global quota. Configure a Vercel Firewall rate-limit rule for `POST /api/reflect`, counted by IP, before public launch. A starting setting is 4 requests per IP per 10 minutes; test it with the intended users. Also set usage limits/alerts for the OpenAI project key.

The app is a public prototype, not a finished account-based commercial service. It has no user accounts, sync, or server-side journal storage. Browser data is not encrypted at rest by this app. For public commercial use, add authentication or per-user quotas, durable rate limiting, privacy terms, support details, and a tested data-retention policy.

## Install on a device

Open the site in a supported browser. On Android Chrome use the browser menu and choose **Install app** or **Add to Home screen**. On iPhone/iPad, open it in Safari, tap **Share**, then **Add to Home Screen**. The in-app install button opens the native install prompt when the browser supports it, otherwise it shows these steps.

This is a PWA installed from the website, not an APK. Its journal data stays in that browser app's local storage on that device; it is separate from the earlier Dream Atlas installation.

## Local development

Serve the repository root over HTTPS (or localhost) so microphone access and PWA features work. The app uses no build step.
