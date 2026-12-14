# AccessAI

AccessAI scans one publicly reachable website page with Playwright and axe-core, then presents detected violations, text contrast findings, and optional AI explanations. It is an automated aid, not a WCAG conformance assessment.

## Run locally

Requirements: Node.js compatible with Next.js 16 and Chromium for Playwright.

```bash
npm ci
npx playwright install chromium
npm run dev
```

Open http://localhost:3000. Enter a publicly reachable HTTP or HTTPS URL. Local and private network destinations are intentionally blocked. A scan covers one page, not a full site crawl.

Optional AI explanations require a server-only OpenAI key. Add this to `.env.local`:

```env
OPENAI_API_KEY=your_server_side_key
OPENAI_MODEL=gpt-4.1-mini
```

Never use a `NEXT_PUBLIC_` prefix for secrets.

## Features

- Browser-based axe-core scans and text contrast findings
- Severity-weighted indicative score and before/after rescan comparison
- Contrast improvement suggestions checked against WCAG AA text thresholds
- Optional AI explanations and JSON report download
- URL validation and safeguards against private network targets

## Deploy on Google Cloud Run

The scanner needs a Node.js server and Chromium. The included Dockerfile uses the matching Playwright image and builds the Next.js app for Cloud Run. Google Cloud CLI, a Google Cloud project with billing, and permissions to enable Cloud Run/Cloud Build/Artifact Registry are required.

1. Install and authenticate the [Google Cloud CLI](https://cloud.google.com/sdk/docs/install), then choose your project:

   ```bash
   gcloud auth login
   gcloud config set project YOUR_PROJECT_ID
   gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com
   ```

2. From the repository root, deploy the container:

   ```bash
   gcloud run deploy accessai --source . --region us-central1 --allow-unauthenticated --memory 2Gi --cpu 2 --timeout 300 --concurrency 2
   ```

3. If AI explanations are enabled, store `OPENAI_API_KEY` in Secret Manager and attach it to the service rather than putting it in source control or a command history. The scanner works without AI.

Cloud Run prints the public service URL after deployment. Review the service's maximum instance count and billing settings before sharing the URL. This starter setup does not include accounts, paid plans, persistent report history, a background queue, or durable cross-instance rate limiting.

For deployment details, see [Cloud Run source deployments](https://cloud.google.com/run/docs/deploying-source-code) and [Next.js deployment options](https://nextjs.org/docs/app/getting-started/deploying).

## Before selling access

This is a working prototype, not a finished multi-tenant SaaS. Add and review authentication, subscription billing, durable rate limits and job handling, privacy/terms pages, support/contact paths, monitoring, and data-retention choices before charging customers. Automated scan results do not certify WCAG conformance; manual evaluation is still required.
