#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p downloads
cd downloads
get(){
 curl -q -fLsS --proto '=https' --proto-redir '=https' --retry 3 --max-time 360 "$1" -o "$2.tmp"
 mv -T "$2.tmp" "$2"
}
get https://codeload.github.com/pi-hole/FTL/tar.gz/c7990ff1a8668670d64315e00875e6111fb554fa ftl.tgz
get https://github.com/Mbed-TLS/mbedtls/releases/download/mbedtls-4.3.0/mbedtls-4.3.0.tar.bz2 tls.tar.bz2
get https://github.com/etcd-io/etcd/releases/download/v3.6.18/etcd-v3.6.18-linux-amd64.tar.gz etcd.tgz
get https://codeload.github.com/pi-hole/pi-hole/tar.gz/f961c0b318cbfdb2e3e628e2f60c35952a915968 core.tgz
get https://codeload.github.com/pi-hole/web/tar.gz/4680a252bcc1a7be4eb3de66069e8dac3eccc2f3 web.tgz
sha256sum -c ../sources.sha256
