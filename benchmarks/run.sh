#!/usr/bin/env bash
# Compare blood-fastify with Node Fastify in Docker. See README.md.
set -euo pipefail
cd "$(dirname "$0")"

LABEL=blood-fastify.bench=true
IMAGES=(blood-fastify-bench/blood blood-fastify-bench/fastify blood-fastify-bench/load)

usage() {
  cat >&2 <<'TEXT'
usage: run.sh [--quick] [--save] [--allow-poll]
       run.sh clean
  --quick       a short check that everything works; its numbers are rough
  --save        also write a report to docs/reports/ (not with --quick)
  --allow-poll  measure even where Blood cannot use io_uring, and say so
  clean         remove this benchmark's images and anything a killed run left
TEXT
  exit 2
}

log() { echo "$*" >&2; }
die() { log "error: $*"; exit 1; }

clean() {
  local ids image
  ids=$(docker ps -aq --filter "label=$LABEL")
  # shellcheck disable=SC2086
  [ -z "$ids" ] || docker rm -f $ids >&2
  for image in "${IMAGES[@]}"; do
    if docker image inspect "$image" > /dev/null 2>&1; then docker image rm "$image" >&2; fi
  done
  # Rebuilding leaves the image it replaced without a name.
  ids=$(docker image ls -q --filter "label=$LABEL" --filter dangling=true)
  # shellcheck disable=SC2086
  [ -z "$ids" ] || docker image rm $ids >&2
}

quick='' save='' allow_poll=''
if [ "${1:-}" = clean ]; then
  [ $# -eq 1 ] || usage
  clean
  exit
fi
for arg in "$@"; do
  case $arg in
    --quick) quick=1 ;;
    --save) save=1 ;;
    --allow-poll) allow_poll=1 ;;
    *) usage ;;
  esac
done
[ -z "$quick" ] || [ -z "$save" ] || usage

if [ -n "$quick" ]; then rounds=1 warmup=1 seconds=2; else rounds=3 warmup=5 seconds=10; fi

# Always prefixed: cleanup removes the whole project, so it must never be someone else's.
export COMPOSE_PROJECT_NAME=blood-fastify-bench-${BENCH_PROJECT:-$$}
export WORKERS=1 BLOCKING=0 SERVER_CPUS=0 LOAD_CPUS=0
work=$(mktemp -d)

# If we were stopped while Docker was creating a container, it can appear after `down`.
remove_late_containers() {
  local ids
  for _ in $(seq 10); do
    sleep 0.2
    ids=$(docker ps -aq --filter "label=com.docker.compose.project=$COMPOSE_PROJECT_NAME" 2> /dev/null) || true
    # shellcheck disable=SC2086
    [ -z "$ids" ] || docker rm -f $ids > /dev/null 2>&1 || true
  done
}

