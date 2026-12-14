# -*- coding: utf-8 -*-
"""Write the ER diagram page from the same definitions as the data dictionary and the migrations.
   python3 -B scripts/data-dictionary/er.py scripts/data-dictionary docs/er-diagram.html"""
import json
import os
import sys

sys.dont_write_bytecode = True
HERE = sys.argv[1]
sys.path.insert(0, HERE)
import tables as D  # noqa: E402
from common import FT, describe, footer_of, full, rls_on  # noqa: E402

data = {'tables': []}
for t in D.LIVE:
    foot = {f['name'] for f in footer_of(t)}
    cols = []
    for f in t['header'] + t['body'] + footer_of(t):
        cols.append({'name': f['name'], 'type': f['type'], 'size': f['size'] if f['type'] in ('numeric', 'char') else '',
                     'key': f['key'], 'null': f['null'], 'desc': describe(f),
                     'ref': f['ref'] if f['ref'] and f['name'] not in FT else None, 'footer': f['name'] in foot})
    data['tables'].append({'id': full(t), 'schema': t['schema'], 'name': t['name'], 'desc': t['desc'], 'status': t['status'],
                           'footer': t['footer'], 'rls': rls_on(t), 'cols': cols})

with open(os.path.join(HERE, 'er-template.html'), encoding='utf-8') as fh:
    page = fh.read()
blob = json.dumps(data, ensure_ascii=False, separators=(',', ':')).replace('</', '<\\/')
page = page.replace('/*DATA*/null', blob)
with open(sys.argv[2], 'w', encoding='utf-8') as fh:
    fh.write(page)
print('wrote', sys.argv[2], len(data['tables']), 'tables', len(page) // 1024, 'KB')
