"""Three-member IPv4 deployment, explicit offline stage and cutover."""
import datetime as dt,hashlib,ipaddress as ia,json,os,re,secrets,shlex,subprocess as sp,sys,tarfile,tempfile
from pathlib import Path as P
action,inv=sys.argv[1:]
cfg=json.loads(P(inv).read_text())
roles=['primary','secondary','witness']
def require(ok,msg):
 if not ok:raise SystemExit(msg)
def cmd(*a,**kw):
 return sp.run(a,check=True,**kw)
def remote(r,s,data=None,stream=None):
 d=cfg[r];args=[]
 if d.get('ssh'):
  require(re.fullmatch(r'[a-zA-Z0-9][a-zA-Z0-9_.-]*',d['ssh']),'Use pinned SSH aliases')
  args=['ssh','-T','-a','-oBatchMode=yes','-oStrictHostKeyChecking=yes','-oClearAllForwardings=yes',d['ssh']]
 inner=[]
 if 'ct' in d:
  require(type(d['ct'])==int and 100<=d['ct']<1000000000,'Invalid CT')
  inner=['lxc-attach','-n',str(d['ct']),'--']
 require(args or inner,'Expected SSH or CT transport')
 inner+=['bash','-euc','set -o pipefail;umask 077;'+s]
 return cmd(*(args+[shlex.join(inner)] if args else inner),stdin=stream,input=data,stdout=sp.PIPE,timeout=180).stdout
def ip(v):return ia.IPv4Address(v)
net=ia.IPv4Network(cfg['network'])
addresses=[ip(cfg[k]['ip']) for k in roles]+[ip(cfg[k]) for k in ('vip','router')]
lo,hi=map(ip,(cfg['start'],cfg['end']))
require(len(set(addresses))==5 and lo<=hi and all(x in net and x not in (net.network_address,net.broadcast_address) for x in addresses[:2]+addresses[3:]+[lo,hi]) and not any(lo<=x<=hi for x in addresses),'Invalid network or DHCP collision')
require(re.fullmatch(r'[a-zA-Z0-9][a-zA-Z0-9.-]{0,200}',cfg['domain']),'Invalid DNS domain')
for v in cfg['upstreams']:ip(v);require(ip(v) not in addresses[:2]+[addresses[3]],'Recursive DNS')
require(cfg['upstreams'],'Missing upstream')
def dns_records():
 labels=[cfg.get('service_hostname','dns-01'),cfg['primary']['hostname'],cfg['secondary']['hostname']]
 domain=cfg['domain'].lower()
 for label in labels+domain.split('.'):
  require(isinstance(label,str) and re.fullmatch('[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?',label),'Use short DNS labels without dots or underscores')
 require(len({s.lower() for s in labels+[cfg['witness']['hostname']]})==4,'Service and member names must differ')
 records=[]
 for addr,label in zip([cfg['vip'],cfg['primary']['ip'],cfg['secondary']['ip']],labels):
  short=label.lower()
  fqdn=short+'.'+domain
  require(len(fqdn)<=253 and fqdn not in ('pi.hole','localhost.localdomain') and short!='localhost' and not short.isdigit(),'Invalid or reserved DNS name')
  records.append(f'{addr} {fqdn} {short}')
 return records

def merge_hosts(settings,records):
 dns=settings.get('dns',{})
 names={s for row in records for s in row.split()[1:]}
 ips={row.split()[0] for row in records}
 lines=[]
 for row in dns.get('hosts',[]):
  parts=row.partition('#')[0].lower().split()
  if ' '.join(parts) in records:continue
  require(not parts or (parts[0] not in ips and names.isdisjoint(parts[1:])),'Resolve overlapping dns.hosts entry in seed')
  lines.append(row)
 for row in dns.get('cnameRecords',[]):
  require(row.split(',')[0].strip().lower().rstrip('.') not in names,'Conflicting CNAME in seed')
 for row in settings.get('dhcp',{}).get('hosts',[]):
  require((ips|names).isdisjoint(s.strip().lower().rstrip('.') for s in row.split(',')),'Conflicting DHCP reservation in seed')
 return lines+records

if action=='init' and sys.stdin.isatty():
 require(not (P(inv).parent/cfg['snapshot']).exists(),'Seed already exists')
 def ask(prompt,default):
  return input(f'{prompt} [{default}]: ').strip() or default
 cfg['service_hostname']=ask('Virtual service hostname (floating IP)',cfg.get('service_hostname','dns-01'))
 for role in roles[:2]:
  cfg[role]['hostname']=ask(role.title()+' server hostname (hostname -s)',cfg[role]['hostname'])
 dns_records()
 with tempfile.NamedTemporaryFile(mode='w',dir=P(inv).parent,delete=False) as tmp:
  json.dump(cfg,tmp,indent=2)
  tmp.write('\n')
 os.replace(tmp.name,inv)
