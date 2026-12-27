# SentinelQA

**Website Quality Assurance & Launch-Readiness Platform for Micro and Small Web Agencies.**

SentinelQA helps web development teams run evidence-backed quality audits before launch and after deployments, compare re-audits to catch regressions, and share clean reports with clients.

```
Audit  →  Fix  →  Re-Audit  →  Compare  →  Share Client Report
```

---

## Key Capabilities

- **Instant & Project-Based Audits:** Run anonymous single-URL audits or sign in to organize client websites as Projects, maintain audit history, and run site-wide crawls (up to 250 pages via link discovery + `sitemap.xml`).
- **Unified 5-Pillar Scoring Engine:** Deterministic scoring across **SEO (30%)**, **Accessibility (20%)**, **Security (20%)**, **Content (15%)**, and **Performance (15%)** - with automatic renormalization when Performance is unavailable (`N/A`) and zero fabricated scores for unsupported checks. **Technical SEO** is presented separately as diagnostic-only.
- **Honest Confidence & Scope Transparency:** Calculates audit confidence from fetch status, evidence completeness, and static HTML vs. JavaScript-rendered SPA limitations. Optional headless-browser rendering (`PLAYWRIGHT_SERVICE_URL`, including Browserless) is supported for client-rendered SPAs.
- **Re-Audit Regression Comparison:** Compares compatible snapshots using stable check IDs to classify **Worsened**, **New / Newly Evaluated**, **Resolved**, **Improved**, **Persistent**, **Unsupported**, and **Measurement Variation** (suppressing minor network timing noise).
- **Client-Ready Reporting & Revocable Sharing:** Export standalone HTML reports, printable PDFs, and client comparison reports (`noindex, nofollow`, no internal IDs/secrets), or share read-only `/share/audit/:id` links with one-click revocation.
- **Suggested Code Fixes:** Context-aware HTML, Next.js, and WordPress copy-paste snippets generated from crawled page metadata and headings for manual review and implementation.

---

## Tech Stack

- **Frontend:** React 18, TypeScript, Vite, Tailwind CSS, Lucide Icons
- **Backend & Auth:** Supabase (PostgreSQL, Row-Level Security, Auth, Deno Edge Functions)
- **Testing:** Vitest, React Testing Library, `happy-dom`
- **Hosting:** Vercel (frontend) + Supabase Cloud (database & `analyze-seo` Edge Function)

---

## Local Development Setup

### 1. Prerequisites
- Node.js 18+ and npm
- A Supabase project (use a separate development project; never point local dev at production)

### 2. Install Dependencies
```bash
npm install
```

### 3. Configure Environment Variables
Create `.env.local` in `project/`:
```env
VITE_SUPABASE_URL=https://your-dev-project-ref.supabase.co
VITE_SUPABASE_ANON_KEY=your-dev-anon-or-publishable-key
```

### 4. Push Database Migrations & Deploy Edge Function (Dev Project)
```bash
npx supabase link --project-ref <your-dev-project-ref>
npx supabase db push --remote
npx supabase functions deploy analyze-seo --project-ref <your-dev-project-ref>
```

Optional Edge Function secrets (`npx supabase secrets set --project-ref <your-dev-project-ref> ...`):
- `PLAYWRIGHT_SERVICE_URL` - Headless browser endpoint (e.g., Browserless `/content?token=...` or self-hosted Playwright) for rendering JS SPAs
- `PAGESPEED_API_KEY` - Google PageSpeed Insights API key for synthetic Core Web Vitals (falls back to HTTP crawl timings when unavailable)

### 5. Run Locally
```bash
npm run dev
```

---

## Scripts

| Script | Description |
|---|---|
| `npm run dev` | Start local Vite development server |
| `npm run build` | Build production bundle into `dist/` |
| `npm run typecheck` | Run TypeScript type checking (`tsc --noEmit -p tsconfig.app.json`) |
| `npm run lint` | Run ESLint across the repository |
| `npm run test` | Run all Vitest unit & component tests |
| `npm run check` | Run `typecheck`, `lint`, and `test` sequentially |

---

## Security Architecture

- **SSRF & Crawl Safety:** `analyze-seo` validates URLs, blocks private/loopback/CGNAT/metadata IP ranges (`127.0.0.0/8`, `10.0.0.0/8`, `169.254.169.254`, `100.64.0.0/10`, IPv4-mapped IPv6), enforces `robots.txt` (`SentinelQABot`), rejects non-HTML responses, and cancels streams exceeding 5 MB.
- **Database Isolation (RLS):** User projects, audits, crawl jobs, and normalized child tables (`audit_pages`, `audit_resources`, `audit_issues`) are protected by owner-scoped Row-Level Security. Public sharing exposes only explicitly shared `website_audits` rows (`is_public = true`) and can be revoked at any time.
- **Persistent Rate Limiting & Job Locking:** Edge Function requests are rate-limited (`check_rate_limit` RPC restricted to `service_role`, with per-isolate fallback), and a partial unique index enforces at most one active (`pending`/`crawling`) crawl job per project.

---

## License

Private / Proprietary - SentinelQA.
