import base64, http.server, json, threading, ssl, time, sys, subprocess as sp
import urllib.request as req
from pathlib import Path
import secrets, contextlib, ipaddress
clock=lambda:time.clock_gettime(time.CLOCK_BOOTTIME)
def b(s):return base64.b64encode(s.encode()).decode()
def fromb(s):return base64.b64decode(s).decode()
import os
cfg=json.loads(Path('config.json').read_text())
role=cfg['role']
ip=cfg[role]
vip=cfg['vip']
iface=cfg['interface']
ctx=ssl.create_default_context(cafile='ca.crt')
ctx.load_cert_chain('peer.pem')
def call(path,data,timeout=.75):
 url='https://'+ip+':2379/v3/'+path
 with req.urlopen(req.Request(url,json.dumps(data).encode(),{'Content-Type':'application/json'}),context=ctx,timeout=timeout) as r:
  return json.loads(r.readline())
def get(k):
 data=call('kv/range',{'key':b(k)})
 row=data.get('kvs',[{}])[0]
 return fromb(row.get('value','')),row.get('mod_revision','0')
def put(k,v,lease=None):
 d=dict(key=b(k),value=b(v))
 if lease:d['lease']=lease
 return dict(request_put=d)
def compare(k,target,v):
 return dict(key=b(k),target=target,result='EQUAL',**{{'MOD':'mod_revision','VALUE':'value','CREATE':'create_revision'}[target]:v})
def txn(checks,writes):
 return call('kv/txn',dict(compare=checks,success=writes)).get('succeeded',False)
def acquire(role):
 started=clock()
 lease=call("lease/grant",{"TTL":12})['ID']
 owner=role+'-'+secrets.token_hex(16)
 if not txn([compare('owner','CREATE','0')],[put('owner',owner,lease)]):
  raise RuntimeError('already owned')
 state,rev=get('journal')
 match,epoch=get('owner')
 assert match==owner and clock()-started<2
 snap=json.loads(state) if state else {'raw':''}
 return dict(lease=lease,owner=owner,epoch=epoch,rev=rev,slot=snap.get('slot',-1),sequence=0,deadline=started+4),snap['raw']
import os
draining=threading.Event()
park=Path('/run/pha-drain')
def gate(until=0,dns_only=False,arp=True):
 # Absolute cutoff prevents delayed userspace from installing a fresh relative timer after thaw.
 rules='add table netdev pihole_ha\ndelete table netdev pihole_ha\nadd table netdev pihole_ha\n'
 rules+='add chain netdev pihole_ha gate { type filter hook egress device "'+iface+'" priority 0; policy accept; }\n'
 allow=[]
 if until:
  rules+='add set netdev pihole_ha permit { type ifname; flags timeout; }\nadd element netdev pihole_ha permit { "'+iface+'" timeout 4s }\n'
  allow.append('oifname @permit meta time < "'+time.strftime('%Y-%m-%d %H:%M:%S',time.gmtime(until))+'"')
 if dns_only:
  rules=rules.replace('timeout 4s','timeout 9s')
  rules+='add chain netdev pihole_ha rx { type filter hook ingress device "'+iface+'" priority -10; policy accept; }\nadd rule netdev pihole_ha rx udp dport {67,547} drop\n'
  base=allow.pop()
  allow=[base+' udp sport 53',base+' tcp sport 53']
  if arp:allow.append(base+' arp saddr ip '+vip)
 rules+=''.join('add rule netdev pihole_ha gate '+x+' accept\n' for x in allow)
 rules+='add rule netdev pihole_ha gate udp sport {53,67,547} drop\nadd rule netdev pihole_ha gate tcp sport {53,443} drop\nadd rule netdev pihole_ha gate ip saddr '+vip+' drop\nadd rule netdev pihole_ha gate arp saddr ip '+vip+' drop\n'
 sp.run(['nft','-f','-'],input=rules,text=True,env={**os.environ,'TZ':'UTC'},check=True)
def fence():
 gate()
 Path('/run/pha-grant').unlink(missing_ok=True)
 sp.run(['ip','addr','del',vip+'/32','dev',iface],stderr=sp.DEVNULL)
 sp.run(['systemctl','stop','--no-block','pha-ftl'])
