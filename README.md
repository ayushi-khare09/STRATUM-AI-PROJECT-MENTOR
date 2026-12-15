# Stratum — AI Academic Project Mentor

Team project for the Infosys **AI Academic Project Mentor** brief (the PDF in this folder).
A student describes a project idea in 2–3 lines. Four AI agents turn it into a full blueprint: feasibility, scope and technology, a week-by-week plan, and risks. The student then tracks progress, talks to a mentor, and generates reports.

## Milestone status

| Milestone (from the brief) | Status |
|---|---|
| **1** – Research, architecture, student onboarding, idea submission | Done |
| **2** – Feasibility, scope, technology and planning agents; end-to-end validation | Done |
| **3** – Risk agent, mentor check-ins, progress tracking with plan adjustment, documentation | Done |
| **4** – Faculty dashboard, end-to-end testing, prompt tuning, final documentation | Done: faculty dashboard with health and mentor summaries, end-to-end test, smarter retries. Project report and final deck are done. |

## Changes on 5 December 2026

- **Mentor assignment is simpler.** Only teachers from the student's own department are used (and only while they are under their student limit):

  | Priority | Allocation rule |
  |---|---|
  | 1 | Same department + same area |
  | 2 | Same department + any area |

  Inside a priority, the teacher with the fewest students gets the project. If nobody fits, the project shows "Not assigned yet" and any teacher can take the student. The old fallbacks (same area in another department, anyone with room) are removed.
- **Faculty department is locked** after sign-up. A teacher can still change areas and the student limit.
- **Tests:** 64 unit tests and 28 server tests pass, and `npm run build` passes.

## Changes on 4 December 2026

- **Faculty mentors:** each project gets one mentor, chosen by department and project area with an equal load. A mentor can hand a student over to another teacher. Faculty sign-up needs a department, 1–3 areas and a student limit.
- **Feedback:** faculty send short notes, and the student reads them on the project page.
- **Search and filters:** search by name, roll number, email or project. Filter by course, year and health. The filters stay in the address bar.
- **Roll / register number:** required in the student profile, saved on the server and shown to faculty.
- **Stable mentor summary:** the same input gives the same saved summary, with no new AI request.
- **Onboarding:** the "Share an idea" button on the profile page is hidden for students who already have a project. The empty pages (dashboard, projects, AI mentor, documentation) use the same "Share an idea" label.
- **Fix:** deleting a project or a note now works with the server (CORS allows DELETE).
- **Documents:** the project report (27 pages) and the 12-slide final deck are in `docs/`. `docs/ARCHITECTURE.md` and `docs/DEMO_GUIDE.md` are updated.
- **Tests:** 64 unit tests and 28 server tests pass, and `npm run build` passes.

## What the app does

### Landing page (signed out)
- Hero with a live **idea estimator**: type an idea and see a rough feasibility preview.
- How it works, features, FAQ, and real screenshots of the app in light and dark.
- One header and a one-line footer, with no repeated links or buttons.

### Accounts and Settings
- Register, sign in, sign out, and email-link password recovery (requires SMTP in backend mode).
- **Settings page** (left menu, or the account menu on a phone):
  - **Profile photo** – upload, change or remove. Cropped to a square; shown in the top bar and on the profile.
  - **Personal details** (all optional) – bio, roll / register number, phone, GitHub and LinkedIn links. Each is checked before saving.
  - **Appearance** – Light, Dark or System theme.
  - **Account** – edit the name. The email and member-since date are shown only.
  - **Password** – change it after entering the current one.
- The email is set at sign-up and cannot be changed. The name is edited only in Settings → Account and is the same everywhere (account, profile, top bar).

### Student profile and skill assessment (Module 1)
- A 4-step setup: **About you** (college, degree, branch, year) → **Your project** (mini or final-year project, team size, past projects, hours per week, interests) → **Skills** → **Skill quiz**.
- 13 built-in skills, plus **"Other"** to add any skill. About 47 more technologies are recognised, including other names such as *k8s* or *golang*.
- Every new or changed skill gets a **technology-specific quiz** (one easy, one medium, one hard question). A skill with no bank questions gets three experience questions instead.
- The profile page shows the student's details, bio and links, skill levels, strengths and areas worth growing.

### Idea submission and the agent pipeline (Modules 2–5)
- Validated idea form (title, description, project type, duration).
- Four agents run in order, each with a visible status, one retry, and cancel:
  **Feasibility → Scope and technology → Planning → Risk**.
