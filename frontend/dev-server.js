const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;

// Load optional frontend/.env values without external dependencies
function loadEnvFile() {
    const envPath = path.join(ROOT, '.env');
    if (!fs.existsSync(envPath)) return {};
    const parsed = {};
    const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
    for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line || line.startsWith('#')) continue;
        const eqIdx = line.indexOf('=');
        if (eqIdx === -1) continue;
        const key = line.slice(0, eqIdx).trim();
        let val = line.slice(eqIdx + 1).trim();
        if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
            val = val.slice(1, -1);
        }
        parsed[key] = val;
    }
    return parsed;
}

const fileEnv = loadEnvFile();
const PORT = Number(process.env.PORT || fileEnv.PORT || 5173);
const BACKEND_URL = process.env.BACKEND_URL || process.env.VITE_BACKEND_URL || fileEnv.BACKEND_URL || fileEnv.VITE_BACKEND_URL || '';

const MIME_TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.mjs': 'application/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon',
    '.webp': 'image/webp',
    '.woff2': 'font/woff2'
};

const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = decodeURIComponent(reqUrl.pathname);

    if (pathname === '/env-config.js') {
        res.writeHead(200, {
            'Content-Type': 'application/javascript; charset=utf-8',
            'Cache-Control': 'no-store'
        });
        const config = BACKEND_URL ? { BACKEND_URL } : {};
        res.end(`window.__CANDY_CONFIG__ = ${JSON.stringify(config)};`);
        return;
    }

    const safeRelPath = path.normalize(pathname === '/' ? '/index.html' : pathname).replace(/^(\.\.[/\\])+/, '');
    let targetPath = path.join(ROOT, safeRelPath);

    if (!targetPath.startsWith(ROOT)) {
        res.writeHead(403, { 'Content-Type': 'text/plain' });
        res.end('Forbidden');
        return;
    }

    if (fs.existsSync(targetPath) && fs.statSync(targetPath).isDirectory()) {
        targetPath = path.join(targetPath, 'index.html');
    }

    if (!fs.existsSync(targetPath)) {
        // SPA fallback for routes without file extension
        if (!path.extname(pathname)) {
            targetPath = path.join(ROOT, 'index.html');
        } else {
            res.writeHead(404, { 'Content-Type': 'text/plain' });
            res.end('Not found');
            return;
        }
    }

    const ext = path.extname(targetPath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    const isBinaryAsset = ['.png', '.jpg', '.jpeg', '.svg', '.ico', '.webp', '.woff2'].includes(ext);

    res.writeHead(200, {
        'Content-Type': contentType,
        'Cache-Control': isBinaryAsset ? 'public, max-age=300' : 'no-cache',
        'X-Content-Type-Options': 'nosniff'
    });
    fs.createReadStream(targetPath).pipe(res);
});

server.listen(PORT, '0.0.0.0', () => {
    console.log(`Candy Chat Frontend running at http://localhost:${PORT}`);
});
