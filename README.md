# Western Wildlife Studio

Western Wildlife Studio creates realistic wildlife and nature videos with
authentic animal vocalizations, verified local media, HD rendering, review,
and YouTube publishing support.

This repository is the wildlife product only. Cartoon Studio assets, episode
data, character libraries, and animation launchers belong to a separate
repository and are intentionally excluded.

## Development

```bash
npm install
npm test
npm run lint
npm run desktop:build
```

Optional provider credentials are read from the environment, project `.env`,
or the in-app Settings vault. Never commit keys, OAuth client files, or local
media caches.
