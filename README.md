# Local Resume Generator

A single-user Next.js resume generator that runs on your local machine.

## What is stored locally

- Resume profile: `data/resume-profile.json`
- Company application history: `data/company-history.json`
- Generated resume and cover-letter files: through the existing local save APIs
- UI cache for instant new resume tabs: browser `localStorage`

Supabase, authentication, remote profile storage, and Supabase environment variables have been completely removed.

## Requirements

- Node.js 22 or newer
- npm
- Internet access for OpenAI or Anthropic API calls

## Setup

1. Copy `.env.local.example` to `.env.local` if needed.
2. Add at least one AI provider API key.
3. Install dependencies:

```bash
npm install
```

4. Start the local development server:

```bash
npm run dev
```

5. Open `http://localhost:3000`.
6. Open **Profile**, enter your resume information, and click **Save**. A fresh checkout has no profile; `data/resume-profile.example.json` shows the shape.

The Profile page writes directly to `data/resume-profile.json`. New resume tabs use a browser cache immediately and refresh from the JSON file in the background.

## Production mode

```bash
npm run build
npm start
```

## Environment variables

The app supports OpenAI and Anthropic variables in `.env.local`. Set `OPENAI_API_KEY` to your OpenAI key and `OPENAI_MODEL` to the model you want to use (default: `gpt-4.1-mini`). The **OpenRouter** button in the UI uses `OPENROUTER_API_KEY` and `OPENROUTER_MODEL` (any OpenRouter model id, e.g. `anthropic/claude-sonnet-4.5`; default `openai/gpt-4.1-mini`). No Supabase variables are needed.

## Local profile persistence

- `data/resume-profile.json` is the single source of truth for profile information.
- Opening the app or Profile page only reads this file.
- The file is updated only after clicking **Save Profile** on the Profile page.
- Browser storage is used only as a read cache for faster tab startup and never writes back to the JSON file automatically.

## How a resume is generated

Every provider (OpenAI, OpenRouter, Anthropic) and both templates go through one pipeline, `lib/pipeline/generate.ts`:

| Step | Where | What |
| --- | --- | --- |
| JD preparation | local | Normalize the JD, strip job-board metadata, extract preliminary keywords, duty lines, eligibility gates and years required (`jd-prep.ts`). |
| AI call 1 | model | Deep JD intelligence (discipline, seniority, domain, prioritized requirements with stable ids) plus a temporary, in-memory experience pool for each employer (`prompts.ts`). |
| Selection | local | Validate records (era, specialized claims, evidence labels, seniority), deduplicate, rank, coverage-aware selection under 7/6/4 maxima, blueprint (`select.ts`). |
| AI call 2 | model | Bullets, then skills, then summary, each bullet linked to its records and requirement ids. |
| Validation | local | Ground-truth employment overlay, normalization, deterministic checks (`validate.ts`). |
| AI call 3 | model | Independent skeptical review with anchored 1-4 rubrics per bullet, coverage judgments and targeted patches. Mandatory in **Maximum** mode; in **Standard** mode only when the first pass has findings. |
| Final gates | local | Patches are accepted only if they add no critical/major problems or new figures; anything critical left is removed; coverage matrix and multidimensional scores (`scoring.ts`). |
| PDF | local | Render, extract text from the actual PDF, verify it matches, and rebalance density to avoid sparse pages (`pdf.ts`). |

The temporary experience pool exists only for the request. The report stores selection statistics and reasons, never the pool.

### Evidence and the review state

The profile normally holds only employers, titles, dates and product descriptions, so most bullets describe *suggested* work that fits each employer. Those bullets are marked as pending confirmation, and the result is shown as **Review required** until the candidate confirms them. Only figures written in a company's **Confirmed highlights** (Profile page) can appear as metrics; adding highlights and technologies there makes bullets evidence-backed. Specialized qualifications (clearances, GovCloud, FedRAMP, NIST/STIG, certifications) are never added unless the profile contains them; they are reported as qualification gaps.

### Scores

Scores are internal estimates, not an ATS score. Weights live in `lib/pipeline/config.ts` (required qualifications 25%, core responsibilities 20%, evidence and consistency 15%, depth and achievements 15%, seniority 10%, preferred qualifications 5%, writing 5%, ATS structure and PDF 5%). Readiness (ready / review required / blocked) is decided by the gates, never by the aggregate number.

Each generation writes `generation_report.json` next to the PDF. Set `AI_PRICE_INPUT_PER_MTOK` and `AI_PRICE_OUTPUT_PER_MTOK` to see cost in the report (prices are never guessed). `RESUME_GENERATION_MODE=standard` changes the default mode.

## Checks

```bash
npm run typecheck
npm run lint
npm test            # unit, regression, adversarial and PDF tests (Puppeteer)
npm run build
```

Benchmarks against real providers (cost money, read local data only):

```bash
npm run build
RESUME_OUTPUT_DIR=.cache/benchmark-output npx next start -p 3311   # never overwrites resume/
node scripts/benchmark-run.mjs --port 3311 --provider openrouter
node scripts/benchmark-judge.mjs        # blind old-vs-new judgement
npm run benchmark                       # deterministic before/after comparison
```

## Privacy

`data/resume-profile.json`, `data/company-history.json` and everything under `resume/` are gitignored. Only contact-free candidate data (employers, titles, dates, descriptions, confirmed highlights) is sent to the AI provider.
