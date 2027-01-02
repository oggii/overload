(async () => {
  const out = {};
  try { const r = await fetch('/download?from=premium', { redirect: 'follow' }); out.status = r.status; out.url = r.url; out.type = r.headers.get('content-type'); out.len = r.headers.get('content-length'); out.disp = r.headers.get('content-disposition'); const t = out.type && out.type.includes('text') ? await r.text() : ''; out.links = [...t.matchAll(/https?:\/\/[^"'\\ ]+\.(?:exe|msi|dmg|zip|yml)[^"'\\ ]*/g)].map((m) => m[0]).slice(0, 10); out.head = t.slice(0, 300); } catch (e) { out.err = String(e); }
  return JSON.stringify(out);
})()
