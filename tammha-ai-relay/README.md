# Tammha AI Relay

A lightweight server-side relay that connects the Tammha backend to the Google Gemini API from a supported hosting region.

This service is part of the Tammha graduation project management platform. It addresses a deployment constraint encountered when AI requests from the backend's hosting region were rejected by the provider. It is separate from the frontend and the main application backend.

Project: [Tammha](https://tammha.site) | [Main repository documentation](../README.md)

## Table of contents

- [Purpose](#purpose)
- [Technology stack](#technology-stack)
- [Directory structure](#directory-structure)
- [Local development](#local-development)
- [Configuration](#configuration)
- [API behavior](#api-behavior)
- [Security and privacy](#security-and-privacy)
- [Testing](#testing)
- [Deployment](#deployment)
- [Limitations](#limitations)

## Purpose

Tammha uses Gemini for university handbook summaries, suggested tasks, and read-only supervisor assistance. The main backend remains responsible for all application logic, user authorization, AI prompt construction, response validation, model selection, and usage limits.

The AI Relay has a deliberately narrow purpose:

- Receive authorized Gemini generation requests from the backend.
- Forward only supported generation requests to Google's Gemini API.
- Return the upstream response without modifying its content.
- Handle transport timeouts and connection failures consistently.
- Avoid logging request contents, response contents, or credentials.

The relay does not train an AI model, generate its own prompts, manage users, access Tammha's database, or act as a general-purpose proxy.

---

### Request lifecycle

1. The user invokes an AI feature through the Tammha interface.
2. The backend authenticates the user, validates the operation, applies authorization and usage controls, and prepares a Gemini request.
3. The backend sends the request to the configured relay with server-side credentials.
4. The relay validates its shared secret, checks the requested route and request size, and forwards the request to the designated Gemini endpoint.
5. The relay returns the upstream status and response body to the backend.
6. The backend validates the returned AI content and handles the application workflow.

The relay does not communicate directly with the browser. Students review and approve AI-suggested tasks in Tammha before adding them to a project.

## Technology stack

| Technology | Purpose |
| --- | --- |
| Node.js 20 or later | Runtime environment |
| JavaScript (CommonJS) | Service implementation |
| Node.js HTTP | Lightweight HTTP server |
| Node.js Crypto | Timing-safe shared-secret comparison |
| Built-in Fetch API | HTTPS requests to Gemini |
| AbortController | Upstream timeout handling |
| Node.js Assert | Automated relay tests |
| Render | Hosted relay service |
| Google Gemini API | External AI provider |

The relay has no third-party npm dependencies.

## Directory structure

```text
tammha-ai-relay/
├── README.md
├── package.json
├── server.js
└── test.js
```

- `server.js` implements the HTTP server, request validation, forwarding, and failure handling.
- `test.js` tests the relay with a mocked upstream response.
- `package.json` defines its Node.js requirement and start/test scripts.

## Local development

### Prerequisites

- Git.
- Node.js 20 or later and npm.
- A separate, randomly generated development relay secret.

From the repository root:

```bash
cd tammha-ai-relay
```

No dependency installation is required for the current implementation.

### Start the relay

Set `RELAY_SECRET` in the process environment using a strong random value of at least 24 characters. Do not commit the value or write it in the README.

On macOS or Linux:

```bash
export RELAY_SECRET="$(node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('hex'))")"
npm start
```

On Windows PowerShell:

```powershell
$env:RELAY_SECRET = node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('hex'))"
npm start
```

The development server listens on port 10000 unless a different port is configured.

Verify local availability:

```bash
curl http://localhost:10000/health
```

Expected response:

```json
{"ok":true}
```

A healthy response confirms that the relay is running. It does not prove that an external Gemini request will succeed.

## Configuration

### Relay environment variables

| Variable | Purpose |
| --- | --- |
| `RELAY_SECRET` | Required shared secret used to authorize backend requests |
| `PORT` | Listening port, provided by the hosting environment or set locally |

### Backend configuration

The main Tammha backend uses the following integration settings:

| Variable | Purpose |
| --- | --- |
| `GEMINI_RELAY_URL` | Address of the configured relay service |
| `GEMINI_RELAY_SECRET` | Shared secret matching the relay configuration |
| `GEMINI_API_KEY` | Gemini credential managed by the main backend |

The Gemini key is supplied by the backend for each authorized request; the relay does not require a separately stored Gemini key. The shared secret is used to protect the relay and is not forwarded to Google.

All actual configuration values are intentionally omitted. Use protected environment settings for deployment and separate credentials for development and production.

## API behavior

| Method | Route | Purpose |
| --- | --- | --- |
| GET | `/` | Basic availability response |
| GET | `/health` | Health check |
| POST | `/v1beta/models/<model>:generateContent` | Authorized Gemini generation request |

Only the supported generation route is forwarded. All other methods and paths are rejected.

### Response handling

| Status | Meaning |
| --- | --- |
| 200 | Health check succeeded or the upstream call returned success |
| 400 | Required provider credential is missing or the request could not be read |
| 401 | Relay authentication failed |
| 404 | Unsupported route or method |
| 413 | Request exceeds the configured body-size limit |
| 502 | Upstream connection failed |
| 504 | Upstream request timed out |

Valid upstream status codes and response contents are returned to the backend. The backend is responsible for interpreting provider errors, applying fallback model logic, and validating AI-generated content.

## Security and privacy

- The service permits only its designated generation endpoint and does not accept arbitrary upstream destinations.
- It validates a backend-provided shared secret using a timing-safe comparison.
- It enforces a request-body size limit and an upstream timeout.
- The relay's shared secret is not sent to Google.
- The relay logs upstream status and elapsed time or transport failure information, rather than prompts, response bodies, or credentials.
- Provider keys, shared secrets, and configuration values must never be placed in frontend files, Git history, issue reports, or screenshots.
- Use HTTPS for server-to-server communication in production.
- Keep application authorization, quotas, and data minimization in the main backend.

The relay's server-to-server authentication does not replace Tammha's user-level access controls.

## Testing

Run tests from the relay directory:

```bash
npm test
```

The test script uses a fake upstream fetch, so it does not contact Gemini, consume API quota, or require real provider credentials.

The current tests cover:

- Service health.
- Rejection of missing or incorrect relay credentials.
- Rejection of unsupported paths.
- Rejection of requests without the required provider credential.
- Successful forwarding and upstream response preservation.
- Verification that the relay's shared secret is not passed to the provider.

A successful run reports:

```text
relay tests passed
```

These tests verify relay behavior in a controlled environment. Perform any real provider smoke test separately, using authorized development credentials and non-sensitive test data.

## Deployment

The service is designed to be deployed independently as a Node.js web service on Render in a region supported by the external provider.

Recommended release process:

1. Use the `tammha-ai-relay` directory as the service root.
2. Configure a supported Node.js runtime (20 or later).
3. Configure `RELAY_SECRET` using the hosting provider's protected environment settings.
4. Use `npm start` as the documented start command.
5. Use `/health` as the health-check path.
6. Configure the backend's relay endpoint and matching shared secret securely.
7. Run the local tests and verify a controlled end-to-end request from the backend.

Review the provider's current availability and terms before deploying. Production hostnames, account details, secret values, and operational credentials are intentionally not included in this documentation.

## Limitations

The relay depends on network connectivity, the hosting service, and Gemini availability. It does not guarantee an AI response, eliminate provider quotas, or evaluate the accuracy of generated content. Recovery behavior, model fallback, usage tracking, and human approval remain responsibilities of the main backend and application.
