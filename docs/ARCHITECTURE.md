# ProjectMentor AI — Architecture

Stratum has eight modules, built in four milestones:

1. **Milestone 1:** study of agentic AI and project mentoring (§1), architecture, agent roles and data models (§2–§4), student onboarding with skill assessment (Module 1), and idea submission with the pipeline trigger (Module 2, submission part).
2. **Milestone 2:** feasibility, scope, technology and planning agents, checked end to end with sample ideas (Modules 2–4).
3. **Milestone 3:** risk agent, AI mentor with weekly check-ins, progress tracking with plan adjustment, and report generation (Modules 5–7).
4. **Milestone 4:** faculty dashboard with health score, AI mentor summary, feedback, filters and mentor assignment (Module 8), end-to-end testing, prompt and reliability work, and documentation (§6).

The app has two modes. Demo mode runs rule-based agents in the browser. Live mode uses the server, the SQLite database and an OpenAI-compatible AI service. In live mode the four specialist agents run as separate calls with saved status for each step. Mentor check-ins, plan adjustment, reports and faculty summaries are also built.

---

## 0. Modules and milestone status

| # | Module | Kind | Current status |
|---|---|---|---|
| 1 | Student Profile and Skill Assessment | Frontend module | Built: profile, self-ratings, skill quiz, skill assessment score (the score is stored; the screen shows "Skills for this project") |
| 2 | Project Idea Submission and Feasibility Analysis | Form + agent | Built: independently validated step with retries |
| 3 | Project Scope Definition and Technology Stack Recommendation | Agent | Built: runs after feasibility and consumes its result |
| 4 | Milestone and Timeline Planning | Agent | Built: runs in parallel with risk after scope |
| 5 | Risk Assessment | Agent | Built: runs in parallel with planning after scope |
| 6 | Conversational Mentor Interaction | Interactive module (chat) | Built: project-aware live replies, persisted conversation, and weekly check-ins |
| 7 | Documentation and Report Generation | Interactive module (on demand) | Built: synopsis, methodology, progress, and final reports with export |
| 8 | Faculty Monitoring Dashboard | Read-only view + agent | Built (Milestone 4): faculty role, health score, AI mentor summary (rule-based in demo mode), feedback notes, search and filters, mentor assignment |

---

## 1. Research basis

### 1.1 Agentic AI workflow patterns

| Pattern | What it is | How we use it |
|---|---|---|
| **Orchestrator–workers** | A coordinator splits a task and hands sub-tasks to specialist agents, then combines their results. | The report contract and registry model four specialist responsibilities. Current execution uses one deterministic engine or one consolidated LLM request to produce all four sections; it does not yet make four separate model calls. |
| **Prompt chaining / DAG** | Each agent's output becomes the next agent's input, and agents that don't depend on each other run in parallel. | The registry documents the intended dependency graph. The current report generator produces validated sections together rather than executing an independent agent DAG. |
| **Specialisation** | Narrow agents with focused prompts are more reliable and easier to evaluate than one general prompt. | One agent per mentoring concern: feasibility, scope & stack, timeline, risk. |
| **Conversational agents** | An agent that keeps a dialogue history and grounds its answers in shared context. | The Mentor (module 6) answers using project, student, blueprint, and recent conversation context; weekly check-ins capture accomplishments, blockers, and next focus. |
| **Human-in-the-loop** | People review or override agent output at checkpoints. | Students edit their profile and re-submit; faculty review is a later milestone. |
| **Asynchronous runs + polling** | Long LLM jobs run in the background; the client polls run status. | `POST …/pipeline-runs` returns a queued run at once; the UI polls `GET /pipeline-runs/:id`. |

### 1.2 Academic project mentoring methodology

These principles shape what the agents will produce:

