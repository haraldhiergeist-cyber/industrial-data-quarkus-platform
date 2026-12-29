# PLC Industrial UI — Quarkus Platform

Angular 21 frontend for the Industrial Data Platform. The UI displays PLC readings and historical measurements and provides a browser-based editor for Kubernetes `PLCConnection` resources.

This Angular application is part of the [industrial-data-quarkus-platform](https://github.com/haraldhiergeist-cyber/industrial-data-quarkus-platform) monorepo. The PLC Connection Manager and Go collector are separate services; the UI does not communicate directly with PLCs or Kubernetes.

## Features

- **Dashboard:** Current PLC measurements from the Quarkus Query Service, including live updates via JSON WebSocket.
- **Measurement history:** Historical measurements and charts.
- **PLC connections:** Public, read-only overview of configured `PLCConnection` resources, including desired activation state and tag counts.
- **Guided Siemens S7 editor:** Structured host, controller, rack/slot, and PLC4X parameter inputs instead of directly editing a connection URI.
- **Tag management:** Compact, searchable tag list with its own scroll area and a separate editing dialog. S7 memory area, DB number, offsets, and PLC type are selected or entered individually; the PLC4X address and Java type are generated automatically.
- **Localization:** German and English, switchable at runtime with translation files in `src/assets/i18n/`.
- **Keycloak integration:** Public browsing and role-based access to configuration changes.

### Protocol support in the UI

The guided connection and tag editors currently support **Siemens S7**. The protocol selector also displays `modbus-tcp`, `eip`, and `logix`, but these options are not yet enabled for creating new connections. Existing configurations with unsupported formats are not silently rewritten. Support in a backend driver does not automatically imply support in the guided UI.

The connection editor is an input aid, **not an authoritative PLC4X validator**. Server-side validation remains the responsibility of the backend; do not rely on browser validation to secure a REST API.

## Architecture and access control

```text
Angular UI
    |-- REST: plc-query-service             (measurements and history)
    |-- WebSocket: plc-query-service        (live readings)
    `-- REST: plc-connection-manager        (PLCConnection resources)
                      |
                      `-- Kubernetes API -> PLCConnection CRs
                                                |
                                                `-- Operator -> Go collector
```

The `/connections` page and the Connection Manager's GET endpoints are publicly readable. Creating, updating, enabling/disabling, or deleting a connection requires an authenticated user with the **Keycloak realm role `plc-connections-write`**. Angular sends the user's access token with modifying requests; the Quarkus Connection Manager must independently enforce authorization. No client secret or long-lived privileged token belongs in frontend code.

Other application pages can have different login requirements; for example, the measurement-history route uses an authentication guard.

## Local development

Requirements: a compatible Node.js installation, npm, and access to the configured backend and Keycloak endpoints. From the monorepo root:

```powershell
cd plc-industrial-ui
npm ci
npm start
```

Open [http://localhost:4200](http://localhost:4200) or [http://localhost:4200/connections](http://localhost:4200/connections).

The development configuration lives in `src/environments/environment.ts`. **In the current repository it points to the lab-hosted Quarkus services**, not to local ports:

- `connectionManagerBasePath`: Connection Manager REST API
- `apiBasePath`: Query Service REST API and related data access
- `keycloak`: Keycloak server, realm `industrial`, and public client `plc-industrial-ui`

Set these values to endpoints reachable from your development machine, or use appropriate local backend instances. Browser-to-backend requests across origins must be allowed by the corresponding backend CORS configuration. The browser also needs to trust the servers' TLS certificates.

For local Keycloak login and silent SSO, configure the `plc-industrial-ui` client in the `industrial` realm with the following **development** entries (retain the deployed UI's entries as well):

| Keycloak client setting | Local development entry |
| --- | --- |
| Valid redirect URIs | `http://localhost:4200/*` |
| Valid post logout redirect URIs | `http://localhost:4200/*` |
| Web origins | `http://localhost:4200` |

If the page stays blank during startup, inspect the browser Network and Console tabs, including Keycloak authorization requests. A rejected redirect URI can cause an HTTP 400 response during `check-sso`.

## Build and tests

Run from `plc-industrial-ui/`:

```powershell
npm ci
npm run build
npx ng test --watch=false
```

The current test setup uses **Karma/Jasmine** and launches Chrome for browser-based unit tests. The production Angular build writes the browser bundle to `dist/plc-industrial-ui/browser/`.

The root GitLab CI pipeline builds the UI, packages its static files into an Nginx image using `Dockerfile.ci`, publishes the image to Harbor, and updates the GitOps image reference for deployment. `Dockerfile` is available for a standalone multi-stage image build.

## OpenAPI client generation

The generated Query Service API client is stored under `src/app/api/`. With the Quarkus Query Service available at `http://localhost:8080`, run on Windows/PowerShell:

```powershell
npm run generate-api
```

The script fetches `http://localhost:8080/v3/api-docs?format=json` and **replaces** the generated API directory. It does not generate the Connection Manager client; that integration currently uses `connection-api.service.ts`.

## Localization and browser caching

Translations are maintained in `src/assets/i18n/de.json` and `en.json` using the existing `TranslationService`. New UI strings should be added to both files rather than hardcoded in templates.

If translation keys appear literally after a deployment, check whether the browser or reverse proxy is still serving an old JSON translation file. Reloading with the browser cache disabled can help distinguish stale assets from missing translation keys.

## Security and operational notes

- The UI displays a desired PLC connection state; `active` does **not** prove the PLC is reachable.
- New connections should remain inactive until their endpoint and tags have been reviewed.
- Never commit credentials, API tokens, private keys, or sensitive PLC configuration.
- Backend permissions and validation must be enforced independently of UI controls. The guided S7 editor does not replace server-side checks.