- The **project page** shows four summary boxes (feasibility score, timeline, progress, top risk) and five tabs named after the agents: **Feasibility · Scope · Technology · Milestones · Risks**.
- Demo mode uses a deterministic engine (`src/agents/engine.ts`). It detects features in the idea text, matches them with the student's skills, team size and hours, and builds a realistic plan.

### Dashboard (signed in)
- Three summary tiles: projects, milestones completed, up next.
- **Current project card**
  - **Roadmap as week steps** – one numbered circle per week. Click a week to see its tasks.
  - **Real task checklist** – ticks are saved. First tick → week in progress. All ticked → week completed and the next week opens.
  - Days left or days late, a short **mentor tip** from the project's own plan, and "1 of 3 tasks done".
  - **I am stuck** – sends the problem to the mentor and opens the chat with the reply.
  - A completed week shows a short summary, **Go to next week** and **Reopen week**. The last week offers **Create final report**.
- **Project health** – feasibility score, four ratings and the top risks.
- **Skills for this project** – the skills the project needs, marked Ready / Basic / To learn, and which to learn first.
- Recent projects table and tips for a strong idea.

### Mentor chat (Module 6)
- One conversation per project, with dates, times and day dividers. History is kept per project.
- Replies are short and simple: *In short*, numbered steps, and a code example when useful. Follow-ups such as "explain simpler" work.
- The mentor knows the project's plan, the current week and the student's skills. If asked, it says it is not a person.

### Documentation (Module 7)
- On-demand synopsis, methodology, progress and final reports from the saved blueprint and progress.
- Export as PDF, Word or Markdown.

### Removed on purpose
- **Readiness score** – replaced by "Skills for this project". The score is still calculated and stored, because the backend expects it.
- **Pace tile** and **notifications** – removed at the user's request.
- **Hackathon, internship and personal-learning** project purposes – the brief is about academic projects, so only mini and final-year projects remain.

## Project structure

```
src/
  agents/      demo analysis engine and agent registry
  components/  shared UI: avatar, skill quiz, idea estimator, markdown, theme switch, user menu
  hooks/       project summaries and pipeline polling
  lib/         skills, question bank, mentor replies, weekly tasks, avatar, personal details, storage
  pages/       Home (landing + dashboard), Auth, Onboarding (profile), Settings, CreateProject,
               Projects, ProjectRun (blueprint), Mentor, Documentation
  services/    API layer (demo and live), auth, session, demo pipeline
server/        Node API with SQLite: accounts, profiles, projects, agents, integration tests
docs/          ARCHITECTURE.md and DEMO_GUIDE.md
```

## Tests

```bash
npm test        # 64 unit tests (vitest) + 28 server integration tests, including one end-to-end test
npm run build   # type check and production build
```

## Known limitations

- **Live AI mode:** AI-written quiz questions and plan adjustment in live mode were not tried yet.
- In demo mode the mentor and the quiz are built in, not real AI. The extra quiz questions should be reviewed by a subject expert.
- Saved **in this browser only**: profile photo, personal details (bio, phone, GitHub, LinkedIn), and the ticks on weekly tasks. The **roll / register number** is required in the profile and saved on the server, so faculty can see it and search by it. The week status itself is saved normally and reaches the server.
- Password change works in demo mode only. With the server, the password card is hidden.

## Faculty dashboard (Milestone 4)

Faculty see every student project. They can send feedback, but they cannot change student work.

- **Sign up:** on the register page choose **Faculty** and type the faculty access code.
  - Live mode: the code is `FACULTY_ACCESS_CODE` in `.env`. If it is empty, nobody can sign up as faculty.
  - Demo mode: the code is `STRATUM-FACULTY`. Faculty see the students who signed up in the same browser.
- **Faculty mentors:** at sign-up, faculty enter their department (for example Computer Science and Engineering), choose 1–3 areas (AI / ML, Web / Full stack, Mobile, IoT, Data, Other) and the most students they can mentor (default 15). Each new project gets one mentor. The student's branch is compared with the faculty department (ignoring capital letters and extra spaces). Only teachers from the student's own department are used, and only while they are under their limit. Priority:
  | Priority | Allocation rule |
  |---|---|
  | 1 | Same department + same area |
  | 2 | Same department + any area |

  Inside a priority, the teacher with the fewest students gets the project (a tie goes to the earliest sign-up). If nobody fits (no teacher from that department, or all of them are full), the project waits with "Not assigned yet", and any teacher can take the student with **Take this student**.
  Projects made before any faculty signed up are assigned when a faculty member joins. A mentor can hand a student over to another faculty member. The student sees "Faculty mentor: …" on the project page. Faculty can change their areas and limit with **Change** on the dashboard. The department is set at sign-up and then locked (a different one is refused with 409). Faculty accounts made before departments existed are asked to set one, once.
