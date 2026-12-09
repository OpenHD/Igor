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

Never run the `dev` profile on real data: it recreates the database at every start.

The rate limits (10 logins per minute and address) rely on `X-Forwarded-For`: the ingress must overwrite
that header, not pass on what the client sent. If the ingress hides the real address, all users share one limit.

## Image storage (S3)

Any S3-compatible server. Without `S3_BUCKET` Igor works as before, but CI cannot publish.

| Variable | |
|---|---|
| `S3_BUCKET`, `S3_ACCESS_KEY`, `S3_SECRET_KEY` | bucket and login (secret) |
| `S3_ENDPOINT` | address used by the backend |
| `S3_UPLOAD_ENDPOINT` | address used by CI, if different |
| `S3_DOWNLOAD_URL` | public address of the bucket; objects must be readable without login |
| `S3_REGION` | default `us-east-1` |
| `S3_CREATE_BUCKET` | `true` creates the bucket (default `false`) |
| `NIGHTLY_KEEP_DAYS`, `NIGHTLY_KEEP_COUNT` | a nightly is deleted once it is older than 30 days and not among the newest 3 |

## Publishing from CI

Create a token in Igor under “Releases” and store it as a secret of the pipeline. Then, in GitHub Actions:

    - uses: OpenHD/Igor/ci@main
      with:
        url: https://igor.example.org
        token: ${{ secrets.IGOR_TOKEN }}
        channel: nightly            # or testing, release
        version: 2.7.0-nightly.${{ github.run_number }}
        category: Raspberry Pi
        files: deploy/openhd-pi-${{ github.run_number }}.img.xz

Elsewhere use `ci/igor-publish.sh`. File names must be unique, so put the version into them.
Files go straight to S3 (at most 5 GiB each); Igor checks size and checksum before publishing.
Several jobs can fill one version with `draft: true`; a last step without files publishes it.

The ImageWriter lists are `/image_lists/nightly`, `/image_lists/testing` and `/image_lists/release`.
Admins can move a version to another channel (“Releases”) without building it again.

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

## Testers

The pages under `/test` are connected to Igor in a production build; a development server shows a demo with example
data (`?live` or `?demo` switches for the browser tab).

1. As an admin, open `/test/team/testers` and create an invitation link (valid for 60 days).
2. Whoever opens it chooses a name and joins, without password or email. The access lives in that browser only.
3. Testers see each other's names, setups and reports. Only admins act for the team. "Start over" deletes a tester with
   all contributions.

Versions to choose from are the published releases of the channels TESTING and RELEASE. Files cannot be attached yet.
