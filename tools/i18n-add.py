#!/usr/bin/env python3
"""Adds German texts to src/lib/de.ts: tools/i18n-add.py <file.json>  ({"English text": "Deutscher Text", ...}).
Keys that de.ts already has are skipped. Find the missing ones with: node tools/i18n-extract.mjs --list"""
import json, os, sys

path = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'src', 'lib', 'de.ts')
new = json.load(open(sys.argv[1], encoding='utf-8'))
s = open(path, encoding='utf-8').read()
end = s.index('\n};')  # the end of the DE object: the first line that is only "};"
added, skipped, lines = 0, 0, []
for en, de in new.items():
    key = json.dumps(en, ensure_ascii=False)
    if f'\n  {key}:' in s[:end] or f"\n  '{en}':" in s[:end]:
        skipped += 1
        continue
    lines.append(f'  {key}: {json.dumps(de, ensure_ascii=False)},')
    added += 1
if lines:
    s = s[:end] + '\n' + '\n'.join(lines) + s[end:]
    open(path, 'w', encoding='utf-8').write(s)
print('added', added, 'skipped', skipped)
