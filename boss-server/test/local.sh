#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
for cmd in initdb pg_ctl createdb openssl flutter bun; do
  command -v "$cmd" >/dev/null || { echo "缺少 $cmd" >&2; exit 1; }
done
export LC_ALL=C
umask 077
work=$(mktemp -d /tmp/grupay-local.XXXXXXXX)
cleanup() {
  if [ -f "$work/data/postmaster.pid" ]; then
    pg_ctl -D "$work/data" -m fast -w stop || return 1
  fi
  rm -rf "$work"
}
trap cleanup EXIT
trap 'exit 1' INT TERM
openssl rand -hex 24 > "$work/password"
initdb --locale=C --encoding=UTF8 -D "$work/data" -U boss_test -A scram-sha-256 --pwfile="$work/password" >/dev/null
port=$(bun --no-env-file -e 'const s=Bun.listen({hostname:"127.0.0.1",port:0,socket:{data(){}}});console.log(s.port);s.stop()')
pg_ctl -D "$work/data" -l "$work/log" -o "-k $work -p $port -h 127.0.0.1" -w start
export PGPASSWORD="$(cat "$work/password")"
createdb -h 127.0.0.1 -p "$port" -U boss_test boss_test_local
export BOSS_TEST_DATABASE_URL="postgres://boss_test:$PGPASSWORD@127.0.0.1:$port/boss_test_local"
unset PGPASSWORD
bun --no-env-file test/integration.ts --flutter
