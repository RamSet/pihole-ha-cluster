#!/bin/bash
set -euo pipefail
umask 077
cd /var/lib/pihole-ha
url=https://$(jq -r .vip config.json)
python3 - <<'PY'
import json,subprocess
cfg=json.load(open('config.json'))
if 'records' in cfg:
 if len(cfg['records'])!=3:raise SystemExit('Missing DNS records')
 for proto in ('+tcp','+notcp'):
  def lookup(*args):
   return subprocess.check_output(['dig','@'+cfg['vip'],proto,'+time=2','+tries=1','+short',*args],text=True).strip().lower()
  for row in cfg['records']:
   addr,fqdn,short=row.split()
   for name in (fqdn,short):
    if lookup('-q',name+'.','-t','A')!=addr:raise SystemExit(f'Forward lookup failed for {name} ({proto})')
   if lookup('-x',addr)!=fqdn+'.':raise SystemExit(f'Reverse lookup failed for {addr} ({proto})')
 print('VIP and node names verified over UDP and TCP')
PY
c=(curl -q -fsS --cacert servers.pem --max-time 6)
for p in ha 'ha-api?action=status';do
 test "$("${c[@]}" -o /dev/null -w '%{http_code}' "$url/admin/$p")" = 302
done
echo 'Anonymous access redirected'
sid=$(cut -d= -f2 web.env|jq -Rc '{password:.}'|"${c[@]}" --json @- "$url/api/auth"|jq -er .session.sid)
auth(){ printf 'cookie = "sid=%s"\n' "$sid"|"${c[@]}" -K - "$@"; }
api(){ printf 'header = "X-FTL-SID: %s"\n' "$sid"|"${c[@]}" -K - "$@"; }
file=$(mktemp)
trap 'unlink "$file";api -X DELETE "$url/api/auth" >/dev/null' EXIT
auth "$url/admin/" >"$file"
grep -q '<title>Pi-hole' "$file"
grep -q 'High availability' "$file"
auth "$url/admin/ha" >"$file"
grep -q 'id="node-box-1"' "$file"
grep -q 'scripts/js/ha.js' "$file"
for key in primary secondary;do grep 'data-nodes=' "$file"|grep -Fq "$(jq -r ".$key" config.json)";done
auth "$url/admin/scripts/js/ha.js" |cmp - ha.js
auth "$url/admin/ha-api?action=status" |jq -ec 'select(.ready and .quorum and .dns and .node.vip_held and .node.dhcp_active)|.node'
api "$url/api/stats/summary"|jq -e 'has("queries")' >/dev/null
echo 'Authenticated dashboard, navigation, HA nodes, JavaScript, VIP, DNS, DHCP and summary verified'
