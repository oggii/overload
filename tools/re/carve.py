"""Inspect an installer without running it: find embedded 7z archives and marker strings, carve the largest 7z out.
usage: python -I carve.py <installer.exe> <outdir>"""
import sys, os, mmap

src, outdir = sys.argv[1], sys.argv[2]
os.makedirs(outdir, exist_ok=True)
with open(src, 'rb') as f:
    mm = mmap.mmap(f.fileno(), 0, access=mmap.ACCESS_READ)
    size = mm.size()
    for marker in [b'Nullsoft', b'NSIS', b'electron', b'Electron', b'app.asar', b'tauri', b'Tauri', b'Overwolf', b'Squirrel', b'Inno Setup', b'WebView2', b'app-64.7z', b'.wxs', b'MSI']:
        print(marker.decode(), mm.find(marker))
    sig = b'7z\xbc\xaf\x27\x1c'
    offs = []
    i = mm.find(sig)
    while i != -1:
        offs.append(i)
        i = mm.find(sig, i + 1)
    print('7z signatures at', offs[:20], 'file size', size)
    for n, off in enumerate(offs[:6]):
        # 7z start header: sig(6) ver(2) crc(4) nextHeaderOffset(8) nextHeaderSize(8) nextHeaderCRC(4)
        nho = int.from_bytes(mm[off + 12:off + 20], 'little')
        nhs = int.from_bytes(mm[off + 20:off + 28], 'little')
        total = 32 + nho + nhs
        print(n, 'offset', off, 'declared size', total, 'fits', off + total <= size)
        if 1_000_000 < total and off + total <= size:
            out = os.path.join(outdir, f'embedded-{n}.7z')
            with open(out, 'wb') as o:
                o.write(mm[off:off + total])
            print('wrote', out)