- **Scaffolding / zone of proximal development.** Guidance is pitched just above the student's current level, so the skill assessment (Module 1) is an input to every agent.
- **Scope before solution.** Supervisors first agree the problem, users and boundaries, then the technology. Module 3 defines scope and stack together for this reason.
- **Milestone-based supervision.** Projects are assessed in phases (synopsis → design → implementation → testing → report). The planner (Module 4) produces these phases, scaled to the weeks available.
- **Early risk identification.** Supervisors ask "what could stop you?" in week 1. The risk agent (Module 5) gives every risk a mitigation.
- **Socratic mentoring.** The mentor (Module 6) asks guiding questions instead of only giving answers, supporting learning rather than replacing it.
- **Academic integrity.** Generated report text (Module 7) is a starting point the student must rewrite in their own words.

---

## 2. Multi-agent system

### 2.1 Agent roles

| Module | Agent | `id` | Inputs | Output |
|---|---|---|---|---|
| — | Orchestrator | — | Project idea, student profile, run id | Executes agent DAG, persists steps/results, handles retries/cancel/failure |
| 2 | Feasibility Analysis | `feasibility` | Idea, skills, weekly hours, duration | `FeasibilityResult`: score 0–100, verdict, notes |
| 3 | Scope & Tech Stack | `scope_tech` | Idea, feasibility, skills | `ScopeAndStackResult`: problem, users, objectives, in/out of scope, success criteria, tech stack |
| 4 | Milestone Planning | `planner` | Duration, scope & stack | `MilestonePlanResult`: milestones with weeks and deliverables |
| 5 | Risk Assessment | `risk` | Idea, skills, scope & stack | `RiskResult`: risks with severity and mitigation |
| 6 | Mentor chat | — (interactive) | Profile, pipeline results, conversation history | Context-grounded `MentorMessage` replies and weekly check-ins |
| 7 | Report generation | — (on demand) | Project, pipeline results, milestone progress | `ProjectReport` (synopsis, methodology, progress or final) |

The source of truth for agent roles and dependencies is `src/agents/registry.ts`.

### 2.2 Execution graph

```
                                         ┌──► Milestone Planning (4)
Feasibility (2) ──► Scope & Tech Stack (3)┤
                                         └──► Risk Assessment (5)
   stage 1               stage 2                 stage 3 (parallel)

After the run completes:  Mentor check-ins (6)  ·  Reports (7)

After a student changes milestone progress, a planner-only pipeline run uses the prior blueprint and the new status to adjust the remaining plan. Feasibility, scope, and risk results are retained.
```

The server executes feasibility, then scope and technology, then planning and risk concurrently. Each result is independently validated. A failed agent retries once; if it still fails, dependents that have not started are marked failed. The student can cancel an active run. Retrying from the page creates a new run.

### 2.3 Sequence: local analysis run

```
Student         Frontend + local storage    Local LLM proxy          LLM provider
  │ submit idea     │                            │                        │
  │────────────────►│ create queued run          │                        │
  │                 │ POST /api/projects/analyze │                        │
  │                 │───────────────────────────►│ validate + minimize    │
  │                 │                            │ POST chat/completions  │
  │                 │                            │───────────────────────►│
  │                 │                            │◄──── JSON response ────│
  │                 │                            │ validate report        │
  │                 │◄──── validated report ─────│                        │
  │                 │ save result and poll state │                        │
  │◄────────────────│ show report + source mode  │                        │
```

---

## 3. Data models

TypeScript definitions live in `src/types/models.ts`.

```
User 1 ── 1 StudentProfile 1 ──── * ProjectIdea 1 ──── * PipelineRun 1 ──── 4 AgentStep
                │                          │                     │
                ├── SkillRating[]          ├── * MentorMessage   └── PipelineResults (when completed)
                └── SkillAssessment        └── * ProjectReport
```

