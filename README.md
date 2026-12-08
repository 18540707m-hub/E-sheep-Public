# Dream Atlas · E-Sheep

A polished, installable dream journal and user-built dream map. This is the public commercial-edition codebase; it contains no personal diary exports or dream records.

## Included

- Write dreams or record audio locally in the browser.
- Add your own motifs, feelings, places, figures, categories, and map links.
- Import Diary dream-group JSON and export a local Dream Atlas backup.
- Optional AI questions are off by default and require an explicit invite and confirmation.
- Installable offline app shell (PWA).

## Privacy boundary

Dreams and audio are stored in this browser profile's IndexedDB. The static site does not upload or sync them. AI questions are an optional exception: when enabled and explicitly invited, the selected written notes and user-created link are sent to the configured AI endpoint; recordings are not sent. Local exports are unencrypted JSON files. Browser storage is not encrypted, and clearing site data can remove it. Keep exports private.

This edition uses the separate IndexedDB name `dream-atlas-esheep-public`, so it will not overwrite data stored by the earlier Dream Atlas app on the same device.

## Deployment

The included GitHub Actions workflow publishes the static app to GitHub Pages. In the repository settings, set **Pages → Build and deployment → Source: GitHub Actions**.

GitHub Pages serves the static app only. The optional AI route at `api/reflect.js` requires a serverless host such as Vercel with `OPENAI_API_KEY` configured as a server-side secret. Never commit a key. Before a public commercial launch, add authentication, server-side rate limits, privacy terms, and a support/contact path.

## Local development

Serve the repository root over HTTPS (or localhost) so browser microphone permissions work. For example:

```sh
python -m http.server 8080
```

The service worker provides offline caching after the first successful visit. Browser data remains local to the current site origin and browser profile.
