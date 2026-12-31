# Tammha Frontend

The frontend of Tammha provides the bilingual browser-based interface for university students and academic supervisors. It presents the project workspace and communicates with the backend through a REST API.

The frontend is implemented using HTML5, CSS3, and Vanilla JavaScript. It does not require a frontend framework such as React or Angular.

Live application: [tammha.site](https://tammha.site) | [Main repository documentation](../README.md)

## Table of contents

- [Overview](#overview)
- [Technology stack](#technology-stack)
- [Directory structure](#directory-structure)
- [Local development](#local-development)
- [Application workflow](#application-workflow)
- [Localization and interface](#localization-and-interface)
- [Security considerations](#security-considerations)
- [Testing and validation](#testing-and-validation)
- [Deployment](#deployment)
- [Development guidelines](#development-guidelines)

## Overview

The application offers a shared environment for graduation project planning, collaboration, academic supervision, document review, and communication.

The frontend handles navigation, interface state, user input, and application presentation. Sensitive processing, database access, and authorization rules remain the responsibility of the backend.

### Student interface

- Registration, email verification, and login.
- Project creation and project workspace.
- Team invitations, join codes, and supervision requests.
- Stages, tasks, deadlines, assignments, comments, and progress.
- Uploading and submitting project documents.
- University handbook selection or PDF upload, AI summaries, and suggested task approval.
- Meeting scheduling and participation.
- Notifications, profile settings, and language selection.

### Supervisor interface

- Supervision requests and project overview.
- Progress tracking across supervised teams.
- Document review, approval, requests for changes, and feedback.
- Meeting participation and notifications.
- Read-only AI assistance based on authorized project information.

## Technology stack

| Technology | Purpose |
| --- | --- |
| HTML5 | Page structure, content, and forms |
| CSS3 | Layout, visual components, and RTL/LTR styling |
| Vanilla JavaScript | Page interactions, application state, and API communication |
| REST / JSON | Communication with the backend |
| LiveKit | Online meeting experience |
| Render Static Sites | Hosting and frontend delivery |

Vanilla JavaScript refers to standard browser JavaScript without a frontend framework. This approach keeps the interface lightweight and allows direct control over bilingual page layout and interactions.

## Directory structure

The main frontend files and directories documented in the project are:

```text
tammha-frontend/
├── README.md
├── *.html
├── pages/
├── assets/
├── api.js
├── session.js
├── config.js
├── i18n.js
├── i18n-en.js
├── app.css
├── style.css
├── style-ltr.css
├── supervisor.css
├── robots.txt
└── sitemap.xml
```

| File or directory | Purpose |
| --- | --- |
| HTML pages | Individual application screens and page structure |
| `pages/` | Page-specific JavaScript logic |
| `assets/` | Fonts, icons, images, and visual resources |
| `api.js` | Shared API communication |
| `session.js` | Client-side session handling |
| `config.js` | Public application configuration, including API location |
| `i18n.js`, `i18n-en.js` | Language resources and translation support |
| CSS files | Shared appearance, direction-specific layout, and supervisor styling |
| `robots.txt`, `sitemap.xml` | Public-site crawler and indexing configuration |

## Local development

### Prerequisites

- A modern web browser.
- Git to obtain the repository.
- Python 3 or another static HTTP server.
- The Tammha backend running with a compatible development database and appropriate integration configuration.

### Start the backend

Follow the [backend README](../tammha-backend/README.md). The documented default local API is:

```text
http://localhost:3000/api/v1
```

### Serve the frontend

From the repository root:

```bash
cd tammha-frontend
python -m http.server 5173
```

Open:

```text
http://localhost:5173
```

The frontend is designed to select the local API when opened through localhost. Review the public API configuration if a different development origin or port is used. Ensure it is allowed by the backend's CORS configuration.

Serve pages through HTTP rather than opening HTML files directly from the filesystem, so application requests and relative assets behave normally.

No frontend framework compilation is required for the documented static frontend workflow.

## Application workflow

A typical student journey is:

1. Create and verify an academic account.
2. Sign in and open the project workspace.
3. Create a project and enter project information.
4. Invite teammates and request academic supervision.
5. Create stages and tasks, assign owners, and set deadlines.
6. Select or upload the university handbook and request an AI summary or suggested tasks.
7. Review AI-generated suggestions and choose which tasks to add.
8. Track progress, upload documents, and submit files for supervisor review.
9. Coordinate meetings and review notifications.

A typical supervisor journey is:

1. Sign in and review supervision requests.
2. Accept or reject a request.
3. Open the dashboard to view assigned projects and pending reviews.
4. Review submitted documents and provide feedback.
5. Monitor progress, communicate with students, and use the authorized assistant.

---

### AI interaction

The interface lets users select a handbook or upload a PDF, request a summary, and review suggested tasks. It presents the results returned by the backend and provides the approval step before tasks are added to a project. It does not call Gemini with a private API key from the browser.

### Meetings

The meeting interface supports scheduling and joining authorized online meetings. The backend issues appropriate access tokens for eligible participants; LiveKit handles meeting media.

## Localization and interface

The platform supports Arabic and English. Arabic is displayed right-to-left (RTL), while English uses left-to-right (LTR) direction.

- Maintain shared translation resources rather than hardcoding duplicate interface labels.
- Apply language and direction-specific styling consistently.
- Preserve meaningful labels and text alignment across both languages.
- Keep responsive layouts, form validation, error messages, and navigation clear.
- Verify both language versions after interface changes.

## Security considerations

All frontend code and public configuration can be inspected by browser users. Therefore:

- Never place service API keys, database credentials, private tokens, or signing secrets in JavaScript, HTML, CSS, or static configuration.
- Use HTTPS for production communication.
- Treat UI role checks as presentation behavior, not security controls.
- Do not expose private files or records through public assets.
- Use the backend API for all protected operations.
- Redact access tokens, verification codes, personal data, and private content from screenshots and browser logs.

## Testing and validation

The academic evaluation included functional workflow testing and acceptance testing on the live website. The reported overall usability evaluation achieved a SUS average of 79.5/100 with 10 participants.

At the documented project stage, automated frontend and load testing had not yet been established. Frontend validation focuses on practical workflows and is an area for future automation.

Recommended manual checks before releasing interface changes:

| Area | Checks |
| --- | --- |
| Authentication | Registration, verification, incorrect and correct login, logout |
| Projects and teams | Project creation, joining with invitation codes, supervision requests |
| Tasks | Assignment, permitted status updates, progress changes |
| Documents | Upload, submission, review, approval, change requests |
| AI | Handbook selection, summary, suggestion review, approval, error handling |
| Meetings | Scheduling, participant access, pre-join and meeting room |
| Localization | Both Arabic and English directions and translated messages |
| Responsive layout | Desktop and mobile navigation, forms, tables, and dialogs |
| Access control | Protected operations are denied when the backend rejects them |
| Resilience | Unavailable services, failed requests, empty and loading states |

Use test accounts and synthetic project information. Do not include real student data in demonstration screenshots.

## Deployment

The frontend is deployed as a static site on Render from the frontend directory of the repository. The public application is served at [tammha.site](https://tammha.site).

Before deploying:

1. Verify the public API base URL for the target environment.
2. Confirm the backend permits the intended frontend origin.
3. Check HTML, CSS, JavaScript, and asset paths.
4. Manually verify the key student and supervisor flows.
5. Test Arabic and English layouts.
6. Ensure no confidential configuration or data is included in the static files.
7. Deploy the reviewed revision and confirm the live website can communicate with the API.

The static site contains only browser-facing files. The custom domain, DNS, TLS certificates, and deployment settings are managed through the relevant hosting and domain services.

## Development guidelines

- Keep page logic focused and reuse common API and session functionality.
- Follow the existing file naming, page structure, and CSS conventions.
- Maintain translation coverage for new interface content.
- Preserve the separation between UI logic and backend business rules.
- Handle loading, success, empty, and error states clearly.
- Test changes on different screen sizes and in both language directions.
- Do not introduce secrets or private user information into the repository.