| Entity | Key fields | Built in |
|---|---|---|
| **User** / **AuthSession** | `id`, `name`, `email` / `{ user, token }` | M1 |
| **StudentProfile** | `id`, `userId`, `name`, `rollNumber`, `college`, `course`, `year`, `skills: SkillRating[]`, `priorProjects: none\|one\|several`, `weeklyHours`, `assessment`, timestamps | M1 |
| **SkillRating** | `skill`, `category`, `selfLevel: 1\|2\|3`, `quiz?: { correct, total, level }`, `level` (quiz level if taken, else self-rating) | M1 |
| **SkillAssessment** | `score 0–100`, `level: beginner\|intermediate\|advanced`, `strengths[]`, `growthAreas[]`, `verifiedShare`, `assessedAt` | M1 |
| **ProjectIdea** | `id`, `studentId`, `title`, `description`, `domain: ai_ml\|web\|mobile\|iot\|data\|other`, `customDomain?` (student's own type when `other`), `durationWeeks`, `latestRunId?`, `createdAt` | M1 |
| **PipelineRun** | `id`, `projectId`, `status: queued\|running\|completed\|failed`, `analysisMode?: demo\|live`, `steps: AgentStep[]`, `results?`, `createdAt`, `finishedAt?` | Current frontend demo pipeline |
| **AgentStep** | `agentId: feasibility\|scope_tech\|planner\|risk`, `status`, `startedAt?`, `finishedAt?`, `summary?`, `error?` | M1 (created as `queued`) |
| **PipelineResults** | `feasibility`, `scopeAndStack`, `plan`, `risk` (one result per agent, see §2.1) | M2 |
| **MentorMessage** | `id`, `projectId`, `role: student\|mentor`, `text`, `createdAt` | M3 |
| **ProjectReport** | `id`, `projectId`, `kind: synopsis\|methodology\|progress\|final`, `content`, `createdAt` | M3 |

### Skill quiz

Students first rate each skill themselves (`selfLevel`), then take a short multiple-choice quiz (`src/lib/questionBank.ts`, `src/components/SkillQuiz.tsx`):

- The bank has 39 questions: 3 for each of the 13 skills, one easy, one medium and one hard. Answer options are shuffled every time the quiz starts.
- The quiz covers up to 5 skills (about 15 questions), starting with the highest self-rated, since an over-estimate there would hurt the plan most.
- Each skill's quiz level is the sum of the difficulties answered correctly, out of 6. A score of 5–6 is advanced, 2–4 is intermediate and 0–1 is beginner.
- `SkillRating.level` is the quiz level when there is one, otherwise the self-rating. The agents will use `level`.
- The quiz is a required step of onboarding. Skills beyond the top 5 keep their self-rating, or an earlier quiz result.
- In Edit profile, only skills that were added or whose self-rating changed are quizzed again, before saving. If no skills changed, the profile saves with no quiz. Removed skills need no test.

The answers currently ship to the browser, which is fine for a self-check. For graded use, the backend should serve questions without answers and score them on the server.

### Skill assessment scoring

The score is calculated in `src/lib/skills.ts` and is out of 100:

- **Skills (up to 60 points):** the sum of the proficiency levels, which maxes out at 12 (for example, four advanced skills).
- **Experience (up to 25 points):** 0 for no prior projects, 12 for one, 25 for several.
- **Time (up to 15 points):** one point per weekly hour, up to 15 hours.

The level is advanced at 70 or above, intermediate at 40–69, and beginner below 40. Strengths are the skills rated advanced. Growth areas first list any skill where the quiz came out lower than the self-rating, then gaps such as no Git, no data skills, no UI skills, no prior projects, or fewer than 5 hours a week.

---

## 4. API contract

All bodies are JSON and use the models above. Errors return `{ "message": string }` with a 4xx/5xx status.

| Method | Path | Body | Returns | Milestone |
|---|---|---|---|---|
| `POST` | `/auth/register` | `{ name, email, password, role?, facultyCode?, department?, specializations?, capacity? }` | `AuthSession` (409 if email exists, 403 if the faculty code is wrong, 422 if a faculty account has no department or area) | M1, M4 |
| `POST` | `/auth/login` | `{ email, password }` | `AuthSession` (401 on bad credentials) | M1 |
| `POST` | `/auth/logout` | — | 204 (invalidates token) | M1 |
| `POST` | `/auth/reset-password` | `{ email, password }` | 204, or 404 if no account has that email | M1 |
| `POST` | `/students` | Profile fields (+ client `assessment`) | `StudentProfile` | M1 |
| `PUT` | `/students/:id` | Profile fields (+ client `assessment`) | `StudentProfile` | M1 |
| `GET` | `/students/:id/projects` | — | `ProjectIdea[]` | M1 |
| `POST` | `/projects` | `{ studentId, title, description, domain, customDomain?, durationWeeks }` | `ProjectIdea` | M1 |
| `GET` | `/projects/:id` | — | `ProjectIdea` (incl. `latestRunId`) | M1 |
| `DELETE` | `/projects/:id` | — | `204`; also deletes the project's pipeline runs | M1 |
| `POST` | `/projects/:id/pipeline-runs` | — | `PipelineRun`, status `queued`: **the pipeline trigger** | M1 |
| `GET` | `/pipeline-runs/:id` | — | `PipelineRun` with step statuses and results when completed | M2 |
| `GET` | `/projects/:id/milestones` | — | Saved milestone progress | M3 |
| `PUT` | `/projects/:id/milestones/:week` | `{ status }` | `{ progress, adjustmentRun? }`; changed progress queues a planner adjustment when a blueprint exists | M3 |
| `GET` / `POST` | `/projects/:id/mentor/messages` | `{ text }` | `MentorMessage[]` / `{ studentMessage, mentorReply }` | M3 |
| `POST` | `/projects/:id/reports` | `{ kind: synopsis\|methodology\|progress\|final }` | Persisted `ProjectReport` with generated content | M3 |
| `GET` / `PUT` | `/faculty/me` | — / `{ department?, specializations (1–3 areas), capacity (1–60) }` | `FacultyMember`: department, areas, limit and current load. The department is locked once set: a different one gets 409; an account without one must send it once. Saving also assigns projects that have no mentor | M4 |
| `GET` | `/faculty/members` | — | `FacultyMember[]` for hand-over | M4 |
| `PUT` | `/faculty/projects/:id/mentor` | `{ facultyId }` | New mentor. Only the current mentor can hand over; an unassigned student can only be taken by yourself | M4 |
| `GET` | `/faculty/projects` | — | `FacultyProjectView[]`: every project with student, latest run, progress, last activity and saved summary. Faculty only (403 for students) | M4 |
| `GET` | `/faculty/projects/:id` | — | `FacultyProjectView` plus recent check-ins, messages and feedback notes | M4 |
| `POST` | `/faculty/projects/:id/notes` | `{ text }` (1–1000 characters) | `FacultyNote` (201), saved in `faculty_notes`. 20 per minute | M4 |
| `DELETE` | `/faculty/projects/:id/notes/:noteId` | — | 204; 404 unless the signed-in faculty member wrote the note | M4 |
| `GET` | `/projects/:id/notes` | — | `FacultyNote[]`, newest first. Student who owns the project only | M4 |
| `POST` | `/faculty/projects/:id/summary` | — | `MentorSummary` from the Mentor Summary agent, saved in `mentor_summaries` (201). Returns the saved one with `unchanged: true` (200) when nothing changed. 503 without an AI key, 10 per minute | M4 |
| `POST` | `/api/projects/analyze` | `{ project, profile }` | Validated `PipelineResults` | Local LLM proxy |
| `GET` | `/health` | — | `{ status, providerConfigured, model }` | Local LLM proxy |

The local proxy is implemented in `server/index.mjs`. It validates the incoming data, removes student names and IDs from the provider prompt, calls the configured OpenAI-compatible Chat Completions endpoint, parses JSON, validates the full result with Zod, and only then returns the report. Provider keys are read from backend-only `LLM_API_KEY`. The backend is local-development infrastructure, not an authenticated or production deployment.

**Authentication.** Every endpoint except `/auth/register`, `/auth/login`, `/auth/forgot-password`, and `/auth/reset-password` expects `Authorization: Bearer <token>` and acts only on the signed-in user's data (return 404 for anyone else's). Passwords are hashed with scrypt, sessions are signed and stored server-side for revocation, and login/reset attempts are throttled in memory. Password recovery emails a one-time, hashed-at-rest token that expires after 30 minutes; successful reset revokes existing sessions and outstanding reset links. Resend credentials and the trusted frontend base URL come from backend-only environment variables.

