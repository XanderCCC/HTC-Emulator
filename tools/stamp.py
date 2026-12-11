#!/usr/bin/env python3
"""Stamp index.html with a content hash so browsers and GitHub Pages' cache
never mix old and new files. Run before each commit: python3 tools/stamp.py"""
import hashlib, json, pathlib, re

root = pathlib.Path(__file__).resolve().parent.parent
files = sorted((root / 'js').glob('*.js')) + [root / 'css' / 'style.css']
v = hashlib.sha1(b''.join(f.read_bytes() for f in files)).hexdigest()[:10]
imports = {f'./js/{f.name}': f'./js/{f.name}?v={v}' for f in files if f.suffix == '.js'}
block = '<script type="importmap">\n' + json.dumps({'imports': imports}, indent=1) + '\n</script>'
html = (root / 'index.html').read_text()
html = re.sub(r'<script type="importmap">.*?</script>\n?', '', html, flags=re.S)
html = re.sub(r'href="css/style\.css(\?v=\w+)?"', f'href="css/style.css?v={v}"', html)
html = re.sub(r'<script type="module" src="js/app\.js(\?v=\w+)?"></script>',
              block + f'\n<script type="module" src="js/app.js?v={v}"></script>', html)
(root / 'index.html').write_text(html)
print('stamped', v)