records=dns_records()
base='/var/lib/pihole-ha'
ack=cfg.pop('activation',None)
identity=hashlib.sha256(json.dumps(cfg,sort_keys=True).encode()).hexdigest()
require(len({cfg[r]['hostname'] for r in roles})==3,'Use distinct short hostnames')
if action=='init':
 import sqlite3
 source=P(inv).parent/cfg['snapshot']
 source.mkdir(mode=0o700,exist_ok=False)
 with sqlite3.connect(source/'gravity.db') as db:
  db.executescript(P('gravity.db.sql').read_text())
  db.execute("insert into domainlist(type,domain) values(1,'blocked.ha.test')")
 (source/'dhcp.leases').write_text('')
 (source/'pihole.toml').write_text('[dhcp]\nleaseTime="1h"\n')
 print('Created a new seed with one test deny entry. No hosts contacted.')
 sys.exit()
for r in roles:
 d=cfg[r]
 for key in ('interface','hostname'):require(re.fullmatch(r'[a-zA-Z0-9][a-zA-Z0-9_.-]{0,62}',d[key]),'Invalid node identity')
 check=f"""test "$(id -u)" = 0;test "$(hostname -s)" = '{d['hostname']}'
 ip -4 -o addr show dev {d['interface']}|grep -Fq ' {d['ip']}/'
 test "$(dpkg --print-architecture)" = amd64
 . /etc/os-release;test "$ID" = debian; test "$VERSION_ID" = 13
 command -v openssl >/dev/null; command -v python3 >/dev/null
 test "$(stat -c %a /etc)" = 755
 test ! -e /run/pihole-FTL.pid || test -e {base}/deployment
 if [ -e {base} ];then cat {base}/deployment;else
 for f in /etc/systemd/system/pha-witness-check.service /etc/systemd/system/pha-quorum.service /etc/systemd/system/pha-owner.service;do test ! -e "$f";done
 test -z "$(ss -Hlnt 'sport = :2379 or sport = :2380')"
 """
 if r!='witness':
  check+='''for tool in jq curl dig arping nft;do command -v "$tool" >/dev/null;done
 nft list tables >/dev/null
 for f in /etc/pihole /etc/pihole-ha /etc/ftl-ha /var/www/html/admin /usr/local/bin/pihole-ha /etc/systemd/system/pha-ftl.service /etc/systemd/system/pha-monitor.service /etc/systemd/system/pha-display.service;do test ! -e "$f";done
 if nft list table netdev pihole_ha >/dev/null 2>&1;then exit 1;fi
 if command -v pihole-FTL >/dev/null;then exit 1;fi
 test -z "$(ss -Hlunt 'sport = :67 or sport = :443 or sport = :53'|grep -v '127.0.0.' || true)"
 '''
 d['state']=remote(r,check+'echo clean;fi').decode().strip()
 require(d['state'] in ('clean',identity),'Existing installation does not match inventory')
 print(r,d['hostname'],'fresh' if d['state']=='clean' else 'installed',flush=True)
fresh=all(cfg[r]['state']=='clean' for r in roles)
require(fresh or all(cfg[r]['state']==identity for r in roles),'Partial installation. Inspect all three members.')
if action=='check':sys.exit()
def health():
 for r in roles:remote(r,'cd '+base+';./ctl endpoint health 2>&1;bash audit.sh')
 for r in roles[:2]:print(remote(r,'pihole-ha doctor').decode().strip())
def install():
 today=dt.datetime.now(dt.timezone.utc).date()
 try:end=today.replace(year=today.year+20)
 except ValueError:end=today.replace(year=today.year+20,day=28)
 days=(end-today).days
 cmd('openssl','req','-new','-x509','-newkey','ec','-pkeyopt','ec_paramgen_curve:P-256','-nodes','-days',str(days+1),'-subj','/CN=HA private quorum','-addext','keyUsage=critical,keyCertSign,cRLSign','-keyout','ca.key','-out','ca.crt',stderr=sp.DEVNULL)
 P('password').write_text(secrets.token_hex(26))
 for r in roles:
  d=cfg[r]
  csr=remote(r,f'mkdir -m700 {base};cd {base};openssl req -new -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -subj /CN={r} -keyout key 2>/dev/null')
  P('ext').write_text('subjectAltName=IP:'+d['ip']+'\nkeyUsage=critical,digitalSignature\nextendedKeyUsage=serverAuth,clientAuth\n')
  cmd('openssl','x509','-req','-CA','ca.crt','-CAkey','ca.key','-days',str(days),'-extfile','ext','-out','peer.pem',input=csr,stderr=sp.DEVNULL)
  spec={k:cfg[k]['ip'] for k in roles}
  spec.update(role=r,interface=d['interface'],days=days,token=identity,**{k:cfg[k] for k in ('vip','domain','router','start','end','upstreams')})
  if r!='witness':spec.update(records=records,hosts=hosts)
  P('config.json').write_text(json.dumps(spec))
  files='config.json ca.crt peer.pem etcd etcdctl setup.sh audit.sh'
  if r=='witness':files+=' witness_check.py'
  if r!='witness':files+=' FTL-tls guard-tls web.tgz ha.lp ha-api.lp ha.js password owner.py monitor.py display.py verify.sh'
  with tempfile.TemporaryFile() as tmp:
   with tarfile.open(fileobj=tmp,mode='w') as t:
    for f in files.split():t.add(f)
    if r!='witness':
     for name in ('gravity.db','pihole.toml','dhcp.leases'):
      t.add(source/name,name)
   tmp.seek(0)
   print(remote(r,'cd '+base+';tar xf -;bash setup.sh',stream=tmp).decode()[-240:])
 for r in roles:remote(r,'systemctl enable --now pha-quorum')
 for r in roles:remote(r,'cd '+base+';for i in {1..25};do if ./ctl endpoint health >/dev/null 2>&1;then exit 0;fi;sleep 1;done;exit 1')
 for r in roles[:2]:
  crt=remote(r,'cat '+base+'/web.crt')
  remote(roles[1-roles.index(r)],'cd '+base+';cat >other.crt;cat web.crt other.crt >servers.pem',data=crt)
 for r in roles:remote(r,'cd '+base+';echo '+identity+' >deployment')
 print('Staged. No DHCP or DNS enabled.')
