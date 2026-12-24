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

## Sign in with GitHub

Members of a GitHub organisation can sign in with their GitHub account. Off while `GITHUB_CLIENT_ID` is empty.

1. In the organisation: Settings → Developer settings → OAuth Apps → New OAuth App
   (owned by the organisation, so its third-party access restrictions do not block it).
   Homepage: `https://<igor address>`, callback URL: `https://<igor address>/api/auth/github/callback`.
   Turn on "Expire user access tokens": Igor stores the tokens encrypted and renews them itself.
2. As OWNER, enter client ID, secret, organisation and admin team on the admin page "GitHub sign-in"
   (`/test/admin/github`). The variables below are only start values, used until the page was saved once.

| Variable | |
|---|---|
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | of the OAuth App (secret) |
| `GITHUB_ORG` | organisation whose members may sign in, default `OpenHD` |
| `GITHUB_ADMIN_TEAM` | slug of the team whose members become ADMIN; all other members are USER. Empty: nobody becomes ADMIN through GitHub |
| `GITHUB_REDIRECT_URI` | only if the callback address cannot be derived from the request |

The roles of these accounts are set from GitHub at every sign-in and, if switched on, every hour with the stored
tokens (`igor.github.recheck-cron`, default minute 17); OWNER is only given in Igor and stays. Someone who has left
the organisation, or whose access was revoked, drops to USER at the next check and cannot sign in any more.
A local account with the same name is never taken over: the GitHub account is then called `<login>@github`.
Igor asks for the `read:org` scope only, to see memberships.

## Image storage (S3)

Any S3-compatible server. The `S3_*` variables only fill in the first storage when Igor starts with none;
after that, storage is managed in Igor under Admin → Storage: one primary storage (uploads go there), any number of
mirrors (Igor copies every file there) and read-only sources (old buckets to take files over from).
Their secret keys are stored encrypted in the database. Without any storage CI cannot publish.

| Variable | |
|---|---|
| `S3_BUCKET`, `S3_ACCESS_KEY`, `S3_SECRET_KEY` | bucket and login (secret) |
| `S3_ENDPOINT` | address used by the backend |
| `S3_UPLOAD_ENDPOINT` | address used by CI, if different |
| `S3_DOWNLOAD_URL` | public address of the bucket; objects must be readable without login |
| `S3_REGION` | default `us-east-1` |
| `S3_CREATE_BUCKET` | `true` creates the bucket (default `false`) |
| `S3_FILES_BUCKET` | second bucket for photos, videos and logs of testers; must **not** be public. Without it nothing can be attached |
| `TESTER_MAX_FILE_MB` | largest attached file, default 100; the ingress must allow it too |
| `STORAGE_SECRET_KEY` | key for the stored S3 secrets (secret); default: derived from `JWT_SECRET`. If it changes, the keys have to be entered again |
| `NIGHTLY_KEEP_DAYS`, `NIGHTLY_KEEP_COUNT` | first retention rule for nightlies (30 days, newest 3); afterwards edit the rules under Admin → Retention |
| `CATALOG_TRASH_DAYS` | days a deleted file stays in the trash before it is removed from all storage, default 14 |

## Publishing from CI

Create a token in Igor under “Releases” and store it as a secret of the pipeline. Then, in GitHub Actions:

    - uses: OpenHD/Igor/ci@main
      with:
        url: https://igor.example.org
        token: ${{ secrets.IGOR_TOKEN }}
        channel: nightly            # or testing, release
        version: 2.7.0-nightly.${{ github.run_number }}
        device: raspberry-pi-5     # see /api/devices
        files: deploy/openhd-pi-${{ github.run_number }}.img.xz

Elsewhere use `ci/igor-publish.sh`; `--device` may be repeated between files, e.g.
`--device x20 x20.img.xz --device raspberry-pi-5 pi5.img.xz`, and `--kind update` marks update packages.
File names must be unique, so put the version into them.
Files go straight to S3 (at most 5 GiB each); Igor checks size and checksum before publishing.
Several jobs can fill one version with `draft: true`; a last step without files publishes it.

### Betas, release candidates and final versions started from Igor

Such a version is held back while its build is under way, whatever its jobs publish:

- **Beta, release candidate:** goes to testers by itself (checked every minute, `igor.stages.poll-ms`) once GitHub says the run
  succeeded and there is a file for every device the version before had. Otherwise someone lets it out on the page of the
  release and gives a reason, or withdraws it.
