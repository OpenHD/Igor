#!/bin/bash
# Local Kubernetes test environment for Igor, reachable from this computer only.
# Needs docker, k3d and kubectl. Uses its own kubeconfig, other clusters are never touched.
set -euo pipefail
cd "$(dirname "$0")/.."
C=igor-test NS=igor-test PORT=8088 K3S=rancher/k3s:v1.37.3-k3s1
export KUBECONFIG="$HOME/.config/k3d/kubeconfig-$C.yaml"
k() { kubectl --context "k3d-$C" -n "$NS" "$@"; }

up() {
  if ! k3d cluster list "$C" >/dev/null 2>&1; then
    k3d cluster create "$C" --image "$K3S" --api-port 127.0.0.1:6550 -p "127.0.0.1:$PORT:80@loadbalancer" \
      --kubeconfig-update-default=false --kubeconfig-switch-context=false --wait
  else
    k3d cluster start "$C"
  fi
  k3d kubeconfig write "$C" >/dev/null
  k apply -f k8s/test/namespace.yaml
  # Passwords exist only inside the cluster and are created once
  k get secret igor >/dev/null 2>&1 || k create secret generic igor \
    --from-literal=db-password="$(openssl rand -hex 16)" \
    --from-literal=jwt-secret="$(openssl rand -hex 32)" \
    --from-literal=admin-password="$(openssl rand -hex 8)"
  if ! k get secret igor-s3 >/dev/null 2>&1; then
    local key; key=$(openssl rand -hex 24)
    # Downloads are public, everything else needs the key
    k create secret generic igor-s3 --from-literal=secret-key="$key" --from-literal=s3.json='{"identities":[
      {"name":"igor","credentials":[{"accessKey":"igor","secretKey":"'"$key"'"}],"actions":["Admin","Read","Write","List"]},
      {"name":"anonymous","actions":["Read:igor-images"]}]}'
  fi
  deploy
}

deploy() {
  docker build -t igor-backend:test Backend
  docker build -t igor-frontend:test Frontend
  k3d image import -c "$C" igor-backend:test igor-frontend:test
  k apply -k k8s/test
  k rollout restart deployment/backend deployment/frontend
  k rollout status statefulset/postgres --timeout=300s
  k rollout status statefulset/s3 --timeout=300s
  k rollout status deployment/backend --timeout=300s
  k rollout status deployment/frontend --timeout=300s
  echo "Ready: http://igor.localhost:$PORT (user admin, password: $0 password)"
}

case "${1:-}" in
  up) up ;;
  deploy) deploy ;;
  status) k get pods,svc,ingress,pvc ;;
  logs) k logs "deployment/${2:-backend}" --tail=200 ;;
  password) k get secret igor -o jsonpath='{.data.admin-password}' | base64 -d; echo ;;
  stop) k3d cluster stop "$C" ;;
  delete) k3d cluster delete "$C" ;;
  kubectl) shift; k "$@" ;;
  *) cat <<USAGE
Usage: $0 COMMAND
  up         create or start the cluster, build and install Igor
  deploy     build and install the current code again
  status     what is running
  logs       log of the backend (or: logs frontend)
  password   password of the user "admin"
  kubectl    any kubectl command, e.g.: kubectl get pods
  stop       stop the cluster, keep the data
  delete     delete the cluster WITH all its data
USAGE
  ;;
esac