**Storage and deployment.** The local backend stores accounts, profiles, projects and runs in SQLite at `server/data/projectmentor.sqlite`. The server binds to loopback for development. This setup is for a single-machine demo; production needs a managed database, migrations, durable queue, HTTPS, secure cookies, and operational controls.

**Password recovery configuration.** Email recovery is unavailable in browser-only demo mode. Configure `RESEND_API_KEY`, `MAIL_FROM`, and `APP_BASE_URL` in the private backend environment. Successful and unknown-account reset requests return the same generic `202`; if Resend rejects delivery for an existing account, the token is discarded and the request returns a generic `503`. The backend builds links only from the configured `APP_BASE_URL`, never from an incoming Host header. Emails use the stable `/reset-password?token=…` path (Vercel SPA rewrites serve the app for it); `/forgot-password?token=…` remains supported. `FRONTEND_ORIGIN` is the local/CORS allowlist and must not be set to a production URL: `APP_BASE_URL` drives emailed links.

---

## 5. Frontend and local LLM proxy

| Concern | File |
|---|---|
| Data models (incl. later-milestone contracts) | `src/types/models.ts` |
| Agent registry, module list, DAG stages | `src/agents/registry.ts` |
| Skill catalog, assessment scoring | `src/lib/skills.ts` |
| Skill quiz questions and component | `src/lib/questionBank.ts`, `src/components/SkillQuiz.tsx` |
| API client (real backend or demo mode) | `src/services/api.ts` |
| Demo/local LLM pipeline execution and browser persistence | `src/services/demoPipeline.ts` |
| Provider abstraction, response schema and source mode | `src/services/ai.ts` |
| Local LLM proxy endpoint and server validation | `server/index.mjs` |
| Run status hook (polls until run completes or fails) | `src/hooks/usePipelineRun.ts` |
| Onboarding: details → skills → quiz → assessment; edit profile | `src/pages/Onboarding.tsx` |
| Idea submission + pipeline trigger | `src/pages/CreateProject.tsx` |
| Submitted idea + pipeline status | `src/pages/ProjectRun.tsx` |
| Weekly mentor check-ins | `src/pages/Mentor.tsx` |
| Project report generation and exports | `src/pages/Documentation.tsx` |
| Dashboard, project list | `src/pages/Home.tsx`, `src/pages/Projects.tsx` |
| Faculty dashboard and project page | `src/pages/FacultyDashboard.tsx`, `src/pages/FacultyProject.tsx` |
| Project health score (shared by both modes) | `src/lib/health.ts` |
| Rule-based mentor summary (demo mode and fallback) | `src/lib/mentorSummary.ts` |
| Dashboard search and filters | `src/lib/facultyFilters.ts` |
| Feedback panel (faculty) and feedback card (student) | `src/components/FacultyFeedback.tsx` |

