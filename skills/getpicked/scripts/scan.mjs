#!/usr/bin/env node
// getpicked scan — what Google and AI answer engines actually get from a site.
// Zero dependencies. Node 18+.
//
//   node scan.mjs https://example.com [--pages 12] [--out .getpicked] [--quiet]
//
// Prints a Markdown report with SEO, GEO and AEO scores (0-100) and the fixes
// that would move them most. With --out, also writes <host>-<date>.json there.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const args = process.argv.slice(2);
const flag = (name, dflt) => {
  const i = args.indexOf(`--${name}`);
  if (i === -1) return dflt;
  const v = args[i + 1];
  return v === undefined || v.startsWith("--") ? true : v;
};
const target = args.find((a) => !a.startsWith("--") && !/^\d+$/.test(a) && a !== flag("out"));
if (!target) {
  console.error("usage: node scan.mjs <url> [--pages 12] [--out dir] [--quiet]");
  process.exit(2);
}
const MAX_PAGES = Math.max(1, Math.min(50, Number(flag("pages", 12)) || 12));
const OUT = flag("out", null);
const QUIET = flag("quiet", false) === true;

const BROWSER_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

// Bots that decide whether you can be found and quoted.
// kind: "answer" = fetches pages to answer a user right now / builds an AI search index.
//       "training" = collects data to train models (blocking these does not hide you from AI search).
//       "search" = classic search index (Bing's index also feeds several AI products).
const BOTS = [
  { token: "OAI-SearchBot", kind: "answer", who: "ChatGPT search", ua: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; OAI-SearchBot/1.0; +https://openai.com/searchbot" },
  { token: "ChatGPT-User", kind: "answer", who: "ChatGPT (live fetch)", ua: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ChatGPT-User/1.0; +https://openai.com/bot" },
  { token: "PerplexityBot", kind: "answer", who: "Perplexity", ua: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; PerplexityBot/1.0; +https://perplexity.ai/perplexitybot" },
  { token: "Claude-SearchBot", kind: "answer", who: "Claude search", ua: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; Claude-SearchBot/1.0; +https://www.anthropic.com" },
  { token: "Claude-User", kind: "answer", who: "Claude (live fetch)", ua: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; Claude-User/1.0; +https://www.anthropic.com" },
  { token: "Googlebot", kind: "search", who: "Google (and AI Overviews)", ua: "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)" },
  { token: "Bingbot", kind: "search", who: "Bing / Copilot", ua: "Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)" },
  { token: "GPTBot", kind: "training", who: "OpenAI training", ua: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; GPTBot/1.2; +https://openai.com/gptbot" },
  { token: "ClaudeBot", kind: "training", who: "Anthropic training", ua: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ClaudeBot/1.0; +claudebot@anthropic.com" },
  { token: "Google-Extended", kind: "training", who: "Gemini training (robots.txt only)", ua: null },
];

// ---------- fetching ----------
async function get(url, ua = BROWSER_UA, timeoutMs = 15000) {
  const t0 = Date.now();
  try {
    const res = await fetch(url, {
      headers: { "user-agent": ua, accept: "text/html,application/xhtml+xml,text/plain,application/xml;q=0.9,*/*;q=0.8" },
      redirect: "follow",
      signal: AbortSignal.timeout(timeoutMs),
    });
    const body = await res.text();
    return { ok: res.ok, status: res.status, url: res.url, ms: Date.now() - t0, body, type: res.headers.get("content-type") || "", headers: res.headers };
  } catch (e) {
    return { ok: false, status: 0, url, ms: Date.now() - t0, body: "", type: "", error: String(e.cause?.code || e.name || e) };
  }
}

async function pool(items, n, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (i < items.length) {
        const k = i++;
        out[k] = await fn(items[k], k);
      }
    }),
  );
  return out;
}

// ---------- robots.txt ----------
function parseRobots(txt) {
  const groups = [];
  const sitemaps = [];
  let cur = null;
  let lastWasAgent = false;
  for (const raw of txt.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, "").trim();
    if (!line) continue;
    const m = line.match(/^([A-Za-z-]+)\s*:\s*(.*)$/);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const val = m[2].trim();
    if (key === "sitemap") { sitemaps.push(val); continue; }
    if (key === "user-agent") {
      if (!cur || !lastWasAgent) { cur = { agents: [], rules: [] }; groups.push(cur); }
      cur.agents.push(val.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (!cur) continue;
    if (key === "allow" || key === "disallow") cur.rules.push({ allow: key === "allow", path: val });
  }
  return { groups, sitemaps };
}

function ruleMatches(rulePath, path) {
  if (rulePath === "") return false;
  const anchored = rulePath.endsWith("$");
  const re = new RegExp(
    "^" + rulePath.replace(/\$$/, "").replace(/[.+?^{}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*") + (anchored ? "$" : ""),
  );
  return re.test(path);
}

function robotsAllows(robots, token, path = "/") {
  if (!robots) return { allowed: true, why: "no robots.txt" };
  const t = token.toLowerCase();
  let groups = robots.groups.filter((g) => g.agents.some((a) => a !== "*" && t.includes(a)));
  let via = token;
  if (!groups.length) { groups = robots.groups.filter((g) => g.agents.includes("*")); via = "*"; }
  if (!groups.length) return { allowed: true, why: "no matching group" };
  let best = null;
  for (const g of groups)
    for (const r of g.rules)
      if (ruleMatches(r.path, path) && (!best || r.path.length > best.path.length || (r.path.length === best.path.length && r.allow)))
        best = r;
  if (!best) return { allowed: true, why: `group ${via}: no rule for ${path}` };
  return { allowed: best.allow, why: `group ${via}: ${best.allow ? "Allow" : "Disallow"}: ${best.path}` };
}

// ---------- HTML ----------
const decode = (s) =>
  s.replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n));

function attr(tag, name) {
  const m = tag.match(new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"));
  return m ? decode(m[2] ?? m[3] ?? m[4] ?? "") : null;
}

function metaContent(html, key) {
  for (const tag of html.match(/<meta\b[^>]*>/gi) || []) {
    const n = (attr(tag, "name") || attr(tag, "property") || "").toLowerCase();
    if (n === key) return attr(tag, "content");
  }
  return null;
}

function visibleText(html) {
  return decode(
    html
      .replace(/<script\b[\s\S]*?<\/script>/gi, " ")
      .replace(/<style\b[\s\S]*?<\/style>/gi, " ")
      .replace(/<svg\b[\s\S]*?<\/svg>/gi, " ")
      .replace(/<template\b[\s\S]*?<\/template>/gi, " ")
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<[^>]+>/g, " "),
  ).replace(/\s+/g, " ").trim();
}

function jsonLdTypes(html) {
  const types = new Set();
  const errors = [];
  let sameAs = false;
  let dated = false;
  for (const m of html.matchAll(/<script\b[^>]*type\s*=\s*["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const walk = (n) => {
        if (Array.isArray(n)) return n.forEach(walk);
        if (!n || typeof n !== "object") return;
        const t = n["@type"];
        (Array.isArray(t) ? t : t ? [t] : []).forEach((x) => types.add(String(x)));
        if (n.sameAs) sameAs = true;
        if (n.dateModified || n.datePublished) dated = true;
        Object.values(n).forEach(walk);
      };
      walk(JSON.parse(m[1].trim()));
    } catch {
      errors.push("invalid JSON-LD block");
    }
  }
  return { types: [...types], errors, sameAs, dated };
}

function analyzePage(url, r, origin) {
  const html = r.body || "";
  const text = visibleText(html);
  const words = text ? text.split(" ").length : 0;
  const titleM = html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleM ? decode(titleM[1]).replace(/\s+/g, " ").trim() : "";
  const desc = metaContent(html, "description") || "";
  const robotsMeta = (metaContent(html, "robots") || "") + " " + (r.headers?.get?.("x-robots-tag") || "");
  const canonTag = (html.match(/<link\b[^>]*rel\s*=\s*["']?canonical["']?[^>]*>/i) || [])[0];
  const canonical = canonTag ? attr(canonTag, "href") : null;
  const h1 = (html.match(/<h1\b/gi) || []).length;
  const headings = [...html.matchAll(/<(h[234]|summary|dt)\b[^>]*>([\s\S]*?)<\/\1>/gi)].map((m) => visibleText(m[2]));
  const questions = headings.filter((h) => /\?\s*$/.test(h) || /^(what|how|why|when|where|which|who|is|are|can|does|do|should)\b/i.test(h)).length;
  const imgs = html.match(/<img\b[^>]*>/gi) || [];
  const noAlt = imgs.filter((t) => { const a = attr(t, "alt"); return a === null; }).length;
  const ld = jsonLdTypes(html);
  const scripts = (html.match(/<script\b/gi) || []).length;
  const shell = /<div[^>]+id=["'](root|app|__next|__nuxt|svelte)["'][^>]*>\s*<\/div>/i.test(html);
  const links = [...html.matchAll(/<a\b[^>]*href\s*=\s*["']([^"'#]+)["']/gi)].map((m) => m[1]);
  const internal = links.filter((h) => { try { return new URL(h, url).origin === origin; } catch { return false; } }).length;
  const firstP = (html.match(/<p\b[^>]*>([\s\S]*?)<\/p>/i) || [])[1];
  return {
    url,
    finalUrl: r.url,
    status: r.status,
    ms: r.ms,
    error: r.error,
    isHtml: /html/i.test(r.type) || /<html/i.test(html.slice(0, 2000)),
    title,
    titleLen: title.length,
    desc,
    descLen: desc.length,
    noindex: /noindex/i.test(robotsMeta),
    canonical,
    lang: (html.match(/<html\b[^>]*\blang\s*=\s*["']?([\w-]+)/i) || [])[1] || null,
    h1,
    words,
    clientRendered: words < 120 && (shell || scripts > 8),
    questions,
    lists: (html.match(/<(ul|ol|table)\b/gi) || []).length,
    imgs: imgs.length,
    noAlt,
    ld,
    ogTitle: !!metaContent(html, "og:title"),
    ogImage: !!metaContent(html, "og:image"),
    modified: ld.dated || !!metaContent(html, "article:modified_time") || !!metaContent(html, "og:updated_time") || /<time\b[^>]*datetime=/i.test(html),
    internal,
    firstPWords: firstP ? visibleText(firstP).split(" ").filter(Boolean).length : 0,
    sample: text.slice(0, 280),
  };
}

// ---------- sitemap ----------
async function sitemapUrls(origin, robots) {
  const starts = robots?.sitemaps?.length ? robots.sitemaps.slice(0, 3) : [`${origin}/sitemap.xml`, `${origin}/sitemap_index.xml`];
  const seen = new Set();
  const urls = [];
  let found = null;
  let lastmod = false;
  const queue = [...starts];
  let fetched = 0;
  while (queue.length && fetched < 6 && urls.length < 5000) {
    const sm = queue.shift();
    if (seen.has(sm)) continue;
    seen.add(sm);
    fetched++;
    const r = await get(sm, BROWSER_UA, 20000);
    if (!r.ok || !/<(urlset|sitemapindex)\b/i.test(r.body)) continue;
    found = found || sm;
    if (/<lastmod>/i.test(r.body)) lastmod = true;
    const locs = [...r.body.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map((m) => decode(m[1]));
    if (/<sitemapindex\b/i.test(r.body)) queue.push(...locs.slice(0, 4));
    else urls.push(...locs);
  }
  return { found, urls, lastmod, partial: queue.length > 0 };
}

function pickPages(home, homeLinks, urls, origin, n) {
  const chosen = [home];
  // the home page's own links are the pages the owner thinks matter most
  for (const u of homeLinks) {
    if (chosen.length >= Math.ceil(n / 2)) break;
    if (!chosen.includes(u)) chosen.push(u);
  }
  const bySection = new Map();
  for (const u of urls) {
    let p;
    try { p = new URL(u); } catch { continue; }
    if (p.origin !== origin) continue;
    if (/\.(pdf|jpg|jpeg|png|gif|webp|svg|xml|zip)$/i.test(p.pathname)) continue;
    const sec = p.pathname.split("/").filter(Boolean)[0] || "/";
    if (!bySection.has(sec)) bySection.set(sec, []);
    bySection.get(sec).push(p.href);
  }
  // round-robin across sections so one huge folder does not fill the sample
  const lists = [...bySection.values()];
  for (let round = 0; chosen.length < n && lists.some((l) => l.length > round); round++)
    for (const l of lists) {
      if (chosen.length >= n) break;
      const u = l[round];
      if (u && !chosen.includes(u)) chosen.push(u);
    }
  return chosen.slice(0, n);
}

// ---------- scoring ----------
function frac(pages, fn) {
  const p = pages.filter((x) => x.isHtml && x.status === 200);
  if (!p.length) return 0;
  return p.filter(fn).length / p.length;
}

function score(checks) {
  const total = checks.reduce((a, c) => a + c.weight, 0);
  const got = checks.reduce((a, c) => a + c.weight * c.pass, 0);
  return Math.round((100 * got) / total);
}

// ---------- main ----------
const start = new URL(/^https?:\/\//.test(target) ? target : `https://${target}`);
const log = (...a) => { if (!QUIET) console.error(...a); };

log(`getpicked: scanning ${start.href}`);
const homeR = await get(start.href);
if (!homeR.status) {
  console.error(`Could not reach ${start.href}: ${homeR.error}`);
  process.exit(1);
}
const origin = new URL(homeR.url).origin;
const home = new URL(homeR.url).href;

const [robotsR, llmsR, llmsFullR] = await Promise.all([get(`${origin}/robots.txt`), get(`${origin}/llms.txt`), get(`${origin}/llms-full.txt`)]);
const robotsOk = robotsR.ok && !/<html/i.test(robotsR.body.slice(0, 500));
const robots = robotsOk ? parseRobots(robotsR.body) : null;
const llmsOk = llmsR.ok && !/<html/i.test(llmsR.body.slice(0, 500)) && llmsR.body.trim().length > 50;
const llmsShaped = llmsOk && /^#\s+\S/m.test(llmsR.body) && /\]\(https?:\/\//.test(llmsR.body);

log("  robots.txt, llms.txt, sitemap…");
const sm = await sitemapUrls(origin, robots);
const homeLinks = [...new Set(
  [...(homeR.body || "").matchAll(/<a\b[^>]*href\s*=\s*["']([^"'#]+)["']/gi)]
    .map((m) => { try { const u = new URL(m[1], home); u.search = ""; return u.origin === origin ? u.href : null; } catch { return null; } })
    .filter((u) => u && u !== home && !/\.(pdf|jpg|jpeg|png|gif|webp|svg|xml|zip|txt)$/i.test(u) && !/\/(login|signin|sign-in|signup|sign-up|logout|cart|account|admin)\b/i.test(u)),
)];
const sample = pickPages(home, homeLinks, sm.urls, origin, MAX_PAGES);

log(`  reading ${sample.length} pages as a crawler would (no JavaScript)…`);
const pages = await pool(sample, 4, async (u) => analyzePage(u, u === home ? homeR : await get(u), origin));

log("  checking what each bot gets…");
const botRows = await pool(BOTS, 4, async (b) => {
  const rule = robotsAllows(robots, b.token, new URL(home).pathname || "/");
  let fetchStatus = null;
  let words = null;
  if (b.ua) {
    const r = await get(home, b.ua);
    fetchStatus = r.status || r.error;
    words = r.ok ? visibleText(r.body).split(" ").filter(Boolean).length : 0;
  }
  return { ...b, robotsAllowed: rule.allowed, robotsWhy: rule.why, fetchStatus, words };
});
const homeWords = pages[0]?.words ?? 0;
const answerBots = botRows.filter((b) => b.kind === "answer");
const blockedByRobots = botRows.filter((b) => !b.robotsAllowed);
const blockedAtEdge = botRows.filter((b) => b.ua && b.fetchStatus !== 200 && homeR.status === 200);
const allLd = new Set(pages.flatMap((p) => p.ld.types));
const has = (...t) => t.some((x) => allLd.has(x));
const okPages = pages.filter((p) => p.isHtml && p.status === 200);
const avgMs = okPages.length ? Math.round(okPages.reduce((a, p) => a + p.ms, 0) / okPages.length) : null;

const seoChecks = [
  { id: "https", weight: 5, pass: origin.startsWith("https:") ? 1 : 0, fix: "Serve the whole site over HTTPS and redirect http:// to it." },
  { id: "status", weight: 10, pass: pages.filter((p) => p.status === 200).length / pages.length, fix: "Fix pages that do not return 200 (see the page table)." },
  { id: "indexable", weight: 10, pass: frac(pages, (p) => !p.noindex), fix: "Remove `noindex` from pages you want found." },
  { id: "googlebot", weight: 10, pass: robotsAllows(robots, "Googlebot").allowed ? 1 : 0, fix: "robots.txt blocks Googlebot from /. Remove that Disallow." },
  { id: "title", weight: 10, pass: frac(pages, (p) => p.titleLen >= 10 && p.titleLen <= 65), fix: "Give every page a unique <title> of 10–65 characters that names what the page is." },
  { id: "description", weight: 8, pass: frac(pages, (p) => p.descLen >= 50 && p.descLen <= 170), fix: "Add a meta description of 50–170 characters to every page." },
  { id: "canonical", weight: 7, pass: frac(pages, (p) => !!p.canonical), fix: "Add <link rel=\"canonical\"> pointing at each page's preferred URL." },
  { id: "h1", weight: 6, pass: frac(pages, (p) => p.h1 === 1), fix: "Use exactly one <h1> per page." },
  { id: "lang", weight: 3, pass: frac(pages, (p) => !!p.lang), fix: "Set <html lang=\"…\">." },
  { id: "sitemap", weight: 10, pass: sm.found ? (sm.lastmod ? 1 : 0.7) : 0, fix: sm.found ? "Add <lastmod> dates to the sitemap." : "Publish /sitemap.xml and list it in robots.txt (Sitemap: …)." },
  { id: "robots_txt", weight: 4, pass: robotsOk ? 1 : 0, fix: "Publish /robots.txt (even an allow-all one with a Sitemap: line)." },
  { id: "speed", weight: 7, pass: avgMs === null ? 0 : avgMs < 800 ? 1 : avgMs < 1800 ? 0.5 : 0, fix: `Pages took ~${avgMs}ms to download. Cache HTML at the edge/CDN.` },
  { id: "alt", weight: 4, pass: frac(pages, (p) => p.imgs === 0 || p.noAlt / p.imgs <= 0.1), fix: "Add alt text to images." },
  { id: "og", weight: 6, pass: frac(pages, (p) => p.ogTitle && p.ogImage), fix: "Add og:title and og:image so links unfurl on X, LinkedIn and chat apps." },
];

const geoChecks = [
  { id: "answer_bots_robots", weight: 20, pass: answerBots.filter((b) => b.robotsAllowed).length / answerBots.length, fix: `robots.txt blocks AI answer bots: ${answerBots.filter((b) => !b.robotsAllowed).map((b) => b.token).join(", ") || "none"}. Allow them (they quote and link you; they are not training crawlers).` },
  { id: "answer_bots_edge", weight: 15, pass: answerBots.filter((b) => b.fetchStatus === 200).length / answerBots.length, fix: `Your server/CDN refused: ${blockedAtEdge.filter((b) => b.kind === "answer").map((b) => `${b.token} (${b.fetchStatus})`).join(", ") || "none"}. If you use Cloudflare, check Security → Bots → "Block AI bots" / AI Crawl Control. (This test sends the bot's user-agent from our IP; real bots come from verified IPs, so confirm in your CDN.)` },
  { id: "server_text", weight: 25, pass: frac(pages, (p) => !p.clientRendered && p.words >= 150), fix: `Pages show little or no text without JavaScript (home: ${homeWords} words). AI fetchers mostly do not run JS. Server-render or prerender the content.` },
  { id: "llms_txt", weight: 8, pass: llmsOk ? (llmsShaped ? 1 : 0.6) : 0, fix: llmsOk ? "llms.txt exists but is not in the usual shape (# Title, > summary, ## sections of [links](https://…))." : "Add /llms.txt: a short Markdown map of your key pages. Cheap insurance; no major engine has promised to use it." },
  { id: "org_entity", weight: 10, pass: has("Organization", "Corporation", "LocalBusiness", "Person") ? (pages.some((p) => p.ld.sameAs) ? 1 : 0.6) : 0, fix: "Add Organization JSON-LD on the home page with name, url, logo and sameAs links (X, LinkedIn, GitHub, Product Hunt) so engines tie mentions to you." },
  { id: "bing", weight: 7, pass: robotsAllows(robots, "Bingbot").allowed && botRows.find((b) => b.token === "Bingbot")?.fetchStatus === 200 ? 1 : 0, fix: "Bing is blocked. Bing's index feeds Copilot and other AI products; allow Bingbot." },
  { id: "freshness", weight: 7, pass: frac(pages, (p) => p.modified), fix: "Show when content was updated (dateModified in JSON-LD or a visible <time datetime>)." },
  { id: "llms_full", weight: 3, pass: llmsFullR.ok && !/<html/i.test(llmsFullR.body.slice(0, 500)) ? 1 : 0, fix: "Optional: /llms-full.txt with the full text of your docs/key pages." },
  { id: "links", weight: 5, pass: frac(pages, (p) => p.internal >= 5), fix: "Link key pages to each other with descriptive anchor text so crawlers find them." },
];

const aeoChecks = [
  { id: "jsonld", weight: 15, pass: frac(pages, (p) => p.ld.types.length > 0), fix: "Add JSON-LD to every page type (WebSite, Organization, SoftwareApplication/Product, Article, BreadcrumbList)." },
  { id: "jsonld_valid", weight: 5, pass: pages.some((p) => p.ld.errors.length) ? 0 : 1, fix: "Some JSON-LD blocks do not parse. Fix the JSON." },
  { id: "faq", weight: 15, pass: has("FAQPage", "QAPage") ? 1 : 0, fix: "Add an FAQ section answering the questions buyers ask, marked up as FAQPage." },
  { id: "questions", weight: 15, pass: frac(pages, (p) => p.questions >= 2), fix: "Write headings as the questions people ask (\"How much does X cost?\") with the answer in the first sentence below." },
  { id: "answer_first", weight: 10, pass: frac(pages, (p) => p.firstPWords >= 12 && p.firstPWords <= 80), fix: "Open each page with a 1–3 sentence direct answer of what it is, who it is for and the key fact." },
  { id: "structure", weight: 10, pass: frac(pages, (p) => p.lists >= 1), fix: "Use lists and tables for steps, specs, prices and comparisons; answer engines lift these directly." },
  { id: "product_type", weight: 15, pass: has("SoftwareApplication", "WebApplication", "MobileApplication", "Product", "Service", "Course", "Article", "BlogPosting", "JobPosting", "Event", "Recipe", "LocalBusiness") ? 1 : 0, fix: "Mark up what you sell: SoftwareApplication (with offers/price) for an app, Product, Service, or Article for posts." },
  { id: "breadcrumbs", weight: 5, pass: has("BreadcrumbList") ? 1 : 0, fix: "Add BreadcrumbList JSON-LD on inner pages." },
  { id: "website", weight: 10, pass: has("WebSite") ? 1 : 0, fix: "Add WebSite JSON-LD (name, url) on the home page." },
];

const result = {
  tool: "getpicked",
  version: "0.1.0",
  scannedAt: new Date().toISOString(),
  site: origin,
  scores: { seo: score(seoChecks), geo: score(geoChecks), aeo: score(aeoChecks) },
  robots: robotsOk ? { found: true, sitemaps: robots.sitemaps } : { found: false },
  llmsTxt: { found: llmsOk, shaped: llmsShaped, bytes: llmsOk ? llmsR.body.length : 0 },
  sitemap: { found: sm.found, urls: sm.urls.length, lastmod: sm.lastmod, partial: sm.partial },
  bots: botRows.map(({ ua, ...b }) => b),
  schemaTypes: [...allLd].sort(),
  pages: pages.map(({ sample, ...p }) => ({ ...p, ld: p.ld.types })),
  homeTextSample: pages[0]?.sample,
  checks: { seo: seoChecks, geo: geoChecks, aeo: aeoChecks },
};

// ---------- report ----------
const pct = (x) => `${Math.round(x * 100)}%`;
const bar = (s) => "█".repeat(Math.round(s / 10)) + "░".repeat(10 - Math.round(s / 10));
const failing = [
  ...seoChecks.map((c) => ({ ...c, area: "SEO" })),
  ...geoChecks.map((c) => ({ ...c, area: "GEO" })),
  ...aeoChecks.map((c) => ({ ...c, area: "AEO" })),
]
  .filter((c) => c.pass < 0.999)
  .map((c) => ({ ...c, lost: c.weight * (1 - c.pass) }))
  .sort((a, b) => b.lost - a.lost);

const L = [];
L.push(`# getpicked scan: ${origin}`, "");
L.push(`Scanned ${new Date().toUTCString()} · ${okPages.length}/${pages.length} pages read · sitemap: ${sm.found ? `${sm.urls.length}${sm.partial ? "+" : ""} URLs` : "none"}`, "");
L.push("| | Score | |", "|---|---|---|");
L.push(`| **SEO** (Google can find and rank you) | **${result.scores.seo}**/100 | \`${bar(result.scores.seo)}\` |`);
L.push(`| **GEO** (AI engines can read and cite you) | **${result.scores.geo}**/100 | \`${bar(result.scores.geo)}\` |`);
L.push(`| **AEO** (your pages answer questions in a liftable way) | **${result.scores.aeo}**/100 | \`${bar(result.scores.aeo)}\` |`, "");
L.push("## Fix these first", "");
failing.slice(0, 10).forEach((c, i) => L.push(`${i + 1}. **[${c.area}] ${c.id}** (${pct(c.pass)} passing, ~${Math.round(c.lost)} pts): ${c.fix}`));
if (!failing.length) L.push("Nothing failing. Next: buyer-question pages and listings on other sites.");
L.push("", "## What each bot gets from your home page", "", "| Bot | For | robots.txt | Fetch | Words seen |", "|---|---|---|---|---|");
for (const b of botRows)
  L.push(`| ${b.token} | ${b.who} | ${b.robotsAllowed ? "allowed" : `**blocked** (${b.robotsWhy})`} | ${b.ua ? (b.fetchStatus === 200 ? "200" : `**${b.fetchStatus}**`) : "n/a"} | ${b.words ?? "n/a"} |`);
L.push("", `Home page text without JavaScript (${homeWords} words): "${(pages[0]?.sample || "").slice(0, 200)}${homeWords > 30 ? "…" : ""}"`, "");
L.push("## Pages", "", "| Page | Status | Words (no JS) | Title | Desc | Canonical | Schema | Q-headings |", "|---|---|---|---|---|---|---|---|");
for (const p of pages)
  L.push(`| ${p.url.replace(origin, "") || "/"} | ${p.status || p.error} | ${p.words}${p.clientRendered ? " ⚠️JS-only" : ""} | ${p.titleLen} ch | ${p.descLen} ch | ${p.canonical ? "yes" : "no"} | ${p.ld.types.join(", ") || "none"} | ${p.questions} |`);
L.push("", `Schema types found: ${result.schemaTypes.join(", ") || "none"} · llms.txt: ${llmsOk ? (llmsShaped ? "yes" : "yes (odd shape)") : "no"} · robots.txt: ${robotsOk ? "yes" : "no"}`);
L.push("", "_Scores are getpicked's own weighted checklist, not a ranking promise. No tool can guarantee an AI engine will cite you; these checks remove the reasons it can't._");
const md = L.join("\n");

if (OUT) {
  mkdirSync(OUT, { recursive: true });
  const host = new URL(origin).hostname.replace(/^www\./, "");
  const f = join(OUT, `${host}-${result.scannedAt.slice(0, 10)}.json`);
  writeFileSync(f, JSON.stringify(result, null, 2));
  writeFileSync(f.replace(/\.json$/, ".md"), md);
  log(`  saved ${f}`);
}
console.log(md);