- **Student projects** (`/faculty`): **My students** (default) or **All projects**, counts, filter chips, and one row per project with week, progress, health and last update. The worst projects come first.
- **Search and filters:** search by student name, email or project title, and filter by course, year and health. The filters stay in the address bar, so going back from a project keeps them.
- **Project page** (`/faculty/projects/:id`): mentor summary, feedback to the student, weekly plan, health score with its four factors, top risks and weekly check-ins.
- **Feedback:** faculty write a short note (up to 1000 characters). The student sees it at the top of their project page under "Feedback from your faculty". Faculty can delete only their own notes.
- **Health score** (0–100, `src/lib/health.ts`): feasibility 25%, schedule 35%, risks 15%, activity 25%.
  - **At risk:** 2 or more weeks overdue, score under 50, or no update for over 21 days.
  - **Needs attention:** any overdue week, score under 70, no update for over 14 days, or no blueprint yet.
- **Mentor summary:** live mode uses the *Mentor Summary* AI agent (one request). Demo mode, or a server without a key, builds the summary from check-ins and progress with fixed rules. **Refresh** keeps the saved summary when nothing changed (no new activity on the same day), so the text stays the same and no AI request is used.
- Faculty accounts have no profile, no projects and no Settings page. Students get 403 on all `/faculty` routes.

See **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)** for the seven modules and their milestone status, the research basis, agent roles, data models and the proposed API contract.

**Demo mode:** leave `VITE_API_BASE_URL` blank to use deterministic project-specific analysis and browser storage.

**Live mode:** configure `LLM_API_KEY` in the backend `.env` to use the remote AI provider. The key stays in the Node process and is never sent to or bundled into the frontend. Live mode requires the backend and uses SQLite for accounts, profiles, projects, and pipeline runs. If the provider key is absent, the backend remains available and the frontend uses the built-in deterministic project-analysis engine; generated runs are labelled **Demo engine**, workspace diagrams and learning plans are labelled as blueprint-based, and mentor replies identify themselves as built-in. This fallback does not call or imitate an external AI provider. If a live pipeline is rejected for exhausted AI billing/quota, the run now explains the cause without futile retries and offers an explicit **Use demo engine** option; demo output is never labelled as live AI.

## Stack

- React + Vite + TypeScript
- Tailwind CSS v4
- Motion for React
- Lucide React icons
- React Router, React Hook Form and Zod

## Run locally

Requires Node.js 22.13+ (uses the built-in SQLite module).

```bash
npm install
npm run dev
```

### Run with the authenticated backend and a real AI model (Groq)

1. Copy `.env.example` to `.env` in the project root. The backend also reads `server/.env` for compatibility with setups that created the file from inside the `server` folder; values in `server/.env` take precedence if both files define the same setting.
2. Set `JWT_SECRET` to a random secret and `LLM_API_KEY` to your Groq API key in `.env`. Never put provider keys in a `VITE_` variable or share them in chat. Set `YOUTUBE_API_KEY` and `UNSPLASH_ACCESS_KEY` in the backend `.env` to enable live tutorial and image search. To allow faculty sign-up, set `FACULTY_ACCESS_CODE` to a private code you share only with faculty; keep it in `.env`, not `.env.example`.
   - **Email password recovery:** set `RESEND_API_KEY` and `MAIL_FROM` in the backend `.env`, and set `APP_BASE_URL` to the deployed frontend origin, e.g. `https://your-app.vercel.app`. Keep the Resend key only in backend environment variables. Reset emails point to `/reset-password?token=…` on that origin; do not set `APP_BASE_URL` to a backend or localhost URL. For initial testing, `MAIL_FROM=onboarding@resend.dev` can send only to the Resend account owner; after verifying a domain in Resend, use a sender from that domain.
   - **Groq:** set `LLM_BASE_URL=https://api.groq.com/openai/v1` and `LLM_MODEL=openai/gpt-oss-120b` (the `.env.example` defaults).
   - Optional: `LLM_MAX_TOKENS` (default 4000) limits each answer; `LLM_TIMEOUT_MS` (default 60000) limits the wait for each request.
3. Leave `VITE_API_BASE_URL=http://127.0.0.1:3000`; it switches account and project data to the server. The SQLite database lives at `server/data/projectmentor.sqlite`, resolved from the project folder regardless of which terminal folder starts the server. The API prints the full database path at startup.
4. Open two terminals in the project folder:

```powershell
npm run dev:api
```

```powershell
npm run dev
```

5. Open the Vite URL, register/sign in, complete your profile, and submit an idea. The project page polls SQLite-backed run state and displays each agent step. Failed runs can be retried; active runs can be cancelled.