**Demo mode vs. live analysis.** Leave `VITE_API_BASE_URL` blank for deterministic local analysis in browser storage. Set it to `http://127.0.0.1:3000` and run `npm run dev:api` for SQLite-backed authentication/projects and the four-agent OpenAI pipeline. Remote provider failures do not silently fall back to demo output.

Copy `.env.example` to `.env`, set `JWT_SECRET` and `LLM_API_KEY` there, then run `npm run dev:api` and `npm run dev` in separate terminals. Initial analysis uses four OpenAI calls; each mentor reply and plan adjustment uses one. Calls may retry once and can incur provider charges. Do not expose the local backend to a public network.

**Accounts:** `src/services/auth.ts`, `src/auth/AuthContext.tsx` (`useAuth`, `RequireAuth`), `src/pages/Auth.tsx`, `src/components/UserMenu.tsx`. In demo mode, accounts live in this browser with salted SHA-256 hashes. That only makes the flow demonstrable; it is not real security.

**Routes:** `/` · `/register` · `/sign-in` · `/forgot-password` · `/reset-password` are public. Password reset links point at `/reset-password?token=…`; `/forgot-password?token=…` is the legacy in-page form and still works. `/onboarding` · `/create` · `/projects` · `/projects/:projectId` require a student account. `/faculty` · `/faculty/projects/:projectId` require a faculty account (`RequireFaculty`); faculty who open a student page are sent to `/faculty`.

