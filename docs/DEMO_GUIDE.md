# ProjectMentor AI demo guide

## Before the demo

1. Use Node.js 22.13 or newer and run `npm install` in the project folder.
2. Copy `.env.example` to `.env`.
3. Put a fresh random value in `JWT_SECRET` and your OpenAI API key in `LLM_API_KEY`. Keep `.env` private; never paste either value into chat, screenshots, source code, or `VITE_` variables.
4. Set `FACULTY_ACCESS_CODE` in `.env` to a code for the faculty account (demo mode without the server uses `STRATUM-FACULTY`).
5. Keep `VITE_API_BASE_URL=http://127.0.0.1:3000` for the authenticated backend. Confirm the provider and database status at `http://127.0.0.1:3000/health`.
6. Start `npm run dev:api` and `npm run dev` in separate terminals.

## Live walkthrough

1. Register a student account and sign in.
2. Complete onboarding with a few realistic skill ratings and weekly hours.
3. Submit an idea with a clear goal and duration.
4. Show the pipeline page: feasibility runs first, scope follows it, then planning and risk run in parallel. Each row updates from queued to running and completed.
5. Open the report and discuss feasibility evidence, scope boundaries, recommended stack, milestones, and mitigations.
6. Open the mentor workspace, complete a weekly check-in, and ask a follow-up question about a reported blocker.
7. Change a milestone status in the blueprint. Show the planner-only adjustment run and the revised plan.
8. Generate and export a methodology or progress report.
9. If time permits, start another analysis and cancel it while a step is running; show the cancelled state.
10. Demonstrate record isolation by signing into a second account. The first account's projects should not appear.
11. Sign out. Register again, choose **Faculty**, type the faculty access code, choose your department (for example Computer Science and Engineering), pick your areas (for example Web / Full stack) and the most students you can mentor.
12. Show **Student projects**: **My students** lists only the projects assigned to you; **All projects** shows everyone with a Mentor column. Then show the counts, the filter chips, and the health badge for each project. Type a student name in the search box, then pick a course, then click **Clear filters**.
13. Open one project. Click **Generate** and explain the completed work, blockers and next steps. Show the health factors and the weekly check-ins.
14. Write a short note under **Feedback to student** and click **Send**. Sign in as that student and open the project: the note is at the top under **Feedback from your faculty**.
15. Sign in as a student and open `/faculty`. The app sends the student back to their own dashboard.

## Safe test flow

- Use fictional student/project data for the demo.
- Submit only one or two live projects; each initial analysis makes four OpenAI calls, mentor replies and plan adjustments make one each, and a request may retry once. Output is capped at 1,600 tokens per attempt.
- To demo failures without API calls, remove `LLM_API_KEY`, restart the backend, and show the clear configuration error. For network/API error paths, use the automated mocked tests rather than repeatedly submitting paid requests.
- Check provider usage after live testing. API billing is separate from ChatGPT billing.

## Workflow

```mermaid
flowchart TD
  A[Student submits idea] --> B[Authenticated API validates ownership]
  B --> C[SQLite stores queued run]
  C --> D[Feasibility agent]
  D -->|validated output| E[Scope and technology agent]
  E --> F[Planning agent]
  E --> G[Risk agent]
  F --> H[Validate and persist full report]
  G --> H
  H --> I[Project page polls run status]
  D -->|failure after retry| X[Mark failed and stop dependents]
  E -->|failure after retry| X
  F -->|failure after retry| X
  G -->|failure after retry| X
  J[Student cancels] --> K[Abort current request and mark remaining steps cancelled]
```

## Known limitations

- SQLite, in-memory login throttling, and the in-process run worker are for a single-machine classroom demo; restarts can interrupt active runs.
- Email password reset is available only when the authenticated backend has Resend configured; browser-only demo accounts cannot receive reset emails.
- The browser keeps a bearer session token in local storage. Use secure, httpOnly cookies, HTTPS, CSRF defenses, and a production identity/security review before public deployment.
- Every agent has one retry; repeated rate limits or invalid output still fail the run.
- OpenAI output is advisory. Students and faculty should review feasibility, technology choices, estimates, and risks.
- Mentor replies and planner adjustments require a configured backend LLM key in live mode; local demo mode uses deterministic project-aware guidance and progress updates.
- Faculty see every student and can only send feedback notes. There are no classes or groups yet, and students cannot reply to a note.
- Durable queues and deployment monitoring are not included.
