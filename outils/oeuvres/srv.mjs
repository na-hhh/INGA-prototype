import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
const root = path.dirname(new URL(import.meta.url).pathname);
http.createServer((q, r) => {
  const u = new URL(q.url, 'http://x');
  if (q.method === 'POST') { const name = u.searchParams.get('n'); const out = path.join(root, 'out', name); fs.mkdirSync(path.dirname(out), { recursive: true }); const ch = []; q.on('data', (c) => ch.push(c)); q.on('end', () => { fs.writeFileSync(out, Buffer.concat(ch)); r.end('ok'); }); return; }
  const f = path.join(root, decodeURIComponent(u.pathname)); if (!fs.existsSync(f)) { r.statusCode = 404; return r.end(); }
  const ext = path.extname(f); r.setHeader('content-type', ext === '.html' ? 'text/html' : ext === '.js' ? 'text/javascript' : ext === '.png' ? 'image/png' : 'image/jpeg'); fs.createReadStream(f).pipe(r);
}).listen(5199);
