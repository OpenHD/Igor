#!/bin/bash
# Database backups of an Igor in Kubernetes. KUBECTL="kubectl --context X -n igor" k8s/backup.sh COMMAND
# For the test cluster: KUBECTL="k8s/test-cluster.sh kubectl" k8s/backup.sh COMMAND
set -euo pipefail
k() { ${KUBECTL:?set KUBECTL, for example: KUBECTL="kubectl --context X -n igor"} "$@"; }

# Runs a script in a pod that sees the backups and the database
run() {
  local pod="backup-tool-$RANDOM"
  trap "k delete pod $pod --wait=false >/dev/null 2>&1 || true" EXIT
  k apply -f - >/dev/null <<YAML
apiVersion: v1
kind: Pod
metadata: {name: $pod, labels: {app: backup}}
spec:
  restartPolicy: Never
  automountServiceAccountToken: false
  activeDeadlineSeconds: 3600
  securityContext: {runAsNonRoot: true, runAsUser: 999, runAsGroup: 999, fsGroup: 999, seccompProfile: {type: RuntimeDefault}}
  containers:
    - name: tool
      image: postgres:19
      command: [sleep, "3600"]
      env:
        - {name: PGHOST, value: postgres}
        - {name: PGUSER, value: igor}
        - {name: PGDATABASE, value: igor}
        - {name: PGPASSWORD, valueFrom: {secretKeyRef: {name: igor, key: db-password}}}
      securityContext: {allowPrivilegeEscalation: false, capabilities: {drop: [ALL]}}
      volumeMounts: [{name: backup, mountPath: /backup}]
  volumes: [{name: backup, persistentVolumeClaim: {claimName: backup}}]
YAML
  k wait --for=condition=Ready "pod/$pod" --timeout=120s >/dev/null
  k exec "$pod" -- bash -euc 'for _ in $(seq 30); do pg_isready -q && break; sleep 2; done; '"$1" tool "${@:2}"
}
NEWEST='f=${1:-$(ls -1t /backup/igor-*.dump | head -1)}; f=/backup/$(basename "$f"); [ -f "$f" ] || { echo "No such backup: $f"; exit 1; }'

case "${1:-}" in
  now)
    j="backup-now-$(date +%s)"
    k create job "$j" --from=cronjob/backup
    for _ in $(seq 120); do
      s=$(k get job "$j" -o 'jsonpath={.status.succeeded}/{.status.failed}')
      [ "${s%%/*}" = 1 ] && { k logs "job/$j" --all-containers; exit 0; }
      [ -n "$(k get job "$j" -o 'jsonpath={.status.conditions[?(@.type=="Failed")].type}')" ] && break
      sleep 5
    done
    k logs "job/$j" --all-containers || true; echo "The backup failed"; exit 1 ;;
  list) run 'ls -lh /backup' ;;
  check)
    # Really restores it, into a second database that is thrown away afterwards
    run "$NEWEST"'; createdb igor_check; trap "dropdb --if-exists igor_check" EXIT
      pg_restore --exit-on-error --no-owner -d igor_check "$f"
      q="select string_agg(format(\$\$select %L, count(*) from public.%I\$\$, tablename, tablename), \$\$ union all \$\$) from pg_tables where schemaname=\$\$public\$\$"
      echo "$f, lines per table:"; psql -qAt -d igor_check -c "$(psql -qAt -d igor_check -c "$q")" | sort' "${@:2}" ;;
  restore)
    echo "This replaces the WHOLE database with ${2:-the newest backup}. Everything since then is lost."
    read -r -p 'Type "restore" to go on: ' answer; [ "$answer" = restore ] || exit 1
    k scale deployment/backend --replicas=0
    k wait --for=delete pod -l app=backend --timeout=120s
    # All or nothing
    run "$NEWEST"'; pg_restore --clean --if-exists --no-owner --single-transaction --exit-on-error -d igor "$f"; echo "Restored $f"' "${@:2}" || { k scale deployment/backend --replicas=1; exit 1; }
    k scale deployment/backend --replicas=1
    k rollout status deployment/backend --timeout=300s ;;
  *) echo "Usage: $0 now | list | check [FILE] | restore [FILE]   (without FILE: the newest)" ;;
esac
