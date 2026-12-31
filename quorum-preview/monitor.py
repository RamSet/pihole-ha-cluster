from pathlib import Path
import subprocess as sp,os,time,sys,json,datetime
os.chdir('/var/lib/pihole-ha')
cfg=json.loads(Path('config.json').read_text())
r=cfg['role']
path=Path('/run/pihole-ha/status.json')
def call(*args):
 return sp.check_output(args,timeout=4,text=True,stderr=sp.DEVNULL)
def check():
 try:
  owner=call('./ctl','get','owner','--print-value-only').strip().split('-')[0]
 except (sp.SubprocessError,OSError):owner=''
 vip=cfg['vip']+'/32' in call('ip','-4','addr','show',cfg['interface'])
 dns=bool(call('ss','-Hlun','sport = :53'))
 dhcp=bool(call('ss','-Hlun','sport = :67'))
 active=owner==r
 valid=owner in ('primary','secondary')
 ready=valid and dns==dhcp==vip==active and sp.run(['systemctl','is-active','--quiet','pha-owner']).returncode==0
 return dict(ready=ready,quorum=valid,timestamp=datetime.datetime.now(datetime.timezone.utc).isoformat(),dns=dns,dhcp_master=cfg.get(owner,''),node=dict(role=('active' if active else 'standby') if ready else 'transition',vip=cfg['vip'],ip=cfg[r],vip_held=vip,dhcp_active=dhcp))
"""Read-only lease comparison. Never put lease contents in logs or output."""
import base64,ipaddress,json,subprocess,time
from pathlib import Path
def read_at(endpoint,revision=None):
 args=['./etcdctl','--endpoints='+endpoint,'--cert=peer.pem','--key=peer.pem','--cacert=ca.crt','--command-timeout=2s','get','journal','-w','json']
 if revision is not None:args+=['--consistency=s','--rev='+str(revision)]
 result=json.loads(subprocess.check_output(args,stderr=subprocess.DEVNULL,timeout=3))
 h=result['header']
 row,=result['kvs']
 return int(h['cluster_id']),int(h['member_id']),int(h['revision']),int(row['mod_revision']),base64.b64decode(row['value'],validate=True)
def compare_journal(config,read=read_at):
 roles=('primary','secondary','witness')
 eps={k:'https://'+str(ipaddress.IPv4Address(config[k]))+':2379' for k in roles}
 s=dict(ok=False,heads={},attempts=0)
 try:
  anchor=read(eps[config['role']])
  rev=anchor[2]
  s.update(revision=rev,modified=anchor[3])
  if not 0<anchor[3]<=rev:raise ValueError()
  rows=json.loads(anchor[4])['raw'].splitlines()
  s['leases']=len(rows)
  members=set()
  for role in roles:
   for attempt in range(3):
    s['attempts']+=1
    try:
     value=read(eps[role],rev)
     s['heads'][role]=value[2]
     if value[2]>=rev:break
    except (subprocess.SubprocessError,OSError):
     if attempt==2:raise
    if attempt<2:time.sleep(.15)
   if value[2]<rev:raise TimeoutError()
   if value[0]!=anchor[0] or value[1] in members or (role==config['role'] and value[1]!=anchor[1]):
    return dict(s,reason='identity')
   members.add(value[1])
   if value[3:]!=anchor[3:]:return dict(s,reason='mismatch',member=role)
  return dict(s,ok=True,members=len(members))
 except Exception as err:return dict(s,reason='unverified',error=type(err).__name__)


if sys.argv[1]=='replicas':
 result=compare_journal(cfg)
 print(json.dumps(result))
 sys.exit(0 if result['ok'] else 1)
if sys.argv[1]=='doctor':
 d=check()
 print(json.dumps(d))
 sys.exit(0 if d['ready'] and path.exists() and time.time()-path.stat().st_mtime<7 else 1)
path.parent.mkdir(mode=0o755,exist_ok=True)
while True:
 tmp=path.with_suffix('.tmp')
 tmp.write_text(json.dumps(check()))
 tmp.chmod(0o644)
 tmp.replace(path)
 time.sleep(1)
