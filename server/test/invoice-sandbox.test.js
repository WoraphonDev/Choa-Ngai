/* FIX-29: Chromium makes the invoice PDFs with its sandbox on. In the image it stopped with "No usable sandbox!": the
   sandbox makes namespaces, and Docker's default seccomp profile refuses that, so no invoice could be made at all. The
   back office container now runs under Docker's default profile plus one rule (deploy/seccomp-chromium.json). What only
   a container can show (the PDF is made, the renderer is sandboxed) is checked by scripts/check-invoice-sandbox.mjs;
   this file keeps the pieces that make it work from being taken away or widened. */
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { describe, it } from 'node:test';

const root = new URL('../../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');
const walk = (dir) => readdirSync(new URL(dir, root)).flatMap((f) => (statSync(new URL(`${dir}/${f}`, root)).isDirectory() ? walk(`${dir}/${f}`) : [`${dir}/${f}`]));
const noComments = (s) => s.split('\n').filter((l) => !/^\s*(#|\/\/|\*|\/\*)/.test(l)).join('\n');
/* one service's block of the compose file: from its name to the next service */
const service = (name) => { const s = read('deploy/docker-compose.yml'), a = s.indexOf(`\n  ${name}:\n`); return s.slice(a, s.indexOf('\n\n', a)); };

describe('FIX-29 · the invoice PDF and Chromium\'s sandbox', () => {
  it('nothing turns the sandbox off: not the code, not the image, not the deployment', () => {
    const files = [...walk('server').filter((f) => f.endsWith('.js') && !f.includes('/test/')), 'Dockerfile', 'deploy/docker-compose.yml', 'deploy/docker-compose.local.yml', 'deploy/.env.example'];
    for (const f of files) assert.doesNotMatch(noComments(read(f)), /--no-sandbox|--disable-setuid-sandbox|--disable-seccomp-filter-sandbox|--disable-namespace-sandbox|--no-zygote/, f);
  });

  it('the image runs as a user that is not root, has no setuid sandbox helper, and carries the check script', () => {
    const docker = noComments(read('Dockerfile'));
    assert.match(docker, /apt-get install[^\n]*\bchromium\b/);
    assert.doesNotMatch(docker, /chromium-sandbox/);
    assert.match(docker, /^USER node$/m);
    assert.match(docker, /COPY --from=build \/app\/scripts\/check-invoice-sandbox\.mjs/);
  });

  it('only the back office container gets the profile, and no container gets more than that', () => {
    assert.match(noComments(service('admin')), /security_opt:\n\s+- seccomp=\.\/seccomp-chromium\.json\n/);
    assert.doesNotMatch(noComments(service('api')), /security_opt|seccomp/);
    for (const f of ['deploy/docker-compose.yml', 'deploy/docker-compose.local.yml'])
      assert.doesNotMatch(noComments(read(f)), /seccomp[=:]unconfined|privileged:\s*true|SYS_ADMIN|apparmor[=:]unconfined/, f);
  });

  it('the profile is Docker\'s default plus one rule: clone and unshare, nothing else', () => {
    const profile = JSON.parse(read('deploy/seccomp-chromium.json'));
    assert.equal(profile.defaultAction, 'SCMP_ACT_ERRNO');   // what is not listed stays refused
    const ours = profile.syscalls.filter((r) => /FIX-29/.test(r.comment || ''));
    assert.equal(ours.length, 1);
    assert.deepEqual(ours[0].names, ['clone', 'unshare']);
    assert.equal(ours[0].action, 'SCMP_ACT_ALLOW');
    /* the rest is Docker's: 33 rules in docker-v29.5.2. A refreshed copy may differ; then change this number with it */
    assert.equal(profile.syscalls.length, 34);
    const open = profile.syscalls.filter((r) => r.action === 'SCMP_ACT_ALLOW' && !r.includes && !r.args).flatMap((r) => r.names);
    for (const n of ['mount', 'setns', 'bpf', 'ptrace', 'kexec_load', 'init_module', 'pivot_root'])
      assert.ok(!open.includes(n), `${n} must stay behind a capability`);
    /* clone3 still answers "not there" (glibc then uses clone): Docker's own rule, which ours does not touch */
    assert.ok(profile.syscalls.some((r) => r.names.includes('clone3') && r.action === 'SCMP_ACT_ERRNO' && r.errnoRet === 38));
  });

  it('Chromium is started the way the check script expects', () => {
    const src = read('server/lib/invoice-pdf.js');
    assert.match(src, /'--headless=new'/);
    assert.match(src, /--print-to-pdf=/);
  });
});
