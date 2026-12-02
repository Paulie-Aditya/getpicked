# Fix recipes

Use the part that matches the stack. Replace every `TODO` with a real value from the user or leave it as a visible TODO; never guess.

## robots.txt

Allow answer bots and search engines; leave training-bot lines as the owner set them.

```txt
User-agent: *
Allow: /

# AI answer engines: these fetch pages to answer users and link back
User-agent: OAI-SearchBot
User-agent: ChatGPT-User
User-agent: PerplexityBot
User-agent: Perplexity-User
User-agent: Claude-SearchBot
User-agent: Claude-User
Allow: /

Sitemap: https://TODO.example/sitemap.xml
```

Check for a stricter group elsewhere in the file: a bot obeys the most specific `User-agent` group that names it, not `*`.

- **Next.js (App Router)**: `app/robots.ts` returning `MetadataRoute.Robots`.
- **Astro / static**: `public/robots.txt`.
- **Hugo**: `static/robots.txt` (or `enableRobotsTXT = true` with a `layouts/robots.txt` template).

## Content that only exists after JavaScript

AI fetchers mostly read the raw HTML. The scan flags pages with almost no words and an empty app root.

- **Next.js**: keep page content in Server Components; don't put `"use client"` at the top of a page that holds the copy. Use static generation (default) or `export const dynamic = "force-static"` where data allows. Data fetched in `useEffect` is invisible to bots; fetch on the server instead.
- **Vite / CRA single-page app**: prerender the marketing routes at build time (a prerender plugin, or move the marketing pages to a static framework such as Astro and keep the app behind `/app`). The second is usually simpler and faster.
- **Framer / Webflow / Wix**: these render HTML already; if the scan shows few words, the text is probably inside images, embeds or iframes. Move it into real text blocks.
- **Nuxt / SvelteKit / Remix**: make sure SSR or prerendering is on for public pages.

After the change, curl a page with no JavaScript and check the copy is in the HTML:

```bash
curl -s -A "OAI-SearchBot" https://TODO.example/ | sed 's/<[^>]*>/ /g' | tr -s ' ' | head -c 600
```

## Basics

- **Title**: 10–65 characters, unique, says what the page is: `Product — what it does for whom`.
- **Meta description**: 50–170 characters, a direct answer, not a slogan.
- **Canonical**: absolute URL of the preferred version.
- **One `<h1>`**, `<html lang="en">`, Open Graph `og:title`, `og:description`, `og:image` (1200×630).
- **Sitemap**: every public page with `<lastmod>`. Next.js `app/sitemap.ts`; Astro `@astrojs/sitemap`; Hugo builds one by default.

Next.js metadata:

```ts
export const metadata = {
  title: "TODO",
  description: "TODO",
  alternates: { canonical: "https://TODO.example/page" },
  openGraph: { title: "TODO", description: "TODO", images: ["/og.png"] },
};
```

## JSON-LD

Put JSON-LD in a `<script type="application/ld+json">` in the server-rendered HTML. In React/Next:

```tsx
<script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ld) }} />
```

### Home page: Organization + WebSite

```json
{
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Organization",
      "@id": "https://TODO.example/#org",
      "name": "TODO",
      "url": "https://TODO.example/",
      "logo": "https://TODO.example/logo.png",
      "description": "TODO one sentence",
      "sameAs": ["https://x.com/TODO", "https://www.linkedin.com/company/TODO", "https://github.com/TODO"]
    },
    {
      "@type": "WebSite",
      "@id": "https://TODO.example/#site",
      "name": "TODO",
      "url": "https://TODO.example/",
      "publisher": { "@id": "https://TODO.example/#org" }
    }
  ]
}
```

### What you sell: SoftwareApplication

```json
{
  "@context": "https://schema.org",
  "@type": "SoftwareApplication",
  "name": "TODO",
  "applicationCategory": "BusinessApplication",
  "operatingSystem": "Web",
  "description": "TODO",
  "url": "https://TODO.example/",
  "offers": { "@type": "Offer", "price": "TODO", "priceCurrency": "USD" },
  "publisher": { "@id": "https://TODO.example/#org" }
}
```

Use `Product` for physical goods, `Service` for services, `Article`/`BlogPosting` (with `datePublished`, `dateModified`, `author`) for posts. Add `AggregateRating` only when real reviews are shown on the page.

### FAQPage (only for Q&As visible on the page)

```json
{
  "@context": "https://schema.org",
  "@type": "FAQPage",
  "mainEntity": [
    { "@type": "Question", "name": "TODO question?", "acceptedAnswer": { "@type": "Answer", "text": "TODO answer, first sentence answers it." } }
  ]
}
```

### BreadcrumbList (inner pages)

```json
{
  "@context": "https://schema.org",
  "@type": "BreadcrumbList",
  "itemListElement": [
    { "@type": "ListItem", "position": 1, "name": "Home", "item": "https://TODO.example/" },
    { "@type": "ListItem", "position": 2, "name": "TODO", "item": "https://TODO.example/TODO" }
  ]
}
```

## Writing that gets lifted

- **Answer first.** The first paragraph says what it is, who it is for and the key fact (price, number, result) in 1–3 sentences.
- **Question headings.** "How much does TODO cost?" then the answer in the first sentence under it.
- **Lists and tables** for steps, specs, prices and comparisons.
- **Specific numbers with a source or date** beat adjectives.
- **One page per buyer question** when the question is big enough: "TODO vs Competitor", "Best TODO for TODO", "TODO alternatives". Be fair to competitors; engines and readers distrust one-sided pages.

## llms.txt

A Markdown map at `/llms.txt` (format from llmstxt.org). No major engine has committed to using it; it is cheap, so add it.

```md
# TODO Product

> TODO one-paragraph summary: what it is, who it is for, price.

## Docs
- [Getting started](https://TODO.example/docs/start): TODO one line
- [Pricing](https://TODO.example/pricing): TODO one line

## Compare
- [TODO vs Competitor](https://TODO.example/vs/competitor): TODO one line

## Optional
- [Blog](https://TODO.example/blog)
```

`/llms-full.txt` is optional: the full text of the key pages in one Markdown file.

## IndexNow (Bing and others)

1. Generate a key (32 hex characters) and host it at `https://TODO.example/<key>.txt` containing the key.
2. After deploys, POST changed URLs:

```bash
curl -s -X POST https://api.indexnow.org/indexnow -H 'content-type: application/json' \
  -d '{"host":"TODO.example","key":"<key>","urlList":["https://TODO.example/changed-page"]}'
```

Cloudflare has a built-in option (Crawler Hints) that does this for you.

## Outside the repo

- Cloudflare: Security → Bots ("Block AI bots") and AI Crawl Control. New Cloudflare zones may block AI crawlers by default.
- Google Search Console and Bing Webmaster Tools: verify, submit the sitemap, check pages are indexed.
- Listings: the directories and comparison pages that answered the buyer questions in step 2 of the skill.
