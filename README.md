# Tammha | تممـهـــــــا

Tammha is a web-based platform designed to help university students and academic supervisors manage graduation projects in a shared digital workspace. It connects project planning, teamwork, academic requirements, document review, meetings, notifications, and AI-assisted guidance in one place.

Live application: [tammha.site](https://tammha.site)

User guide: [Tammha User Guide](https://tammha.site/user-guide.html)

## Table of contents

- [Project overview](#project-overview)
- [Core features](#core-features)
- [User roles and workflow](#user-roles-and-workflow)
- [System architecture](#system-architecture)
- [Technology stack](#technology-stack)
- [Repository structure](#repository-structure)
- [Getting started](#getting-started)
- [Security and privacy](#security-and-privacy)
- [Testing and validation](#testing-and-validation)
- [Deployment](#deployment)
- [Limitations and future work](#limitations-and-future-work)
- [Academic context](#academic-context)

## Project overview

Graduation project teams often coordinate their work across multiple tools, including messaging applications, email, shared drives, and static university handbooks. This fragmentation makes it difficult to translate academic requirements into actionable tasks, track progress, and maintain consistent communication with supervisors.

Tammha addresses these challenges by providing a centralized environment for managing the project lifecycle. Its purpose is to support students and supervisors, not to replace academic judgment or existing university grading systems.

### Objectives

1. Provide a shared workspace for each project and its team.
2. Help students translate university handbook requirements into clear, trackable tasks.
3. Support project stages, task assignment, and progress monitoring.
4. Enable document submission, supervisor review, and feedback.
5. Give supervisors a clear view of the projects they supervise.

## Core features

| Area | Functionality |
| --- | --- |
| Account management | Academic email registration, email verification, authentication, profile management |
| Project management | Project information, stages, tasks, deadlines, owners, and progress tracking |
| Team collaboration | Team invitations, join codes, assignment, task comments, and attachments |
| Supervision | Supervision requests, project dashboards, task visibility, and feedback |
| Documents | File upload, version management, submission for review, approval, and change requests |
| Handbook assistance | University handbook selection or PDF upload, AI-generated summaries and suggested tasks |
| Supervisor assistant | Read-only AI assistance based on authorized project information |
| Meetings | Meeting scheduling, access-controlled online meeting rooms, and shared notes |
| Notifications | In-platform notifications and email notifications |
| Localization | Arabic and English interfaces with RTL and LTR layout support |

## User roles and workflow

### Students

Students create a project, invite their teammates, request academic supervision, define stages and tasks, upload documents for review, and participate in meetings. They can monitor task completion and overall project progress from the workspace.

### Academic supervisors

Supervisors accept or reject supervision requests, monitor their assigned teams, review submitted documents, request changes, leave feedback, participate in meetings, and use a read-only AI assistant.

### End-to-end project workflow

1. A user registers with an academic email address, verifies the account, and signs in.
2. A student creates a project and invites team members. Invited students join the project using the supported invitation process.
3. The team submits a supervision request. A supervisor accepts or rejects the request.
4. The team organizes stages and tasks, selects or uploads a handbook, and can request AI-assisted summaries or task suggestions.
5. Students review the suggestions and explicitly select which tasks to add to their project. Task owners update their assigned work.
6. The team submits documents for review. The supervisor approves them, requests changes, or provides feedback.
7. Team members and supervisors coordinate meetings, receive relevant notifications, and monitor progress.

### AI-assisted workflow

The AI service summarizes university graduation project handbooks and suggests tasks grounded in handbook requirements and page references. Students remain responsible for reviewing and approving those suggestions. The supervisor assistant provides read-only support; it does not change project data or assign grades.

The platform uses external Google Gemini models through an API. It does not train or claim ownership of those models.

## System architecture

Tammha uses a modular, client-server architecture with a separate static frontend, server-side REST API, relational database, managed file storage, and external service integrations.

```mermaid
flowchart LR
    U[Students and supervisors] --> F[Static web frontend]
    F <-->|HTTPS REST API| B[NestJS backend]
    B --> P[Prisma ORM]
    P --> D[(PostgreSQL)]
    B --> S[Supabase Storage]
    B --> A[Gemini integration]
    B --> E[Resend email integration]
    B --> L[LiveKit integration]
    F <-->|Meeting media| L
```

- The frontend handles the browser interface and sends requests to the backend.
- The backend validates inputs, authenticates users, enforces authorization, and processes application logic.
- Prisma provides structured access to PostgreSQL and manages database schema migrations.
- Supabase Storage stores project documents and related files.
- External services support AI guidance, online meetings, and transactional email. Credentials are stored server-side.

## Technology stack

| Layer | Technology |
| --- | --- |
| Frontend | HTML5, CSS3, Vanilla JavaScript |
| Backend runtime | Node.js |
| Backend language | TypeScript |
| Backend framework | NestJS |
| Database access | Prisma ORM |
| Database | PostgreSQL on Supabase |
| File storage | Supabase Storage |
| API | REST, JSON, HTTPS |
| API documentation | Swagger / OpenAPI |
| AI | Google Gemini API |
| Meetings | LiveKit |
| Transactional email | Resend |
| Hosting | Render |
| Version control | Git and GitHub |
| Backend testing | Jest |

## Repository structure

```text
Tammha/
├── README.md
├── tammha-backend/
│   ├── README.md
│   ├── prisma/
│   ├── src/
│   ├── scripts/
│   └── render.yaml
└── tammha-frontend/
    ├── README.md
    ├── pages/
    ├── assets/
    ├── api.js
    ├── session.js
    ├── config.js
    └── HTML, CSS and localization files
```

- [Backend documentation](tammha-backend/README.md): API architecture, local setup, configuration, testing, and deployment.
- [Frontend documentation](tammha-frontend/README.md): interface architecture, local preview, API communication, localization, and testing.

## Getting started

### Prerequisites

- Git
- Node.js 22 and npm
- PostgreSQL and a suitable Supabase project for local development
- A modern web browser
- Python 3 or another static HTTP server for the frontend

### Clone the repository

```bash
git clone https://github.com/NadaGhannam25/Tammha.git
cd Tammha
```

### Start the backend

Follow the [backend configuration instructions](tammha-backend/README.md) to provide local environment variables before starting the service.

```bash
cd tammha-backend
npm ci
npx prisma migrate deploy
npx prisma generate
npm run start:dev
```

Local API: `http://localhost:3000/api/v1`

Local health check: `http://localhost:3000/api/v1/health`

### Start the frontend

In a separate terminal, from the repository root:

```bash
cd tammha-frontend
python -m http.server 5173
```

Open `http://localhost:5173` in a browser. The frontend is designed to connect to the local API when served from localhost.

For full workflows involving email delivery, meetings, or AI, configure the relevant integrations on the backend. Never put their credentials in frontend files.

## Security and privacy

Security is enforced at the backend, not only through interface restrictions.

- JWT-based authentication and token validation.
- Role-based and project-level authorization.
- Server-side validation of incoming requests.
- Password hashing using bcrypt.
- Server-side handling of integration credentials and file access.
- Access checks for project documents, meetings, and AI-assisted operations.
- CORS configuration and request rate limiting.
- Environment-specific configuration through environment variables.

Use a separate development database and test accounts. Do not commit environment files, connection strings, API keys, tokens, real student records, private documents, or other sensitive information. Review logs and screenshots before sharing them.

## Testing and validation

The academic project validation reported the following results:

| Evaluation | Reported result |
| --- | --- |
| Automated backend tests | 1,055 tests passed across 66 test suites |
| Functional test cases | 16 cases passed |
| Live website acceptance testing | 59 rounds |
| System Usability Scale (SUS) | Average score of 79.5/100 with 10 participants |

The SUS score is above the commonly used reference average of 68. These figures describe the documented project evaluation, not a guarantee of the results of every future deployment or load scenario.

Run backend verification locally:

```bash
cd tammha-backend
npm run verify
```

## Deployment

The documented deployment uses Render for the static frontend and the Node.js backend service, with Supabase providing database and file storage services. GitHub is the source repository, and the frontend is available through the custom domain `tammha.site`.

Production configuration is managed outside source control. Database migrations are reviewed before they are applied. The backend health endpoint is used to check service availability.

Deployment instructions for each component are provided in the corresponding README.

## Limitations and future work

- AI features depend on an external model provider and its availability and usage limits.
- The initial platform includes prepared handbooks for four universities; further institutions and handbooks can be added.
- Automated frontend, performance/load, and accessibility testing remain areas for expansion.
- Formal evaluation of AI-generated guidance is planned.
- Integration with university systems and additional reminder workflows are potential improvements.

## Academic context

Tammha was developed as a graduation project in Information Systems at Al Maarefa University, College of Engineering and Computer Science.

Project team: Nada Almutairi and Rand Alhussaini.

The platform is intended to support academic collaboration and project organization. Official academic decisions, grades, and institutional requirements remain the responsibility of the relevant university and academic staff.