- **Final version:** always waits for a person on the page of the release. Only then is it offered to everyone.

It takes files only from the run Igor started. A CI token with the channel “testing” is enough, also for the final version:
it can fill the one Igor asked for, but neither release it nor change it afterwards. The token needs no channel “release”.

Igor passes the workflow the inputs it declares, among them `version`, `channel`, `commit` (what to check out),
`components` (exact packages of the run the version comes from) and `igor_request`.

The ImageWriter reads `/api/imagewriter/catalog`: released versions for everyone, testing and nightly builds only with the
header `X-Igor-Tester` (the token a tester gets from an invitation). Older ImageWriters keep reading
`/image_lists/nightly`, `/image_lists/testing` and `/image_lists/release`, which Igor keeps up to date.
Images can also be uploaded in Igor (Admin → Catalog, in parts of 16 MiB, so a proxy limit like Cloudflare's 100 MB does not matter).
Admins can move a version to another channel (“Releases”) without building it again.

## Frontend settings

| Variable | |
|---|---|
| `NG_ALLOWED_HOSTS` | required, host name(s) of the frontend; others get "400 Bad Request" |
| `BACKEND_URL` | public address of the backend, default `https://download.openhdfpv.org` |

## Kubernetes files

`k8s/base` is shared by all installations (frontend, backend, PostgreSQL with its own volume, ingress).
`k8s/test` adapts it to the local test cluster, `k8s/production` to real operation.

### Local test cluster

Needs docker, [k3d](https://k3d.io) and kubectl. Reachable from this computer only.

    k8s/test-cluster.sh up         # create or start, then open http://igor.localhost:8088
    k8s/test-cluster.sh password   # password of the user "admin"
    k8s/test-cluster.sh deploy     # after changing the code
    k8s/test-cluster.sh stop       # keeps the data; "delete" removes everything

### Production

Not used on a real cluster yet. Needs a cluster with an ingress controller and [cert-manager](https://cert-manager.io)
(HTTPS), an S3 server, and a DNS name that points to the ingress.

1. Create the buckets. `igor-images` is readable by everyone, `igor-files` and `igor-backups` by nobody.
2. Fill in `k8s/production/settings.env`, and the images and the name of the issuer in `kustomization.yaml`.
3. Create the passwords once. They are not in Git, so keep a copy in a safe place:

        kubectl apply -f k8s/production/namespace.yaml
        kubectl -n igor create secret generic igor --from-literal=db-password="$(openssl rand -hex 16)" \
          --from-literal=jwt-secret="$(openssl rand -hex 32)" --from-literal=admin-password="$(openssl rand -hex 12)"
        read -rs KEY && kubectl -n igor create secret generic igor-s3 --from-literal=secret-key="$KEY"

4. `kubectl kustomize k8s/production` shows the result, `kubectl apply -k k8s/production` installs it.

An existing Igor moves in by restoring a dump of its database. Look at the accounts first (see Flyway in the code: its
first migration would make everyone an owner; it does not run at the moment).

### Backups

Every night the database goes to a volume (the newest 14) and to the bucket `s3-backup-bucket`, which keeps everything
until a rule of the bucket deletes it. Choose an S3 server outside the cluster, or both are lost together.
The files in S3 (images, attached files) are **not** part of it. Deleted testers remain in old backups.

    export KUBECTL="kubectl --context NAME -n igor"
    k8s/backup.sh now              # at once
    k8s/backup.sh check            # really restores the newest one into a second database, then drops that
    k8s/backup.sh restore [FILE]   # replaces the database

Nobody is told when a backup fails: watch the job `backup`, and run `check` from time to time.

## Testers

The pages under `/test` are connected to Igor in a production build; a development server shows a demo with example
data (`?live` or `?demo` switches for the browser tab).

1. As an admin, open `/test/admin/testers` and create an invitation link (valid for 60 days).
2. Whoever opens it chooses a name and joins, without password or email. The access lives in that browser only.
3. Testers see each other's names, setups and reports. Only admins act for the team. "Start over" deletes a tester with
   all contributions.

Versions to choose from are the published releases of the channels TESTING and RELEASE.

Attached photos are made smaller in the browser, which also removes the place where they were taken, and are seen by all
testers. Videos and logs are only seen by the team and whoever sent them.