def heartbeat():
 while not draining.is_set():
  now=clock()
  if now>=state['deadline']:
   print('local grant expired',flush=True)
   fence()
   return
  try:
   wall=time.time()
   answer=call('lease/keepalive',{'ID':state['lease']})['result']
   if int(answer['TTL'])>=8 and get('owner')[0]==state['owner'] and clock()<state['deadline']:
    gate(wall+5)
    state['deadline']=now+4
  except Exception:pass
  time.sleep(.55)
restart_epoch=threading.Event()
def commit(raw,epoch,seq):
 if draining.is_set():return False
 if epoch==state['epoch'] and seq<=state['sequence']:
  restart_epoch.set()
  print('sequence regression, fencing before new epoch',flush=True)
  return False
 if epoch!=state['epoch'] or seq<=state['sequence'] or clock()>=state['deadline']:return False
 seen=set()
 for line in raw.splitlines():
  exp,mac,ip,host,client=line.split()
  assert ipaddress.IPv4Address(ip) and ip not in seen and int(exp)>=0
  seen.add(ip)
 slot=(state['slot']+1)%32
 payload=json.dumps(dict(slot=slot,epoch=epoch,owner=state['owner'],seq=seq,raw=raw))
 key='history/'+str(slot)
 result=call('kv/txn',dict(compare=[compare('owner','VALUE',b(state['owner'])),compare('journal','MOD',state['rev'])],success=[put(key,payload),put('journal',payload)]))
 if not result.get('succeeded'):
  previous,rev=get('journal')
  if previous!=payload or get('owner')[0]!=state['owner']:return False
  state['rev']=rev
 else:state['rev']=result['header']['revision']
 state['slot']=slot
 state['sequence']=seq
 return clock()<state['deadline']
class API(http.server.BaseHTTPRequestHandler):
 def do_POST(self):
  code=503
  try:
   name=dict(self.connection.getpeercert()['subject'][0])['commonName']
   assert name=='ftl'+role and self.path=='/leases'
   n=int(self.headers['Content-Length'])
   assert 0<=n<=512*1024
   self.connection.settimeout(.5)
   data=self.rfile.read(n)
   assert len(data)==n
   code=204 if commit(data.decode(),self.headers['X-Epoch'],int(self.headers['X-Sequence'])) else 409
  except Exception as err:print('commit error',type(err).__name__,flush=True)
  self.send_response(code)
  self.end_headers()
def overlap(pump):
 draining.set()
 pump.join(1.5)
 if pump.is_alive() or clock()>=state['deadline'] or restart_epoch.is_set():return
 old=state['owner']
 end=time.time()+9
 limit=clock()+8
 gate(end,True)
 if not txn([compare('owner','VALUE',b(old))],
            [put('bridge',old,state['lease']),dict(request_delete_range=dict(key=b('owner')))]):return
 print('DNS only',flush=True)
 while clock()<limit:
  new=get('owner')[0]
  if new and new!=old and get('take')[0]==new:
   gate(end,True,False)
   if not txn([compare('owner','VALUE',b(new)),compare('bridge','VALUE',b(old))],
              [put('muted',new,state['lease'])]):return
   while clock()<limit:
    if get('live')[0]==new:
     time.sleep(.55)
     print('DNS transferred',flush=True)
     txn([compare('bridge','VALUE',b(old))],[dict(request_delete_range=dict(key=b('bridge')))])
     return
    time.sleep(.03)
   return
  time.sleep(.04)

def takeover():
 old=get('bridge')[0]
 if not old:return
 me=state['owner']
 if not txn([compare('owner','VALUE',b(me)),compare('bridge','VALUE',b(old))],
            [put('take',me,state['lease'])]):raise RuntimeError('transfer changed')
 end=clock()+14
 while clock()<min(end,state['deadline']):
  if get('muted')[0]==me or not get('bridge')[0]:return
  time.sleep(.03)
 raise RuntimeError('transfer timeout')

