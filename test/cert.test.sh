#!/bin/sh
set -eu
root=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
work=$(mktemp -d "$root/.cert-test.XXXXXX")
trap 'rm -rf "$work"' EXIT
trap 'exit 1' HUP INT TERM
mkdir -p "$work/project/deploy" "$work/bin"
cp "$root/deploy/create-lan-cert.sh" "$work/project/deploy/"
export CERT_TEST_CALLS="$work/calls"
export PATH="$work/bin:$PATH"
cat > "$work/bin/openssl" <<'MOCK'
#!/bin/sh
set -eu
operation=$1
[ "$(umask)" = 0077 ]
printf '%s\n' "$operation" >> "$CERT_TEST_CALLS"
shift
if [ "$operation" = req ]; then
  key= cert=
  while [ "$#" -gt 0 ]; do
    case "$1" in
      -keyout) key=$2; shift ;;
      -out) cert=$2; shift ;;
    esac
    shift
  done
  printf 'fake key fixture\n' > "$key"
  printf 'fake certificate fixture\n' > "$cert"
fi
[ "${CERT_TEST_FAILURE:-}" != "$operation" ]
MOCK
chmod +x "$work/bin/openssl"
tls="$work/project/.runtime/tls"
run() { (cd "$work" && sh "$work/project/deploy/create-lan-cert.sh") > "$work/out" 2> "$work/err"; }
passed=0
pass() { passed=$((passed + 1)); echo "ok $passed - $1"; }
fail() { echo "not ok - $1" >&2; exit 1; }

run || fail 'fresh generation'
[ -f "$tls/server.key" ] && [ -f "$tls/server.crt" ] || fail 'missing generated pair'
pass 'generation works from another directory and uses a restrictive umask'

: > "$CERT_TEST_CALLS"
run || fail 'idempotent retry'
[ ! -s "$CERT_TEST_CALLS" ] || fail 'existing pair was regenerated'
pass 'existing pair is left unchanged'

for existing in server.key server.crt; do
  rm -f "$tls/server.key" "$tls/server.crt"
  printf 'fake partial fixture\n' > "$tls/$existing"
  if run; then fail 'partial pair was accepted'; fi
  case "$(cat "$work/err")" in *'Incomplete LAN certificate pair'*) ;; *) fail 'missing partial-pair diagnostic' ;; esac
  pass "$existing alone fails with an actionable message"
done

for operation in req verify; do
  rm -f "$tls/server.key" "$tls/server.crt"
  export CERT_TEST_FAILURE="$operation"
  if run; then fail "openssl $operation failure was accepted"; fi
  [ ! -e "$tls/server.key" ] && [ ! -e "$tls/server.crt" ] || fail 'failure installed a partial pair'
  set -- "$tls"/.generate.*
  [ ! -e "$1" ] || fail 'temporary generation directory leaked'
  unset CERT_TEST_FAILURE
  run || fail 'retry after failure'
  pass "$operation failure cleans up and retry succeeds"
done
echo "tests $passed; pass $passed; fail 0"
