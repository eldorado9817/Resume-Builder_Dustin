# Local Resume Generator

A single-user Next.js resume generator that runs on your local machine.

## What is stored locally

- Resume profile: `data/resume-profile.json`
- Company application history: `data/company-history.json`
- Generated resume and cover-letter files: through the existing local save APIs
- UI cache for instant new resume tabs: browser `localStorage`

Supabase, authentication, remote profile storage, and Supabase environment variables have been completely removed.

## Requirements

- Node.js 20 or newer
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
6. Open **Profile**, enter your resume information, and click **Save**.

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
