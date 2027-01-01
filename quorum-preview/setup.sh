#!/bin/bash
set -euo pipefail
umask 077
cd /var/lib/pihole-ha
field(){ python3 -c 'import json,sys;print(json.load(open("config.json"))[sys.argv[1]])' "$1"; }
r=$(field role)
ip=$(field "$r")
vip=$(field vip)
days=$(field days)
cat key >>peer.pem
unlink key
chmod 700 etcd etcdctl
openssl verify -x509_strict -verify_ip "$ip" -CAfile ca.crt peer.pem
cat >ctl <<EOF
#!/bin/bash
cd /var/lib/pihole-ha
exec ./etcdctl --endpoints=https://$ip:2379 --cert=peer.pem --key=peer.pem --cacert=ca.crt --command-timeout=4s "\$@"
EOF
chmod 700 ctl
svc=/etc/systemd/system
cat >$svc/pha-quorum.service <<EOF
[Unit]
After=network-online.target
Wants=network-online.target
[Service]
WorkingDirectory=/var/lib/pihole-ha
ExecStart=/var/lib/pihole-ha/etcd --name $r --data-dir /var/lib/pihole-ha/data --initial-cluster primary=https://$(field primary):2380,secondary=https://$(field secondary):2380,witness=https://$(field witness):2380 --initial-cluster-token $(field token) --listen-client-urls https://$ip:2379 --advertise-client-urls https://$ip:2379 --listen-peer-urls https://$ip:2380 --initial-advertise-peer-urls https://$ip:2380 --cert-file peer.pem --key-file peer.pem --trusted-ca-file ca.crt --client-cert-auth --peer-cert-file peer.pem --peer-key-file peer.pem --peer-trusted-ca-file ca.crt --peer-client-cert-auth --auto-compaction-retention 1h --log-level warn
NoNewPrivileges=yes
ProtectSystem=strict
ReadWritePaths=/var/lib/pihole-ha
Restart=on-failure
RestartSec=3
[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
if [[ $r == witness ]];then
 cat >"$svc/pha-witness-check.service" <<'UNIT'
[Unit]
Description=Independent Pi-hole HA ownership check
After=pha-quorum.service
[Service]
WorkingDirectory=/var/lib/pihole-ha
ExecStart=/usr/bin/python3 -I /var/lib/pihole-ha/witness_check.py
Restart=always
RestartSec=5
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
CapabilityBoundingSet=
[Install]
WantedBy=multi-user.target
UNIT
 chmod 0644 "$svc/pha-witness-check.service"
 systemctl daemon-reload
 bash audit.sh
 exit
fi
export DEBIAN_FRONTEND=noninteractive
for tool in jq curl dig arping nft; do command -v "$tool" >/dev/null; done
test -z "$(dpkg --audit)"
chmod 700 FTL-tls
bash guard-tls v6.9.1 ./FTL-tls
getent group pihole >/dev/null || groupadd -r pihole
id pihole >/dev/null 2>&1 || useradd -r -g pihole -s /usr/sbin/nologin pihole
install -m755 FTL-tls /usr/local/bin/pihole-FTL
install -d -o pihole -g pihole -m750 /etc/pihole /var/log/pihole
install -d -g pihole -m750 /etc/ftl-ha /etc/pihole-ha
install -d -m755 /usr/local/share/pihole-ha /etc/dnsmasq.d
install -m640 -o pihole -g pihole gravity.db pihole.toml dhcp.leases /etc/pihole/
python3 - <<'PY'
import tomllib,json,subprocess
spec=json.load(open('config.json'))
vip=spec['vip']
for key,value in [('dns.hosts',json.dumps(spec['hosts'])),('dns.piholePTR','NONE')]:
 subprocess.run(['/usr/local/bin/pihole-FTL','--config',key,value],cwd='/',check=True,stdout=subprocess.DEVNULL)
lines=tomllib.load(open('pihole.toml','rb')).get('misc',{}).get('dnsmasq_lines',[])
lines.append('dhcp-option=option:dns-server,'+vip)
subprocess.run(['/usr/local/bin/pihole-FTL','--config','misc.dnsmasq_lines',json.dumps(lines)],cwd='/',check=True,stdout=subprocess.DEVNULL)
PY
for t in agent client web;do
 cn=$t
 alt=IP:127.0.0.1
 if [[ $t == client ]];then cn=ftl$r;fi
 if [[ $t == web ]];then alt="$alt,IP:$vip,IP:$ip,DNS:pi.hole";fi
 openssl req -new -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -days "$days" -subj "/CN=$cn" -addext "subjectAltName=$alt" -addext 'basicConstraints=critical,CA:FALSE' -addext 'keyUsage=critical,digitalSignature' -keyout "$t.key" -out "$t.crt" 2>/dev/null
 cat "$t.crt" "$t.key" >"$t.pem"
 unlink "$t.key"
done
install -g pihole -m640 agent.crt /etc/ftl-ha/ca.pem
install -g pihole -m640 client.pem web.pem /etc/ftl-ha/
cp client.crt agent-trust.pem
echo quorum-1.0.0-rc.1 >/usr/local/share/pihole-ha/VERSION
chmod 0644 /usr/local/share/pihole-ha/VERSION
printf 'HA_NODES=%s,%s\nVIP=%s\nVIP_ENABLED=true\nDHCP_HA=true\n' "$(field primary)" "$(field secondary)" "$vip" >/etc/pihole-ha/nodes.conf
chgrp pihole /etc/pihole-ha/nodes.conf
chmod 640 /etc/pihole-ha/nodes.conf
web=/var/www/html/admin
install -d -m755 "$web"
tar xzf web.tgz --strip-components=1 -C "$web"
install -m644 ha.js "$web/scripts/js/"
install -m644 ha-api.lp "$web/"
python3 - <<'PY'
from pathlib import Path as P
w=P('/var/www/html/admin')
p=w/'scripts/lua/sidebar.lp'
s=p.read_text()
i=s.index('</li>',s.index('<span>Dashboard</span>'))+5
p.write_text(s[:i]+'<li><a href="ha"><i class="fa fa-fw fa-server"></i> <span>High availability</span></a></li>'+s[i:])
s=P('ha.lp').read_text()
(w/'ha.lp').write_text(s[:s.index('<!-- Info bar -->')]+'<p id="summary" role="status">Checking cluster state…</p>'+s[s.index('<!-- Row 1:'):s.index('<!-- Row 1a:')]+s[s.index('<div id="ha-version"'):])
PY
chmod -R a+rX "$web"
cat >web.env <<EOF
FTLCONF_webserver_api_password=$(cat password)
FTLCONF_webserver_tls_cert=/etc/ftl-ha/web.pem
FTLCONF_webserver_port=443s
FTLCONF_dns_port=53
FTLCONF_dns_interface=$(field interface)
FTLCONF_dns_domain_name=$(field domain)
FTLCONF_dns_upstreams=$(jq -r '.upstreams|join(";")' config.json)
FTLCONF_dhcp_active=true
FTLCONF_dhcp_router=$(field router)
FTLCONF_dhcp_start=$(field start)
FTLCONF_dhcp_end=$(field end)
FTLCONF_ntp_sync_active=false
FTLCONF_ntp_ipv4_active=false
FTLCONF_ntp_ipv6_active=false
HA_JOURNAL_URL=https://127.0.0.1:9447/leases
EOF
unlink password
cat >$svc/pha-ftl.service <<EOF
[Unit]
BindsTo=pha-owner.service
After=pha-owner.service
[Service]
User=pihole
Group=pihole
RuntimeDirectory=pihole
EnvironmentFile=/var/lib/pihole-ha/web.env
EnvironmentFile=/run/pha-grant
Environment=FTLCONF_misc_nice=-999
ExecStartPre=+/usr/bin/install -m640 -o pihole -g pihole /dev/null /run/pihole-FTL.pid
ExecStart=/usr/local/bin/pihole-FTL -f
AmbientCapabilities=CAP_NET_RAW CAP_NET_BIND_SERVICE CAP_NET_ADMIN CAP_SYS_NICE
CapabilityBoundingSet=CAP_NET_RAW CAP_NET_BIND_SERVICE CAP_NET_ADMIN CAP_SYS_NICE
NoNewPrivileges=yes
EOF
# systemd reloads this unit often on standby. Keep credentials in the
# protected EnvironmentFiles, and override umask 077 only for the unit.
chmod 0644 "$svc/pha-ftl.service"
for job in owner monitor display;do
cat >$svc/pha-$job.service <<EOF
[Unit]
After=pha-quorum.service
ConditionPathExists=/var/lib/pihole-ha/activated
[Service]
WorkingDirectory=/var/lib/pihole-ha
ExecStart=/usr/bin/python3 -u /var/lib/pihole-ha/$job.py $r
Restart=always
RestartSec=2
[Install]
WantedBy=multi-user.target
EOF
chmod 0644 "$svc/pha-$job.service"
done
cat >/usr/local/bin/pihole-ha <<'EOF'
#!/bin/bash
case "$1" in doctor|status) exec python3 /var/lib/pihole-ha/monitor.py doctor;;*)echo 'Use sudo pihole-ha doctor';exit 2;;esac
EOF
chmod 755 /usr/local/bin/pihole-ha
bash audit.sh
systemctl daemon-reload
