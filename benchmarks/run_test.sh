#!/usr/bin/env bash
# Tests run.sh against real containers. Takes about three minutes once the images are built.
# `clean` is tested last, so this removes the benchmark's images.
set -uo pipefail
# A shell starts `&` jobs with Ctrl-C ignored, and bash cannot undo that for itself or for
# the scripts it runs. Restore it, so that the Ctrl-C tests also work in the background.
if [ -z "${SIGINT_RESTORED:-}" ]; then
  SIGINT_RESTORED=1 exec perl -e '$SIG{INT} = "DEFAULT"; exec @ARGV or die "exec: $!"' "$0" "$@"
fi
# Job control gives each background run its own process group, as a terminal would.
set -m
cd "$(dirname "$0")"
logs=$(mktemp -d)
trap 'rm -rf "$logs"' EXIT
failures=0

fail() { echo "FAIL $1: $2"; failures=$((failures + 1)); }

expect_status() { [ "$2" -eq "$3" ] || fail "$1" "exit $2, expected $3: $(tail -n 3 "$logs/$1.err")"; }

expect_nothing_left() {
  local left
  left=$(docker ps -aq --filter "label=com.docker.compose.project=blood-fastify-bench-test-$1"
         docker network ls -q --filter "label=com.docker.compose.project=blood-fastify-bench-test-$1")
  [ -z "$left" ] || fail "$1" "left behind: $left"
}

# start NAME ARGS...: run in the background, with its own project and logs.
start() {
  local name=$1; shift
  BENCH_SKIP_BUILD=1 BENCH_PROJECT="test-$name" ./run.sh "$@" > "$logs/$name.out" 2> "$logs/$name.err" &
}

# until_measuring NAME PID
until_measuring() {
  for _ in $(seq 1200); do
    grep -q measuring "$logs/$1.err" && return
    kill -0 "$2" 2>/dev/null || break
    sleep 0.1
  done
  fail "$1" "never started measuring: $(tail -n 3 "$logs/$1.err")"
}

for args in --unknown "--quick --save"; do
  # shellcheck disable=SC2086
  ./run.sh $args > "$logs/usage.out" 2> "$logs/usage.err"
  expect_status usage $? 2
  grep -q usage: "$logs/usage.err" || fail usage "no usage for: $args"
done

# Ctrl-C during a build, with a stand-in `docker` that handles Ctrl-C itself and exits normally.
mkdir "$logs/bin"
cat > "$logs/bin/docker" <<'FAKE'
#!/usr/bin/env bash
[ "$*" = "compose build" ] || exit 0
trap 'exit 0' INT
echo measuring >&2
for _ in $(seq 50); do sleep 0.1; done
FAKE
chmod +x "$logs/bin/docker"
PATH="$logs/bin:$PATH" ./run.sh --quick > "$logs/build_interrupt.out" 2> "$logs/build_interrupt.err" & build_interrupt=$!
until_measuring build_interrupt $build_interrupt
kill -INT -- "-$build_interrupt"
wait $build_interrupt; expect_status build_interrupt $? 130

# The order of a full run, with a stand-in `docker` that starts no containers.
mkdir "$logs/order"
cat > "$logs/order/docker" <<'FAKE'
#!/usr/bin/env bash
case "$*" in
  *topology.mjs*) printf '%s\n' "WORKER_COUNTS='1 4'" SERVER_CPUS_1=0 SERVER_CPUS_4=0 LOAD_CPUS=0 ;;
  *report.mjs*) echo table ;;
  "compose up "*) echo "$WORKERS ${*: -1} $BLOCKING" >> "$ORDER" ;;
  "compose exec "*) printf 'io_uring\n%.0s' 1 2 3 4 ;;
esac
FAKE
chmod +x "$logs/order/docker"
ORDER="$logs/order.log" BENCH_SKIP_BUILD=1 PATH="$logs/order:$PATH" ./run.sh > "$logs/order.out" 2> "$logs/order.err"
expect_status order $? 0
forward=('1 blood 0' '1 fastify 0' '4 blood 0' '4 blood 64' '4 fastify 0')
backward=('1 fastify 0' '1 blood 0' '4 fastify 0' '4 blood 64' '4 blood 0')
diff <(printf '%s\n' "${forward[@]}" "${backward[@]}" "${forward[@]}") "$logs/order.log" > "$logs/order.diff" \
  || fail order "rounds do not alternate: $(cat "$logs/order.diff")"

# Build once, so that the parallel runs below only use the cache.
docker compose build > "$logs/build" 2>&1 || { tail -n 20 "$logs/build"; exit 1; }