Check backend readiness at `http://127.0.0.1:3000/health`. It reports whether each provider key is configured without returning the key; it does not verify the key or make a provider request. Test the live integrations by opening a project's **Learning Studio** (YouTube tutorials) and **Visual references** (Unsplash) while signed in. Provider failures are shown in the UI and never presented as live results.

The faculty dashboard's **AI insights** accepts free-text questions in live mode. Answers are generated from saved project plans, progress, check-ins and dashboard health data; the response includes linked evidence, recommendations and caveats. It needs `LLM_API_KEY` and the authenticated backend. The AI is advisory: verify cited records before acting. Groq billing or rate limits can still prevent live responses; check the Groq console's API usage and available credits if a run reports a quota failure.

Each initial live analysis makes four AI requests, one per agent. Each agent retries once after a failure, so a run can make up to eight requests. When an answer fails the JSON check, the retry sends the errors back to the model so it can fix them. A mentor reply, milestone plan adjustment or faculty mentor summary makes one request (with one retry). Responses are capped at 4,000 tokens per attempt (`LLM_MAX_TOKENS`). Each agent is told the exact JSON fields it must return, and its answer is checked against them. API usage may incur charges; monitor your API billing and use synthetic student data for demos. The provider receives project details, relevant student context (skills, course/year, experience, available hours, assessment), and recent mentor conversation text, but not account name or email.

### Security and known limitations

- The API binds to `127.0.0.1`; it is a classroom/demo server, not ready for public deployment.
- Password recovery requires Resend configured in the backend environment; reset links are one-time and expire after 30 minutes.
- Sessions are bearer tokens held by the frontend in local storage; use HTTPS and secure, httpOnly cookies before production deployment.
- SQLite is appropriate for a single-machine demo. Use a managed database, migrations, backups, and a durable job queue before multi-user hosting.
- The server enforces record ownership and login throttling, but needs additional production controls such as CSRF protection, audit logging, secret rotation, and deployment-level rate limits.

See [docs/DEMO_GUIDE.md](docs/DEMO_GUIDE.md) for the presentation flow and [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for agent and data-flow details.

Build check:

```bash
npm run build
```

## Git collaboration

1. Create a **public** repository on GitHub named `ai-academic-project-mentor-frontend`.
2. Do **not** initialize the GitHub repo with another README if you are pushing this starter as-is.
3. Extract this project folder, open a terminal inside it, then run:

```bash
git init
git add .
git commit -m "feat: add Milestone 1 frontend starter"
git branch -M main
git remote add origin https://github.com/YOUR-USERNAME/ai-academic-project-mentor-frontend.git
git push -u origin main
```

4. Share the repository link with the team. For the public repo, anyone can view and clone it; to push directly, teammates need write access. Add teammates in **Settings → Collaborators** or use pull requests from their own forks.
5. Agree on branch names and avoid everyone editing the same files at once. Suggested branches: `feat/onboarding`, `feat/project-submission`, `feat/api-integration`.

## Suggested team split

- Frontend owner: landing page, shared design system, integration coordination
- Teammate: onboarding and skill assessment improvements
- Teammate: project idea submission and API integration
- Teammate: AI/backend endpoints and OpenAPI contract
- Teammate: database/auth or testing/documentation (confirm the real team allocation together)

## Integration checklist

- [ ] Share `docs/ARCHITECTURE.md` §4 with the backend team and reconcile it with their OpenAPI/Swagger document
- [ ] Confirm API base URL, authentication, request/response schemas, and error formats
- [ ] Add `VITE_API_BASE_URL` to `.env.local` (never commit secrets)
- [x] API service layer (`src/services/api.ts`). Pages already call it.
- [x] Loading, success, empty, and error states
- [x] Faculty role and dashboard (Milestone 4)
- [x] Test student and faculty access separately

## UI library policy

This starter uses a custom design built on React, Tailwind CSS, Motion, and Lucide. Before copying in components from shadcn/ui, Aceternity UI, Magic UI, Kokonut UI, React Bits, or other repositories, verify current framework compatibility, dependencies, component-specific licensing, and attribution requirements.

## Security

- Never commit API keys, tokens, passwords, private `.env` files, or real student data.
- `.env*` files are ignored by Git except the tracked `.env.example`; it contains configuration examples and no key.
- A public repository makes its source code visible to everyone. Keep secrets and sensitive information out of it.
- The LLM proxy binds to `127.0.0.1` and is intended for local demos. Do not expose it publicly without adding authentication, rate limiting, abuse controls, and production-grade data handling.
