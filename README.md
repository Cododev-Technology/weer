<p align="center">
  <a href="https://weer.pro"><img src="packages/server-shared/public/logo.svg" alt="weer" height="64"></a>
</p>

<h3 align="center">Share any link in seconds.</h3>

<p align="center">
  weer is a URL shortener built to be the fastest way to get a link from you to someone else.<br>
  No sign-up, no ads, no popups. Just paste a URL, and you get a short link and a QR code.
</p>

<p align="center">
  <a href="https://weer.pro"><strong>Try it at weer.pro</strong></a> ·
  <a href="https://weer.pro/ai">Use it with AI</a> ·
  <a href="https://weer.pro/pricing">Pricing</a>
</p>

---

## Why weer

**Links you can say out loud.** Tell someone "go to weer.pro/198" and they're there. Digit and Ultra links are made for moments when you're talking to someone in person, on a call or on stage.

**A link for every use.** Pick the kind of link that fits what you're sharing:

| Link        | Looks like             | Good for                                   | Lasts      |
| ----------- | ---------------------- | ------------------------------------------ | ---------- |
| **Classic** | `weer.pro/x7Kp2a`      | Everyday sharing                           | Forever    |
| **Custom**  | `weer.pro/launch-week` | Campaigns, slides, print                   | Forever    |
| **Username**| `weer.pro/acme/docs`   | Your own branded space of links            | Forever    |
| **Digit**   | `weer.pro/4821`        | Saying a link out loud                     | 2 hours    |
| **Ultra**   | `weer.pro/q`           | The shortest link possible, right now      | 30 minutes |

**Free QR codes.** Every link comes with a permanent QR code you can download and keep.

**Know how your links do.** See clicks, unique visitors, countries, referrers and devices for every link. Bots and link previews are left out, and visitors are never identified.

**Safe by design.** Google Web Risk checks every URL people submit. When a link can't be fully trusted, visitors see where they're headed before they're sent there.

**Change your mind.** Point a link to a new destination, or change its code, without making a new link.

**Fair pricing.** Shortening without an account is free, and every account starts with 25 free credits. When you need more, you buy a pack once. Credits never expire. There are no subscriptions, no locked features and no ads.

## Use weer from Claude and other AI apps

Connect weer to Claude (web, desktop, phone or Claude Code), Cursor, or any app that supports MCP, then manage your links by asking:

> "Shorten github.com/acme/launch as weer.pro/launch-week."
>
> "How did my links do this week, and where are the clicks coming from?"
>
> "Point my spring sale link to the winter shop."

You sign in with your weer account and choose what the app is allowed to do. Actions that change your account ask you before they run, and you can see everything a connected app did and revoke it at any time.

- **Claude:** Settings → Connectors → add `https://weer.pro/mcp`
- **Claude Code:** `claude mcp add --transport http weer https://weer.pro/mcp`, or install the [weer plugin](plugins/weer) to also get skills for picking link types and writing link reports
- **Other apps:** create an API key under *Connect to AI* on weer

Setup steps for each app: [weer.pro/ai](https://weer.pro/ai). How it's built: [the AI layer's README](packages/server/src/ai/README.md).

---

## Under the hood

weer is open source and runs on [Cpeak](https://github.com/Cododev-Technology/cpeak), a zero-dependency web framework developed alongside it. weer is Cpeak's first real-world app.

- **Frontend:** React 19, TypeScript, Webpack and Sass
- **Server:** TypeScript on Cpeak for Node.js, with a full port to Rust (see below)
- **Data:** PostgreSQL with raw SQL, and Redis for caching links and buffering views
- **AI:** a remote MCP server with its own OAuth (PKCE, scoped tokens), tested with an eval suite on the Claude API
- **Deployment:** PM2 in cluster mode, with AWS CodeBuild and CodeDeploy

When someone opens a short link, the server finds the link in Redis (or in PostgreSQL the first time), records the visit in a Redis stream and redirects them. A separate janitor process moves the visits from Redis into PostgreSQL in batches, so a redirect never waits on a database write.

### The Rust port

[`packages/server-turbo`](packages/server-turbo) is the same server written in Rust, on Cpeak for Rust. It has the same routes, the same database and the same Redis keys, and it uses the same `.env`, so you can run either one. It always uses a Redis cluster, and it doesn't have the AI features yet.

### Scaling to 1 million requests per second

On AWS, the Rust server handled **1.14 million redirects per second**, and every visit was saved to PostgreSQL. The Node.js server reached 477,700 on the same machines. The Terraform and machine setup for that test are on the [`1m-rps` branch](https://github.com/Cododev-Technology/weer/tree/1m-rps), and the full results are in [RUST-VS-NODE.md](docs/1m-rps/RUST-VS-NODE.md).

## Running it locally

The full guide, including Docker and production, is in **[SETUP.md](SETUP.md)**. Here's the short version for development.

You need Node.js 24, yarn, PostgreSQL and Redis, plus Rust if you want to run the Rust server. You can also run everything with Docker.

```bash
cp packages/server-shared/.env.example packages/server-shared/.env   # then fill it in
yarn setup                                                           # install, build and seed the database
```

Then start each of these in its own terminal:

```bash
yarn dev                          # the server with auto-reload (yarn dev:rust for the Rust one)
cd packages/web && yarn dev       # the React app
cd packages/styles && yarn dev    # the styles
```

Google sign-in, email, payments and URL checks are optional, and the app runs without their keys. For the Rust server's local Redis cluster, run `cd packages/server-turbo && ./redis.sh -setup`.

## Tests

```bash
cd packages/server && yarn test         # Node.js server, about 240 tests
cd packages/server-turbo && yarn test   # Rust server, about 150 tests
cd packages/web && yarn test            # React app
cd packages/server && yarn eval         # AI evals (calls the Claude API, costs money)
```

The server tests create their own `weer_test` database. Both servers use it, so don't run their suites at the same time. Load tests are in [`packages/stressor`](packages/stressor).

## Project layout

```
packages/
  web/            React app
  styles/         Sass styles
  reusable/       Shared React components
  common/         Shared types and config (link types, limits)
  server/         Node.js server, AI layer, tests and evals
  server-turbo/   The Rust server
  server-shared/  What both servers share: .env, SQL tables, emails, static files
  stressor/       Load tests
plugins/weer/     The Claude Code plugin
```

## Follow along

weer is also used for teaching. You can follow Cpeak's development on [YouTube](https://www.youtube.com/playlist?list=PLCiGw8i6NhvqsA-ZZcChJ0kaHZ3hcIVdY), and the security work in [Understanding Node.js: Core Concepts](https://www.udemy.com/course/understanding-nodejs-core-concepts/?referralCode=0BC21AC4DD6958AE6A95). Known issues are listed in [issues.md](issues.md). Questions: weer@cododev.ca.

## License

[MIT](LICENSE) © Cododev Technology
