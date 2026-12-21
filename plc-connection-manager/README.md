# plc-connection-manager

Separately deployable Quarkus REST service in the existing Quarkus Maven reactor.
Admin-only CRUD for namespaced `PLCConnection` instances in `industrial-quarkus`.

- `GET /api/connections` – list
- `GET /api/connections/{name}` – inspect
- `POST /api/connections` – create
- `PUT /api/connections/{name}` – update spec (requires resourceVersion)
- `PATCH /api/connections/{name}/active` – enable/disable (requires resourceVersion)
- `DELETE /api/connections/{name}` – delete

The `active` attribute is the **desired state**, not live SPS connectivity.
The Go collector's `/status` is not yet surfaced by this API. This service does not write
`PLCConnection/status`, ConfigMaps, or Deployments; those remain the Operator's responsibility.

Security: Bearer tokens from Keycloak realm `industrial`, `admin` realm role required.
The Kubernetes ServiceAccount has only namespace-scoped PLCConnection privileges.
The CRD must support `spec.active` before using the active switch.
No cluster configuration is changed by committing this module.

Local build (requires Maven/Java 21):
```bash
./mvnw -pl plc-connection-manager -am test
./mvnw -pl plc-connection-manager -am package -DskipTests
```

Deployment: see `api/plc-connection-manager` in the infra repository and
the `manager-*` jobs in the GitLab pipeline. Do not merge the infra overlay with
the placeholder image tag until a real Harbor image has been published.
