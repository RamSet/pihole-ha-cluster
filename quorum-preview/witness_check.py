"""Read the owner from all three members without granting or renewing ownership."""
import base64
import ipaddress
import json
from pathlib import Path
import subprocess
import time


def read(ip):
    endpoint = 'https://' + str(ipaddress.IPv4Address(ip)) + ':2379'
    result = subprocess.check_output([
        './etcdctl', '--endpoints=' + endpoint, '--cert=peer.pem', '--key=peer.pem',
        '--cacert=ca.crt', '--command-timeout=2s', 'get', 'owner',
        '--consistency=s', '-w', 'json'], timeout=3, stderr=subprocess.DEVNULL)
    data = json.loads(result)
    row, = data['kvs']
    return (int(data['header']['cluster_id']), int(data['header']['member_id']),
            int(row['mod_revision']), base64.b64decode(row['value'], validate=True))


def observe(config):
    rows = [read(config[role]) for role in ('primary', 'secondary', 'witness')]
    cluster, _, rev, owner = rows[-1]
    role = owner.split(b'-', 1)[0].decode('ascii')
    if (role not in ('primary', 'secondary') or len({x[1] for x in rows}) != 3
            or any((x[0], x[2], x[3]) != (cluster, rev, owner) for x in rows)):
        raise ValueError('owner disagreement')
    return dict(owner=config[role], revision=rev, timestamp=time.time())


def main():
    config = json.loads(Path('config.json').read_text())
    if config['role'] != 'witness':
        raise SystemExit('Run on the witness only')
    while True:
        try:
            report = observe(config)
            subprocess.run(['./ctl', 'put', 'dashboard/witness', json.dumps(report)],
                           check=True, timeout=5, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        except (KeyError, TypeError, ValueError, OSError, subprocess.SubprocessError):
            print('<4>Could not confirm HA ownership from all members', flush=True)
        time.sleep(15)


if __name__ == '__main__':
    main()
