# Running Igor in containers / Kubernetes

Both images run as user 1000 with a read-only file system (the backend needs a writable `/tmp`).

| | Backend | Frontend |
|---|---|---|
| Port | 8080 | 4000 |
| Liveness | `/actuator/health/liveness` | `/healthz` |
| Readiness | `/actuator/health/readiness` | `/healthz` |

`/actuator/prometheus` needs no login: do not publish `/actuator` through the ingress.

Run **one** backend replica: schema updates, scheduled jobs and the rate limit are not made for several.
The backend started in about 20 s and used about 470 MiB in a 1 GiB container.

## Backend settings

| Variable | |
|---|---|
| `SPRING_DATASOURCE_URL` | required, e.g. `jdbc:postgresql://db:5432/igor` |
| `SPRING_DATASOURCE_USERNAME`, `SPRING_DATASOURCE_PASSWORD` | database login (secret) |
| `JWT_SECRET` | required, at least 32 bytes (secret); changing it logs everyone out |
| `CORS_ALLOWED_ORIGINS` | required, address of the frontend |
| `IGOR_ADMIN_USERNAME`, `IGOR_ADMIN_PASSWORD` | first account, created only if it does not exist |
| `APP_GEOIP_ENABLED` | `true` looks up the country of downloads at ip-api.com (default `false`; sends shortened IP addresses there, unencrypted) |

Never run the `dev` profile on real data: it recreates the database at every start.

The rate limits (10 logins per minute and address) rely on `X-Forwarded-For`: the ingress must overwrite
that header, not pass on what the client sent. If the ingress hides the real address, all users share one limit.

## Frontend settings

| Variable | |
|---|---|
| `NG_ALLOWED_HOSTS` | required, host name(s) of the frontend; others get "400 Bad Request" |
| `BACKEND_URL` | public address of the backend, default `https://download.openhdfpv.org` |

## Kubernetes files

`k8s/base` is shared by all installations (frontend, backend, PostgreSQL with its own volume, ingress).
`k8s/test` adapts it to the local test cluster; a production overlay does not exist yet.

### Local test cluster

Needs docker, [k3d](https://k3d.io) and kubectl. Reachable from this computer only.

    k8s/test-cluster.sh up         # create or start, then open http://igor.localhost:8088
    k8s/test-cluster.sh password   # password of the user "admin"
    k8s/test-cluster.sh deploy     # after changing the code
    k8s/test-cluster.sh stop       # keeps the data; "delete" removes everything

### Still missing for production

Database backups, HTTPS (ingress/cert-manager), image names and registry, host name,
managed secrets, and a restore/upgrade plan for PostgreSQL.
