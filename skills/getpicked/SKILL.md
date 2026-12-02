---
name: getpicked
description: Audit and fix a website's SEO, GEO and AEO so Google and AI answer engines (ChatGPT, Perplexity, Claude, Copilot, AI Overviews) can find, read, quote and recommend it. Use when the user asks why ChatGPT or Google doesn't mention their product, wants an SEO/GEO/AEO audit or score, wants to "get cited by AI", or asks about llms.txt, robots.txt for AI bots, schema/JSON-LD, FAQ markup, comparison pages or AI search visibility for their site.
allowed-tools: Bash(node "${CLAUDE_SKILL_DIR}/scripts/scan.mjs" *)
---

# getpicked: get your site picked by Google and AI answer engines

You audit a live site the way crawlers see it, fix what you can in the user's repo, hand over a checklist for what you can't, and re-scan to show the before/after.

- **SEO**: Google can find, index and rank the pages.
- **GEO**: AI engines (ChatGPT search, Perplexity, Claude, Copilot) can reach and read the pages without running JavaScript, and know who you are.
- **AEO**: pages answer real questions in a form an engine can lift (direct answers, FAQ, lists, tables, schema).

## 1. Scan

Get the live URL (ask if you don't have it). Run the scanner that ships with this skill (Node 18+, nothing to install):

```bash
node "${CLAUDE_SKILL_DIR}/scripts/scan.mjs" https://example.com --out .getpicked
```

Options: `--pages N` (default 12, max 50). It saves `.getpicked/<host>-<date>.json` and `.md` and prints the report. Add `.getpicked/` to `.gitignore` if the user does not want scans committed.

Show the user the three scores, the bot table and the top fixes. Lead with the single biggest problem in one sentence (for example: "ChatGPT gets 7 words from your home page because the content only appears after JavaScript runs").

## 2. Check the buyer questions

Ask the user for 3–5 questions a buyer would type into ChatGPT before buying ("best X for Y", "X vs Y", "how do I Z"). If they have none, propose them from the site's own copy and confirm.

For each question, run a web search and note: is the site named or linked, and which sites are? Say plainly that this is a proxy built from web search results, not ChatGPT's actual answer. The sites that keep appearing are the targets for comparison pages and listings in step 4.

## 3. Fix what lives in the repo

Only if the user is in the site's code (or wants code). Detect the stack first (`package.json`, `next.config.*`, `astro.config.*`, `vite.config.*`, `hugo.toml`, `_config.yml`, plain HTML) and follow `${CLAUDE_SKILL_DIR}/references/fixes.md` for recipes and templates.

Work through the scan's failing checks in its order (it ranks by points lost). Show the plan as a short list, then make the edits. Typical order:

1. **Bots blocked**: robots.txt rules or CDN settings that stop answer bots (OAI-SearchBot, ChatGPT-User, PerplexityBot, Claude-SearchBot, Claude-User, Bingbot, Googlebot).
2. **JavaScript-only content**: server-render or prerender the pages that matter. This is usually the biggest GEO win and the biggest change; agree scope with the user.
3. **Basics**: titles, meta descriptions, canonicals, one h1, `lang`, sitemap with `lastmod`, Open Graph.
4. **Entity**: Organization + WebSite JSON-LD on the home page with `sameAs` links to the user's real profiles.
5. **What you sell**: SoftwareApplication / Product / Service JSON-LD with real prices.
6. **Answers**: an answer-first opening on key pages, question-style headings, an FAQ section with matching FAQPage JSON-LD.
7. **llms.txt** (and optionally llms-full.txt).
8. **New pages** for the buyer questions: "X vs Y", "best X for Y", "alternatives to X". Propose titles; write them only after the user agrees.

### Rules

- **Never invent facts.** Prices, customer counts, ratings, reviews, awards, founders, dates: ask, or leave a clearly marked TODO.
- **No self-serving review markup.** Do not add `AggregateRating` or `Review` unless real reviews are visible on that page.
- **Schema must match the page.** FAQPage only for questions and answers that are visible on the page. JSON-LD prices equal the shown prices.
- **Training bots are the owner's choice.** Allowing or blocking GPTBot, ClaudeBot, Google-Extended or CCBot does not decide whether AI search can cite you. Ask before changing those lines; never silently remove a block.
- **Don't promise rankings or citations.** Say what changed and what it removes as a reason not to be picked.
- Keep diffs small and reviewable; follow the repo's existing style.

## 4. Hand over what lives outside the repo

Give a short checklist with only the items that apply:

- CDN/host bot settings (Cloudflare: Security → Bots, and AI Crawl Control; Vercel/Netlify firewall rules).
- Submit the sitemap in Google Search Console and Bing Webmaster Tools; turn on IndexNow if the host supports it.
- Listings where the step 2 searches showed competitors (directories, "alternatives to" sites, review sites, relevant Reddit and community threads). Be specific; name the pages.
- Keep `sameAs` profiles consistent (same name, one-line description, link).

## 5. Re-scan and show the result

After the fixes are deployed (or against a local preview, e.g. `http://localhost:3000`, if the user runs one), run the scanner again with `--out .getpicked` and show a before/after table:

| | Before | After |
|---|---|---|
| SEO | 72 | 96 |
| GEO | 41 | 93 |
| AEO | 30 | 88 |

Then offer a one-line summary the user can post, for example: "Ran getpicked on my site: GEO 41 → 93. ChatGPT now gets 1,200 words from my home page instead of 7." Use only numbers from the two scans.