## 6. Milestone 4 additions

**Roles.** `users.role` is `student` (default) or `faculty`. Older databases get the column through a migration at start-up. Faculty sign-up needs `FACULTY_ACCESS_CODE` from the server `.env`; demo mode uses `STRATUM-FACULTY`.

**Health score.** `projectHealth()` gives 0–100 from four factors: feasibility (25%), schedule – overdue weeks, half-done counts as half (35%), risks – high and medium risks (15%), activity – days since the last progress change or mentor message (25%). Status: *at risk* (2+ weeks overdue, score < 50, or quiet > 21 days), *needs attention* (any overdue week, score < 70, quiet > 14 days, or no blueprint), otherwise *on track*.

**Mentor summary agent.** Input: project, today's date, feasibility, milestones with status, top risks, the last weekly check-ins and recent conversation. Output (Zod-checked): `summary`, `completed[]`, `blockers[]`, `nextSteps[]`, `attention` (none / watch / act) and `attentionReason`. The prompt tells the agent to use only facts from the input. The agent runs at temperature 0. The server saves a SHA-256 fingerprint of the input with the summary; when the input is the same (no new activity on the same day), Refresh returns the saved summary with `unchanged: true` (200) and makes no AI request.

**Faculty mentors.** Tables `faculty_profiles(user_id, specializations, capacity, department)` and `project_mentors(project_id, faculty_id, method auto|manual)`. `pickMentor()` (server `store.mjs`, frontend `src/lib/mentorAssignment.ts`): only faculty of the student's department who are under their limit are used. Priority 1: same department and same area. Priority 2: same department, any area. Inside a priority, the fewest projects wins. If nobody fits, there is no mentor yet (`mentorName` is null) and any faculty member can take the student. The department is compared with the student's `branch` (older profiles: `course`) without case or extra spaces; a student with no branch matches nobody. Ties go to the earliest sign-up. It runs when a project is created, when a faculty member signs up or changes areas, and at server start for projects without a mentor. Faculty sign-up requires a department and 1–3 areas (`/auth/register` gets `department`, `specializations` and `capacity`). Older databases get the `department` column by migration; old faculty set it once on the dashboard, and it is locked after that. The student's `GET /projects/:id` includes `mentorName`. Future work: student preferences and a coordinator who confirms the assignment, as many colleges do.

**Feedback and filters.** Faculty send short notes on a project (`faculty_notes` table; demo key `faculty-notes:<projectId>`). The student reads them on the project page. The dashboard filters by text, course, year and health; the filters live in the URL.

**AI reliability.** When an agent answer is not valid JSON or fails the schema, the retry adds the bad answer and the list of failed fields to the conversation, so the model fixes those fields instead of starting again. The mentor chat now also receives the current week and the status of each milestone.

**Testing.** `server/api.integration.mjs` has an end-to-end test with a mock AI: register → profile → idea → four agents (the first feasibility answer is invalid on purpose to test the retry) → milestone update → mentor chat → report → faculty list, detail and AI summary. Another test checks that students get 403 on faculty routes and that a wrong code is refused.