if action=='stage':
 if not fresh:sys.exit('Already staged. Use verify after activation.')
 source=P(inv).parent/cfg['snapshot']
 for name in ('pihole.toml','gravity.db','dhcp.leases'):
  f=source/name
  require(f.is_file() and not f.is_symlink(),'Missing regular snapshot file '+name)
 import sqlite3,tomllib
 with sqlite3.connect((source/'gravity.db').resolve().as_uri()+'?mode=ro&immutable=1',uri=True) as db:
  require(db.execute('pragma quick_check').fetchone()==('ok',),'Gravity integrity failure')
  db.execute('select count(*) from gravity')
 settings=tomllib.loads((source/'pihole.toml').read_text())
 hosts=merge_hosts(settings,records)
 for r in roles[:2]:
  merge_hosts({'dns':{'hosts':remote(r,'cat /etc/hosts').decode().splitlines()}},records)
 for line in settings.get('misc',{}).get('dnsmasq_lines',[]):
  require(not re.search(r'(dhcp-option|dhcp-range|host-record|ptr-record|addn-hosts|conf-dir|conf-file)',line,re.I),'Review conflicting custom DHCP or include directive in snapshot')
 require(not settings.get('dhcp',{}).get('ipv6',False),'DHCPv6 not supported')
 require(not (source/'gravity.db-wal').exists(),'Use a consistent SQLite backup')
 install()
 sys.exit()
require(not fresh,'Stage first')
if action=='activate':
 require(ack=='previous-dhcp-fenced','Confirm old DHCP and VIP are fenced in inventory before activation')
 source=P(inv).parent/cfg['snapshot']
 raw=(source/'dhcp.leases').read_text()
 seen=set()
 for row in raw.splitlines():
  expires,mac,addr,name,client=row.split()
  require(int(expires)>=0 and ip(addr) in net and ip(addr) not in addresses and addr not in seen and re.fullmatch(r'(?:[0-9a-fA-F]{2}:){5}[0-9a-fA-F]{2}',mac),'Unsafe lease')
  seen.add(addr)
 require(len(raw.encode())<500000,'Lease snapshot too large')
 remote('primary','cd '+base+';test ! -e activated;./ctl get journal -w json|python3 -c "import json,sys;sys.exit(bool(json.load(sys.stdin).get(\x27kvs\x27)))"')
 for r in roles[:2]:
  require(not remote(r,"ip -o -4 addr |grep -F ' "+cfg['vip']+"/' || true"),'VIP present')
 remote('primary','cd '+base+';cat >dhcp.leases',data=raw.encode())
 remote('primary',"""cd /var/lib/pihole-ha
 python3 - <<'PY'
import subprocess,json
from pathlib import Path
v=json.dumps(dict(raw=Path('dhcp.leases').read_text(),slot=-1))
subprocess.run(['./ctl','put','journal'],input=v.encode(),check=True)
PY""")
 for r in roles[:2]:
  remote(r,'cd '+base+';touch activated;systemctl enable --now pha-monitor pha-owner pha-display')
 remote('witness','systemctl enable --now pha-witness-check')
 import time
 for i in range(35):
  if any(remote(r,"ip -o -4 addr|grep -F ' "+cfg['vip']+"/32' || true") for r in roles[:2]):break
  time.sleep(1)
 time.sleep(3)
health()
active=[r for r in roles[:2] if remote(r,"ip -o -4 addr|grep -F ' "+cfg['vip']+"/32' || true")]
require(len(active)==1,'Expected exactly one owner')
print(remote(active[0],'cd '+base+';bash verify.sh').decode())