def run():
 global role,state
 role=sys.argv[1]
 assert role in ('primary','secondary')
 assert role==cfg['role']
 server=http.server.HTTPServer(('127.0.0.1',9447),API)
 ctx=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
 ctx.minimum_version=ssl.TLSVersion.TLSv1_3
 ctx.load_cert_chain('agent.pem')
 ctx.verify_mode=ssl.CERT_REQUIRED
 ctx.load_verify_locations('agent-trust.pem')
 server.socket=ctx.wrap_socket(server.socket,server_side=True)
 handback=False
 state,raw=acquire(role)
 print('acquired',role,state['epoch'],len(raw.splitlines()),flush=True)
 try:
  pump=threading.Thread(target=heartbeat,daemon=True)
  pump.start()
  threading.Thread(target=server.serve_forever,daemon=True).start()
  assert sp.run(['systemctl','is-active','--quiet','pha-ftl']).returncode==3
  import pwd
  user=pwd.getpwnam('pihole')
  path=Path('/etc/pihole/dhcp.leases')
  import tempfile
  with tempfile.NamedTemporaryFile(mode='w',dir=path.parent,delete=False) as t:
   t.write(raw)
   os.fchown(t.fileno(),user.pw_uid,user.pw_gid)
  os.replace(t.name,path)
  Path('/run/pha-grant').write_text('HA_EPOCH='+state['epoch']+'\n')
  sp.run(['systemctl','start','pha-ftl'],check=True)
  for _ in range(40):
   sockets=sp.check_output(['ss','-Hlun'],text=True)
   if ':53 ' in sockets and ':67 ' in sockets and sp.run(['dig','+time=1','+tries=1','+short','@127.0.0.1','pi.hole'],stdout=sp.DEVNULL).returncode==0:break
   time.sleep(.15)
  else:raise RuntimeError('FTL not ready')
  takeover()
  if clock()>=state['deadline'] or get('owner')[0]!=state['owner']:raise RuntimeError('No valid grant')
  sp.run(['ip','addr','add',vip+'/32','dev',iface],check=True)
  announce=sp.Popen(['arping','-U','-s',vip,'-I',iface,'-c','3',vip])
  time.sleep(.1)
  if announce.poll() not in (None,0):raise RuntimeError('announcement failed')
  if not txn([compare('owner','VALUE',b(state['owner']))],[put('live',state['owner'],state['lease'])]):raise RuntimeError('grant changed')
  announce.wait(timeout=5)
  stable=0
  stable_marker=''
  while clock()<state['deadline']:
   if restart_epoch.is_set():break
   if not all(tag in sp.check_output(['ss','-Hlun'],text=True) for tag in (':53 ',':67 ')):break
   if sp.run(['systemctl','is-active','--quiet','pha-ftl']).returncode:break
   if role=='primary' and park.exists():
    handback=True
    break
   if role=='secondary':
    try:
     marker,_=get('ready')
     if marker.startswith(state['owner']+'/') and marker!=stable_marker:
      stable+=1
      stable_marker=marker
     else:stable=0
    except Exception:stable=0
    if stable>=7:
     handback=True
     print('stable primary, relinquishing',flush=True)
     break
   time.sleep(1)

 finally:
  try:
   if handback:overlap(pump)
  finally:fence()
def supervise():
 global role
 role=sys.argv[1]
 assert role in ('primary','secondary') and role==cfg['role']
 fence()
 while True:
  try:
   if park.exists():
    time.sleep(.2)
    continue
   current,_=get('owner')
   if not current and get('journal')[0]:
    if role=='secondary':time.sleep(1.6)
    if not get('owner')[0]:
     p=sp.Popen([sys.executable,'-u',__file__,role,'serve'])
     p.wait()
     fence()
     sp.run(['systemctl','stop','pha-ftl'],check=True)
     # Wait out the ownership TTL. No early release on process failure.
   elif role=='primary' and current.startswith('secondary-'):
    journal,rev=get('journal')
    local=call('kv/range',dict(key=b('journal'),serializable=True))
    if journal and local['kvs'][0]['mod_revision']==rev and fromb(local['kvs'][0]['value'])==journal:
     txn([compare('owner','VALUE',b(current)),compare('journal','MOD',rev)],[put('ready',current+'/'+secrets.token_hex(8))])
  except Exception as e:print(type(e).__name__,flush=True)
  time.sleep(.45)
if __name__=='__main__':
 if len(sys.argv)>2:run()
 else:supervise()

