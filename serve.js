import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { exec } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = process.env.PORT || 3000;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.bcmap': 'application/octet-stream',
  '.gz': 'application/gzip',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.csv': 'text/csv; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8'
};

const server = http.createServer((req, res) => {
  let reqPath = decodeURI(req.url.split('?')[0]);
  if (reqPath === '/' || reqPath === '') {
    reqPath = '/index.html';
  }

  const filePath = path.join(__dirname, reqPath);

  // 安全检查防止目录穿越
  if (!filePath.startsWith(__dirname)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  fs.stat(filePath, (err, stats) => {
    if (err || !stats.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(`404 Not Found: ${reqPath}`);
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';

    res.writeHead(200, {
      'Content-Type': contentType,
      'Cache-Control': 'no-cache'
    });

    const stream = fs.createReadStream(filePath);
    stream.pipe(res);
  });
});

function startServer(port) {
  server.once('error', err => {
    if (err.code === 'EADDRINUSE') {
      console.warn(`⚠️ 端口 ${port} 已被占用，正在自动切换至端口 ${Number(port) + 1}...`);
      startServer(Number(port) + 1);
    } else {
      console.error('服务器启动失败:', err);
      process.exit(1);
    }
  });

  server.listen(port, () => {
    const entryUrl = `http://localhost:${port}/index.html`;
    console.log(`\n======================================================`);
    console.log(`🚀 UHPC 最紧密堆积三维可视化系统已成功启动!`);
    console.log(`📡 主程序入口:   ${entryUrl}`);
    console.log(`📋 研发看板入口: http://localhost:${port}/uhpc_todo_kanban.html`);
    console.log(`======================================================\n`);

    if (process.argv.includes('--open')) {
      if (process.platform === 'win32') {
        exec(`start "" "${entryUrl}"`);
      } else if (process.platform === 'darwin') {
        exec(`open "${entryUrl}"`);
      } else {
        exec(`xdg-open "${entryUrl}"`);
      }
    }
  });
}

startServer(PORT);
