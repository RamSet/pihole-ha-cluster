"""Publish a short-lived standby observation, independent of DHCP ownership."""
from datetime import datetime, timezone
import json
from pathlib import Path
import subprocess
import time

STATUS = Path('/run/pihole-ha/status.json')
OUTPUT = STATUS.with_name('peer.json')


def fresh(timestamp, now, limit):
    return -2 <= now - datetime.fromisoformat(timestamp).timestamp() < limit


def ctl(*args):
    return subprocess.check_output(['./ctl', *args], timeout=6, text=True,
                                   stderr=subprocess.DEVNULL).strip()


def replicas():
    data = subprocess.check_output(['python3', '-I', 'monitor.py', 'replicas'],
                                   timeout=12, stderr=subprocess.DEVNULL)
    result = json.loads(data)
    return result.get('ok') is True and result.get('members') == 3


def witnessed(owner):
    report = json.loads(ctl('get', 'dashboard/witness', '--print-value-only'))
    local = json.loads(ctl('get', 'owner', '-w', 'json'))
    row, = local['kvs']
    return (report['owner'] == owner and report['revision'] == int(row['mod_revision'])
            and -2 <= time.time() - report['timestamp'] < 45)


def sample(config):
    role = config['role']
    other = 'secondary' if role == 'primary' else 'primary'
    local = json.loads(STATUS.read_text())
    node = local['node']
    if not fresh(local['timestamp'], time.time(), 7) or node['ip'] != config[role]:
        return 'stale local status'
    if local['dhcp_master'] == config[other]:
        # Never publish the lease data or expose the ownership key to the UI.
        ok = (local['ready'] is True and local['quorum'] is True and
              node['role'] == 'standby' and not node['vip_held'] and
              not node['dhcp_active'] and not local['dns'])
        ctl('put', 'dashboard/' + role, json.dumps({
            'timestamp': local['timestamp'], 'owner': config[other], 'ready': ok}))
        return 'healthy' if ok else 'local standby not ready'
    if not (local['ready'] and local['quorum'] and node['role'] == 'active'
            and local['dhcp_master'] == config[role]):
        return 'local ownership unconfirmed'
    peer = json.loads(ctl('get', 'dashboard/' + other, '--print-value-only'))
    stamp = datetime.fromisoformat(peer['timestamp']).astimezone(timezone.utc).isoformat()
    if peer['owner'] != config[role] or not fresh(stamp, time.time(), 50):
        return 'standby observation expired'
    if not witnessed(config[role]):
        return 'witness confirmation expired'
    ready = peer['ready'] is True and replicas()
    report = dict(owner=config[role], ip=config[other], timestamp=stamp,
                  current=True, ready=ready)
    tmp = OUTPUT.with_suffix('.tmp')
    tmp.write_text(json.dumps(report))
    tmp.chmod(0o644)
    tmp.replace(OUTPUT)
    return 'healthy' if ready else 'standby or lease journal check failed'


def main():
    config = json.loads(Path('config.json').read_text())
    since = None
    notified = False
    while True:
        try:
            status = sample(config)
        except (OSError, ValueError, TypeError, KeyError, subprocess.SubprocessError):
            status = 'HA status unavailable'
        if status == 'healthy':
            if notified:
                print('HA dashboard checks recovered', flush=True)
            since, notified = None, False
        elif since is None:
            since = time.monotonic()
        elif not notified and time.monotonic() - since >= 300:
            print('<4>HA dashboard: ' + status, flush=True)
            notified = True
        time.sleep(15)


if __name__ == '__main__':
    main()
