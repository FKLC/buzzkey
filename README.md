# BuzzKey

**Let your code buzz your phone.** Create a key at [buzzkey.fklc.dev](https://buzzkey.fklc.dev), give it to your script, server or AI agent, and get push notifications. No app, account or server.

```sh
curl -sO https://buzzkey.fklc.dev/buzzkey.mjs
BUZZKEY='...' node buzzkey.mjs "Backup finished" "42 GB in 12 minutes"
```

- Works on Android, iPhone and iPad (16.4+, from the Home Screen), and desktop browsers.
- Always end-to-end encrypted, as the Web Push standard requires.
- Works from any language with a Web Push library. [Python example, key format and agent instructions](llms.txt).

## How it works

The page creates a VAPID key pair in your browser, subscribes to the browser's own push service with it, and packs both into one string. Your code uses that string to send straight to the push service. The site is static files and never sees your key.

## Development

There is no build step. Run `python3 -m http.server` and open http://localhost:8000.

## License

MIT
