import subprocess
p='tools/workerdeploy.py'; w='tools/worker-deploy.proposed.yml'; v='.github/workflows/server-look.yml'
F=[(p,'if a[0] == "look": return look(exp, arg("--commit"), git, gh, cf)','if a[0] == "look": return deploy(exp, arg("--commit"), git, gh, cf, audit, approved)'),
(p,'    return 0 if fine else 2','    return 0'),
(p,'    return 0 if fine else 2','    return 0 if not R else 2'),
(p,'modules, R, facts = plan(exp, commit, git, gh, cf)\n    except Refuse','modules, R, facts = plan(exp, commit, git, gh)\n    except Refuse'),
(p,'modules, R, facts = plan(exp, commit, git, gh, cf)\n    except Refuse','modules, R, facts = plan(exp, commit, git, gh, cf); cf.upload(modules, {"annotations": {"workers/message": ""}})\n    except Refuse'),
(p,'"could not read production: " + type(e).__name__','"could not read production: " + str(e)'),
(w,'workerdeploy.py look --commit','workerdeploy.py deploy --commit'),
(p,'        if opens: R.append(','        if False: R.append('),
(p,'        if unclear: R.append(','        if False: R.append('),
(p,'elif st not in (401, 403): unclear.append(name)','elif st not in (401, 403, 404, 429, 500, 0): unclear.append(name)'),
(p,'if st == 200: opens.append(name)','if st == 200 and name != "file storage": opens.append(name)'),
(p,'"databases": "/d1/database", ',''),
(p,'            if n: opens.append("web addresses")','            if n: opens.append(n[0]["name"])'),
(p,'read_only=a[0] == "look"','read_only=False'),
(p,'if self.read_only and method != "GET"','if False'),
(p,'if e.code not in (401, 403): unclear.append("web addresses")','pass'),
(p,'NOT_THE_KEY = ("expectation-unverified",','NOT_THE_KEY = ("credential-too-broad", "expectation-unverified",'),
(v,'workerdeploy.py look','workerdeploy.py deploy'),
(v,'  workflow_dispatch:','  workflow_dispatch:\n  push:'),
(v,'secrets.CLOUDFLARE_LOOK_KEY','secrets.CLOUDFLARE_API_TOKEN'),
(v,"    if: github.ref == 'refs/heads/main'\n",''),
(v,'contents: read, checks','contents: write, checks')]
c=0
for f,a,b in F:
    o=open(f).read(); assert a in o,a; open(f,'w').write(o.replace(a,b,1))
    r=subprocess.run(['python3','-B','tests/workerdeploy_look.py'],capture_output=True,text=True); open(f,'w').write(o)
    n=[l for l in r.stdout.splitlines() if l.startswith('FAIL')]; c+=bool(n); print('CAUGHT' if n else 'MISSED '+a[:60]+r.stderr[-150:], n[0][5:80] if n else '')
print(c,'of',len(F))
