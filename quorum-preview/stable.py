"""Report stable release candidates for the preview baseline. No local changes."""
import json, re, urllib.request
installed=dict(FTL='v6.9.1',core='v6.7',web='v6.6.2')
base=dict(FTL='c7990ff1a8668670d64315e00875e6111fb554fa',core='f961c0b318cbfdb2e3e628e2f60c35952a915968',web='4680a252bcc1a7be4eb3de66069e8dac3eccc2f3')
def need(b,msg):
 if not b:raise ValueError(msg)

def version(t):
 need(re.fullmatch(r'v\d+\.\d+(?:\.\d+)?',t),'unexpected version')
 return tuple(map(int,(t[1:]+'.0').split('.')[:3]))
def get(url,limit=2000000):
 with urllib.request.urlopen(urllib.request.Request(url,headers={'User-Agent':'Private-HA-check'}),timeout=25) as r:
  need(r.url==url,'redirect')
  data=r.read(limit+1)
  need(0<len(data)<=limit,'size')
  return data

def latest():
 tags={}; ids={}
 for k,repo in [('FTL','FTL'),('core','pi-hole'),('web','web')]:
  api='https://api.github.com/repos/pi-hole/'+repo
  r=json.loads(get(api+'/releases/latest'))
  tag=r['tag_name']
  need(not r['draft'] and not r['prerelease'] and version(tag)>=version(installed[k]),'release channel')
  ref=json.loads(get(api+'/commits/'+tag))['sha']
  need(re.fullmatch('[0-9a-f]{40}',ref) and (tag!=installed[k] or ref==base[k]),'baseline changed')
  tags[k]=tag;ids[k]=ref
 return tags,ids

def plan(tags):
 if tags==installed:return 'current'
 if all(version(tags[k])[0]==version(installed[k])[0] and version(tags[k])>=version(installed[k]) for k in installed) and any(version(tags[k])>version(installed[k]) for k in installed):
  return 'test together'
 return 'manual review'

if __name__=='__main__':
 tags,refs=latest()
 print(json.dumps(dict(baseline=installed,stable=tags,commits=refs,action=plan(tags)),indent=2))