cleanup() {
  local status=$?
  trap '' INT TERM
  docker compose down --volumes --remove-orphans > "$work/down" 2>&1 || { cat "$work/down" >&2; log "cleanup failed; try: run.sh clean"; }
  [ "$status" -eq 0 ] || remove_late_containers
  rm -rf "$work"
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# load SCRIPT ARGS...: run a script beside the current server.
load() { docker compose run --rm --no-deps -T "load-$service" "$@" < /dev/null; }

# tool ARGS...: run a command in the load image, without a server.
tool() { docker run --rm -i --label "$LABEL" --network none blood-fastify-bench/load "$@"; }

poll=''
check_io_uring() {
  local rings
  rings=$(docker compose exec -T blood ls -l /proc/1/fd < /dev/null | grep -c io_uring || true)
  [ "$rings" -lt "$WORKERS" ] || return 0
  [ -n "$allow_poll" ] || die "Blood is not using io_uring here, so this would measure its slower Poll loop.
Look for: kernel.io_uring_disabled set on the host, a seccomp profile that blocks it, or a
container runtime that does. Use --allow-poll to measure anyway."
  poll=1
}

# run_test.sh builds once and then runs several of these side by side.
if [ -z "${BENCH_SKIP_BUILD:-}" ]; then
  log "building..."
  docker compose build >&2
fi
topology=$(tool sh -c 'lscpu -p=CPU,CORE,SOCKET | node topology.mjs' < /dev/null)
eval "$topology"
export LOAD_CPUS
[ "$WORKER_COUNTS" = "1 4" ] || log "notice: 4 workers need at least 5 physical cores; measuring only: $WORKER_COUNTS"

touch "$work/rows"
servers="blood blood-blocking fastify"
for round in $(seq "$rounds"); do
  for WORKERS in $WORKER_COUNTS; do
    cpus="SERVER_CPUS_$WORKERS"
    SERVER_CPUS=${!cpus}
    for server in $servers; do
      # `blood-blocking` is the `blood` service with blocking threads, compared with 4 workers only.
      service=${server%-blocking} BLOCKING=0
      if [ "$service" != "$server" ]; then
        [ "$WORKERS" -eq 4 ] || continue
        BLOCKING=64
      fi
      docker compose up -d --no-build "$service" > "$work/up" 2>&1 || { cat "$work/up" >&2; die "$server did not start"; }
      load check.mjs >&2 || { docker compose logs "$service" >&2; die "$server gives wrong answers"; }
      [ "$service" != blood ] || check_io_uring
      log "round $round of $rounds: measuring $server with $WORKERS worker(s)"
      # Cases without a row count as failed in the table.
      load measure.mjs "$server" "$WORKERS" "$round" "$warmup" "$seconds" >> "$work/rows" \
        || { log "$server failed during the measurement:"; docker compose logs --tail 20 "$service" >&2; }
      docker compose rm -sf "$service" > /dev/null 2>&1
    done
  done
  # Reverse the order, so that no server always runs on a warmer machine.
  # One line in, one line out, so that the next round can reverse it back.
  servers=$(echo "$servers" | awk '{ for (i = NF; i > 0; i--) printf "%s ", $i }')
done

failed=''
# shellcheck disable=SC2086
tool node report.mjs "$rounds" $WORKER_COUNTS < "$work/rows" > "$work/table" || failed=1
[ -s "$work/table" ] || die "no report"
{
  echo
  if [ -n "$poll" ]; then
    echo "**Blood used its \`Poll\` event loop**, because \`io_uring\` was unavailable in this container. These numbers do not show its default loop on Linux."
    echo
  fi
  echo "Median of $rounds round(s) of $seconds s, each after $warmup s of warm-up. 100 connections; 20 for the slow case. The case with slow clients adds 10 of them. Neither of those two has a warm-up, and the one with slow clients runs for at least 10 s."
} >> "$work/table"
cat "$work/table"

if [ -n "$save" ]; then
  root=$(cd .. && pwd)
  name="$root/docs/reports/$(date +%F)-docker-benchmark"
  file="$name.md" n=2
  while [ -e "$file" ]; do file="$name-$n.md"; n=$((n + 1)); done
  mkdir -p "$root/docs/reports"
  dirty=''
  [ -z "$(git -C "$root" status --porcelain)" ] || dirty=', with uncommitted changes'
  {
    echo "# Docker benchmark"
    echo
    echo "Date: $(date +%F). Written by \`benchmarks/run.sh --save\`."
    echo
    echo "- Commit: $(git -C "$root" rev-parse --short HEAD)$dirty"
    tool sh -c 'echo "- CPU: $(lscpu | sed -n "s/^Model name: *//p")"; echo "- Kernel: $(uname -r)"' < /dev/null
    echo "- Container runtime: $(docker info --format '{{.OperatingSystem}} {{.ServerVersion}}')"
    echo "- Blood $(sed -n 's/^ARG BLOOD_VERSION=//p' Dockerfile), Node $(tool node -p process.versions.node < /dev/null), Fastify $(sed -n 's/.*"fastify": "\([^"]*\)".*/\1/p' fastify_server/package.json), autocannon $(sed -n 's/.*"autocannon": "\([^"]*\)".*/\1/p' load/package.json)"
    echo
    cat "$work/table"
  } > "$work/report"
  cp "$work/report" "$file"
  log "saved $file"
fi
[ -z "$failed" ] || die "some cases failed"
