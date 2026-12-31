# Tammha Backend

The backend of Tammha provides the REST API, business logic, data access, authentication, authorization, and integrations used by the graduation project management platform.

This service is implemented in TypeScript using NestJS and runs on Node.js. It serves the frontend through a versioned REST API and coordinates all sensitive operations on the server.

Project: [Tammha](https://tammha.site) | [Main repository documentation](../README.md)

## Table of contents

- [Responsibilities](#responsibilities)
- [Technology stack](#technology-stack)
- [Directory structure](#directory-structure)
- [Local development](#local-development)
- [Environment configuration](#environment-configuration)
- [API documentation](#api-documentation)
- [External integrations](#external-integrations)
- [Security and access control](#security-and-access-control)
- [Testing](#testing)
- [Deployment](#deployment)
- [Development guidelines](#development-guidelines)

## Responsibilities

- Account registration, authentication, email verification, and account settings.
- University and academic reference information.
- Project creation, team management, invitations, and supervision requests.
- Project stages, task assignment, completion tracking, and collaboration.
- Document storage, versioning, submission, supervisor reviews, and feedback.
- Meeting scheduling and authorization of meeting participants.
- Notifications and background email delivery.
- AI-assisted handbook summaries, task suggestions, and read-only supervisor assistance.
- Server-side validation, error reporting, and secure data access.

## Technology stack

| Technology | Purpose |
| --- | --- |
| Node.js 22 | JavaScript runtime |
| TypeScript | Typed backend implementation |
| NestJS | Modular application framework |
| Prisma ORM | Database schema, migrations, and queries |
| PostgreSQL / Supabase | Persistent relational data |
| Supabase Storage | Project file storage |
| JWT and bcrypt | Authentication and password hashing |
| Swagger / OpenAPI | Interactive API documentation |
| Google Gemini | AI-assisted academic guidance |
| LiveKit | Online meeting access and media integration |
| Resend | Transactional email delivery |
| Jest | Automated backend tests |
| Render | Web service deployment |

--

## Directory structure

The principal directories documented in the project are:

```text
tammha-backend/
├── README.md
├── prisma/
│   ├── schema.prisma
│   └── migrations/
├── src/
│   ├── main.ts
│   ├── app.module.ts
│   ├── app.setup.ts
│   ├── common/
│   ├── integrations/
│   ├── modules/
│   └── testing/
├── scripts/
├── package.json
└── render.yaml
```

### Application modules

| Module area | Responsibility |
| --- | --- |
| auth, users | Account lifecycle, authentication, and user information |
| universities, reference | University and academic reference data |
| projects, teams | Project records, teams, and participation |
| milestones, tasks | Stages, task assignment, and progress tracking |
| documents, storage | Document management and file storage |
| feedback, dashboard | Academic feedback and project overview |
| meetings | Meeting scheduling and authorized participation |
| notifications | In-platform alerts and email delivery |
| ai-support | Handbook processing, task suggestions, and AI assistance |

The `common/` directory contains shared guards, decorators, security components, and error handling. The `integrations/` directory contains external service adapters.

## Local development

### Prerequisites

- Node.js 22 and npm
- Git
- A development PostgreSQL database
- A Supabase project with appropriate development storage configuration
- Optional integration accounts for Gemini, LiveKit, and Resend

### Installation

From the repository root:

```bash
cd tammha-backend
npm ci
```

Create a local `.env` file using the configuration described below. Use development credentials, not production credentials.

Apply migrations and generate the Prisma client against the intended development database:

```bash
npx prisma migrate deploy
npx prisma generate
```

Ensure the required university/reference data and storage buckets are prepared for feature workflows. Do not use production student records as development fixtures.

Start the development server:

```bash
npm run start:dev
```

Check the API:

```bash
curl http://localhost:3000/api/v1/health
```

The documented default local server port is 3000. A successful health response confirms that the service is available; it does not establish that all external integrations are configured.

## Environment configuration

Create the local file `tammha-backend/.env`. The following names identify configuration settings only. Actual values are intentionally omitted.

### Core configuration

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | Application database connection |
| `DIRECT_URL` | Direct database connection used for migrations |
| `JWT_SECRET` | Server-side signing secret |
| `SUPABASE_URL` | Supabase project URL |
| `SUPABASE_SECRET_KEY` | Server-only storage access credential |

### Optional and integration configuration

| Group | Variable names | Purpose |
| --- | --- | --- |
| Authentication | `JWT_EXPIRATION`, `BCRYPT_ROUNDS` | Token lifetime and password hashing settings |
| Storage | `STUDENT_STORAGE_QUOTA_GB` | Per-student storage quota |
| AI | `AI_ENABLED`, `GEMINI_API_KEY`, `GEMINI_MODEL`, `GEMINI_FALLBACK_MODEL` | AI service, model selection, and fallback |
| AI usage controls | `AI_USER_DAILY_LIMIT`, `AI_PROJECT_DAILY_LIMIT` | Application-level quotas |
| AI relay | `GEMINI_RELAY_URL`, `GEMINI_RELAY_SECRET` | Optional server-to-server AI relay configuration |
| Meetings | `LIVEKIT_ENABLED`, `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` | Meeting integration and access-token generation |
| Email | `EMAIL_ENABLED`, `EMAIL_PROVIDER`, `RESEND_API_KEY`, `EMAIL_FROM` | Transactional email delivery |
| Security and API docs | `CORS_ORIGINS`, `RATE_LIMIT_PER_MINUTE`, `SWAGGER_ENABLED` | Allowed browser origins, request limits, and development API documentation |

Use the configuration validation and settings in the current backend checkout as the source of truth for supported options and defaults. Enable integrations only when their configuration is complete. Email verification workflows require a configured email provider.

Do not commit `.env`, actual database URLs, keys, service secrets, tokens, or production configuration. Store production values in the hosting provider's protected environment settings.

## API documentation

The REST API uses the versioned prefix `/api/v1`. Interactive Swagger documentation is available at `/api/v1/docs` when `SWAGGER_ENABLED` is enabled.

Selected operations:

| Method | Endpoint | Purpose |
| --- | --- | --- |
| GET | `/api/v1/health` | Service health check |
| POST | `/api/v1/auth/register` | Register an account |
| POST | `/api/v1/auth/verify-email/code` | Verify an email using a code |
| POST | `/api/v1/auth/login` | Authenticate a user |
| POST | `/api/v1/auth/refresh` | Refresh an access token |
| GET | `/api/v1/auth/me` | Retrieve the current authenticated user |
| POST | `/api/v1/auth/logout` | End an authenticated session |

Protected requests require authenticated access. The application applies role, project membership, and operation-specific checks before returning or changing protected records.

The API uses JSON for standard structured exchanges, including consistent error codes that the frontend can translate into Arabic or English messages. Use the Swagger specification for full request schemas, response types, and authorized operations.

## External integrations

### Database and file storage

Prisma manages access to PostgreSQL. Its schema and migration history define persistent application data. Supabase Storage is used for files associated with the platform, with access controlled by the backend.

### Google Gemini

The AI integration processes selected handbook content, generates structured summaries, and proposes tasks with references to handbook requirements. It supports model configuration, response validation, retries/fallbacks, and application-level usage limits.

AI output is advisory. Students review and select tasks before they are added. The supervisor assistant is read-only. A relay service is available for the documented hosting-region constraint. Provider keys and relay secrets remain on the server.

### LiveKit

The backend authorizes meeting participants and issues meeting access tokens only after checking project and participant permissions and meeting availability. LiveKit provides the online meeting infrastructure. Long-lived service credentials never belong in the browser.

### Resend

The email integration supports verification codes, account-related messages, and notifications. A background email outbox helps separate email delivery from the primary application request and supports retry handling. Sender-domain verification and the provider API key are managed outside the repository.

## Security and access control

The backend is responsible for all authorization decisions.

1. The authentication guard validates the JWT and identifies the authenticated user.
2. Role checks determine whether the operation is permitted for the user's role.
3. Services check the user's relationship to the requested project or resource.
4. Operation-specific authorization rules verify that the user may perform the requested action.

For example, an authenticated student must not access another team's private project solely by changing an identifier in a request. A supervisor's access is limited by the applicable supervision relationship.

Additional controls include password hashing, DTO validation, CORS configuration, rate limiting, protected file access, and controlled token issuance for integrations.

When reporting defects, use synthetic data and redact request headers, connection details, token values, verification codes, and personal information.

## Testing

The project uses Jest for automated backend tests. Test doubles and an in-memory database support test execution without connecting to production systems.

Run the automated test suite:

```bash
npx jest --runInBand
```

Run the complete verification workflow, including automated tests, type checking, and the build:

```bash
npm run verify
```

The documented academic evaluation recorded 1,055 passing automated backend tests across 66 suites. The count describes the evaluated project version and may change as additional tests are added.

Feature verification should cover valid and invalid authentication, role permissions, cross-project access restrictions, task updates, document reviews, meeting access, and integration failure behavior.

## Deployment

The backend is deployed as a native Node.js web service on Render. The documented deployment connects to the GitHub repository and uses the backend directory as the service source.

The deployment process installs dependencies, checks dependency versions, generates the Prisma client, compiles TypeScript, and starts the compiled backend service. Refer to the repository deployment configuration for the current commands.

Before releasing a new version:

1. Run the verification workflow.
2. Confirm protected environment settings and the permitted frontend origin.
3. Review database migration SQL and confirm the intended target database.
4. Apply approved migrations explicitly rather than automatically on every server startup.
5. Deploy the reviewed revision.
6. Check `/api/v1/health` and perform a controlled end-to-end smoke test.

External provider status and application health are separate considerations. Do not expose production Swagger documentation or detailed operational logs unnecessarily.

## Development guidelines

- Keep feature-specific logic in its module.
- Keep controllers focused on HTTP input and output.
- Apply input validation and authorization consistently.
- Use services for business rules and Prisma queries.
- Preserve database migration history.
- Add or update tests for changed behaviors and security boundaries.
- Use clear TypeScript names, consistent formatting, and descriptive commit messages.
- Do not publish credentials, private records, or confidential deployment configuration.
