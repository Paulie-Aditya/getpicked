# getpicked

**Get your site picked by Google and AI answer engines.** A free, open-source Claude Code skill that audits your site's **SEO, GEO and AEO** the way crawlers actually see it, fixes what it can in your repo, and re-scans to show the before/after.

```
/plugin marketplace add Paulie-Aditya/getpicked
/plugin install getpicked@getpicked
```

Then ask Claude: *"Run getpicked on https://yoursite.com and fix what you can."*

## Why

ChatGPT, Perplexity and Claude now send buyers to websites. They mostly read your raw HTML, without running JavaScript. Many modern sites give them almost nothing:

| What the AI bot gets from the home page | Words |
|---|---|
| A client-rendered SaaS site we scanned | **7** (just the `<title>`) |
| [GullyHire](https://gullyhire.in), built with these checks | **679** |

## Proof

GullyHire is a job site I run. After working through exactly these checks it scores:

| SEO | GEO | AEO |
|---|---|---|
| 100 | 94 | 91 |

ChatGPT's bots read its pages about 7,200 times a week (late Nov 2026, from server logs), and ChatGPT has started sending it paying users (the first on 29 Nov 2026).

## What it checks

- **SEO**: status codes, noindex, titles, descriptions, canonicals, h1, `lang`, sitemap and `lastmod`, robots.txt, speed, alt text, Open Graph.
- **GEO**: whether robots.txt or your CDN blocks AI answer bots (OAI-SearchBot, ChatGPT-User, PerplexityBot, Claude-SearchBot, Claude-User, Bingbot); how much text each page shows without JavaScript; llms.txt; Organization entity with `sameAs`; freshness dates; internal links.
- **AEO**: JSON-LD on every page, FAQ markup, question-style headings, answer-first openings, lists and tables, what-you-sell schema, breadcrumbs.

Then Claude fixes it in your repo (Next.js, Astro, Vite, Hugo, plain HTML), checks the buyer questions you care about, and gives you a checklist for what lives outside the repo (Cloudflare bot settings, Search Console, Bing, listings).

It never invents prices, reviews or ratings, and never changes your training-bot choices (GPTBot, ClaudeBot, Google-Extended) without asking.

## Just the scanner

No Claude needed:

```bash
node skills/getpicked/scripts/scan.mjs https://yoursite.com --out .getpicked
```

Node 18+, zero dependencies.

Options:

- `--pages N` limits crawling to at most 50 pages (default: 12).
- `--out DIRECTORY` writes both `<host>-<date>.json` and `<host>-<date>.md`; `.getpicked/` is an example directory and is already ignored by Git.
- `--quiet` suppresses progress messages on stderr; it does not suppress the Markdown report.

The Markdown report is always printed to stdout. With `--out`, the JSON and Markdown files are saved as sibling files in that directory.

## Install without the plugin system

```bash
git clone https://github.com/Paulie-Aditya/getpicked
mkdir -p ~/.claude/skills && cp -r getpicked/skills/getpicked ~/.claude/skills/
```

## Honest limits

Scores are this tool's own weighted checklist, not a ranking. No tool can guarantee an AI engine will cite you; these checks remove the reasons it can't. The bot-access test sends each bot's user-agent from your machine; real bots come from verified IPs, so confirm blocks in your CDN.

## License

MIT
