#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
src=$PWD
test "$EUID" != 0 || { echo 'Build as an unprivileged user.' >&2; exit 1; }
. /etc/os-release
test "$ID:$VERSION_ID:$(dpkg --print-architecture)" = debian:13:amd64
if [[ ${1:-} != --offline ]]; then bash fetch.sh; fi
(cd downloads; sha256sum -c ../sources.sha256)
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
cd "$work"
mkdir ftl etcd core payload
tar xjf "$src/downloads/tls.tar.bz2"
for n in ftl etcd core; do tar xzf "$src/downloads/$n.tgz" --strip-components=1 -C "$n"; done
sed -i '/#define MBEDTLS_THREADING_C/s@^//@@;/#define MBEDTLS_THREADING_PTHREAD/s@^//@@' mbedtls-4.3.0/tf-psa-crypto/include/psa/crypto_config.h
cmake -S mbedtls-4.3.0 -B mbed-build -DENABLE_TESTING=OFF -DENABLE_PROGRAMS=OFF -DCMAKE_INSTALL_PREFIX="$work/tls" -DCMAKE_BUILD_TYPE=Release
cmake --build mbed-build -j3
cmake --install mbed-build
patch -d ftl -p1 --batch --forward --fuzz=0 <"$src/ftl/lease-commit.patch"
lib=$work/tls/lib
cmake -S "$work/ftl" -B "$work/ftl/build" -DCMAKE_C_FLAGS="-isystem $work/tls/include" -DCMAKE_BUILD_TYPE=Release -DUSE_MBED_TLS=ON -DLIBMBEDTLS="$lib/libmbedtls.a" -DLIBMBEDCRYPTO="$lib/libtfpsacrypto.a" -DLIBMBEDX509="$lib/libmbedx509.a"
cmake --build ftl/build -j3
install -m755 ftl/build/pihole-FTL payload/FTL-tls
cp etcd/{etcd,etcdctl} payload/
cp core/advanced/Templates/gravity.db.sql "$src/downloads/web.tgz" payload/
cp "$src"/{ha.js,ha-api.lp,ha.lp,owner.py,monitor.py,display.py,witness_check.py,coordinator.py,setup.sh,verify.sh,audit.sh} payload/
digest=$(sha256sum payload/FTL-tls | cut -d' ' -f1)
sed "s/BUILD_DIGEST/$digest/" "$src/guard-tls" >payload/guard-tls
bash payload/guard-tls v6.9.1 payload/FTL-tls
tar -C payload -czf bundle .
digest=$(sha256sum bundle | cut -d' ' -f1)
sed "s/ARCHIVE_HASH/$digest/" "$src/launcher.sh" >run
printf '\n__DATA__\n' >>run
cat bundle >>run
install -m700 run "$src/pihole-ha.run"
cd "$src"
sha256sum pihole-ha.run