# Someone else's project, with the name that the quick run is given. It must survive.
decoy() { docker compose -p test-quick -f - "$@"; }
decoy_file='services: { decoy: { image: blood-fastify-bench/load, network_mode: none, command: ["node", "-e", "setInterval(() => {}, 1000)"] } }'
echo "$decoy_file" | decoy up -d > "$logs/decoy" 2>&1 || fail decoy "$(cat "$logs/decoy")"

# Ctrl-C can arrive while Docker is still creating a container, which then appears after
# cleanup has listed what to remove. This `docker` makes one appear just after `down`.
mkdir "$logs/late"
cat > "$logs/late/docker" <<FAKE
#!/usr/bin/env bash
$(command -v docker) "\$@"
status=\$?
if [ "\$1 \$2" = "compose down" ]; then
  (sleep 0.3; $(command -v docker) create --label com.docker.compose.project="\$COMPOSE_PROJECT_NAME" --label blood-fastify.bench=true blood-fastify-bench/load) > /dev/null 2>&1 &
fi
exit \$status
FAKE
chmod +x "$logs/late/docker"
PATH="$logs/late:$PATH" start late --quick --allow-poll; late=$!
until_measuring late $late
kill -INT -- "-$late"
wait $late; expect_status late $? 130
sleep 0.5
expect_nothing_left late

start quick --quick --allow-poll; quick=$!
start interrupt --quick --allow-poll; interrupt=$!
start killed --quick --allow-poll; killed=$!
# The default seccomp profile blocks io_uring.
BENCH_SECCOMP=builtin start seccomp --quick; seccomp=$!

# First, while Blood is still the server being measured.
until_measuring killed $killed
docker kill "$(docker ps -q --filter label=com.docker.compose.project=blood-fastify-bench-test-killed --filter label=com.docker.compose.service=blood)" > /dev/null \
  || fail killed "no server to kill"
until_measuring interrupt $interrupt
kill -INT -- "-$interrupt"
wait $interrupt; expect_status interrupt $? 130
expect_nothing_left interrupt

wait $killed; expect_status killed $? 1
grep -q '^| GET | 1 | 10 | failed |' "$logs/killed.out" || fail killed "the table does not say failed"
expect_nothing_left killed

wait $seccomp; expect_status seccomp $? 1
grep -q io_uring "$logs/seccomp.err" || fail seccomp "io_uring is not named"
[ ! -s "$logs/seccomp.out" ] || fail seccomp "printed results"
expect_nothing_left seccomp

wait $quick; expect_status quick $? 0
[ "$(grep -cE '^\| (GET|POST|Slow)' "$logs/quick.out")" -ge 6 ] || fail quick "the table is incomplete"
grep -q '^| GET while 10 slow clients run | 1 |' "$logs/quick.out" || fail quick "no mixed case"
# Machines with fewer than 5 cores measure 1 worker only, and have no second table.
if grep -q '^| GET | 4 |' "$logs/quick.out"; then
  grep -q 'With 64 blocking threads, 4 workers' "$logs/quick.out" || fail quick "no table for blocking threads"
fi
! grep -q failed "$logs/quick.out" || fail quick "a case failed"
expect_nothing_left quick
cat "$logs/quick.out"
[ -n "$(docker ps -q --filter label=com.docker.compose.project=test-quick)" ] || fail quick "removed another project's container"
echo "$decoy_file" | decoy down -t 0 > "$logs/decoy" 2>&1

# Docker leaves the old image untagged when a rebuild replaces it.
old=$(printf 'FROM blood-fastify-bench/load\nLABEL superseded=true\n' | docker build -q -)
printf 'FROM scratch\nLABEL bystander=true\n' | docker build -q -t bench-test-bystander - > /dev/null
docker image inspect "$old" > /dev/null || fail clean "no superseded image to test with"
./run.sh clean > "$logs/clean.out" 2> "$logs/clean.err"; expect_status clean $? 0
[ -z "$(docker images -q 'blood-fastify-bench/*')" ] || fail clean "images remain"
! docker image inspect "$old" > /dev/null 2>&1 || fail clean "a superseded image remains"
docker image inspect bench-test-bystander > /dev/null 2>&1 || fail clean "removed an unrelated image"
docker image rm bench-test-bystander > /dev/null 2>&1
./run.sh clean > "$logs/clean.out" 2> "$logs/clean.err"; expect_status clean $? 0

[ "$failures" -eq 0 ] && echo "all passed"
exit $((failures > 0))
