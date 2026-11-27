import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { readHistory } from './nightscout.mjs';

const port = Number(process.env.PORT || 8788);
const hosts = [`127.0.0.1:${port}`, `localhost:${port}`];
const assets = new Map([
  ['/', ['index.html', 'text/html']],
  ['/style.css', ['style.css', 'text/css']],
  ['/app.mjs', ['app.mjs', 'text/javascript']],
  ['/analysis.mjs', ['analysis.mjs', 'text/javascript']],
  ['/trace.mjs', ['trace.mjs', 'text/javascript']],
]);

async function body(request) {
  let text = '';
  request.setEncoding('utf8');
  for await (const chunk of request) {
    text += chunk;
    if (text.length > 8_192) throw new Error('Request is too large.');
  }
  return JSON.parse(text);
}

const server = createServer(async (request, response) => {
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Referrer-Policy', 'no-referrer');
  response.setHeader('Content-Security-Policy', "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
  if (!hosts.includes(request.headers.host)) {
    response.writeHead(403).end();
    return;
  }

  if (request.method === 'POST' && request.url === '/api/history') {
    if (!hosts.some(host => request.headers.origin === `http://${host}`)
        || request.headers['content-type']?.split(';')[0] !== 'application/json') {
      response.writeHead(403).end();
      return;
    }
    response.setHeader('Content-Type', 'application/json; charset=utf-8');
    try {
      response.end(JSON.stringify(await readHistory(await body(request))));
    } catch (error) {
      response.writeHead(400).end(JSON.stringify({ error: error instanceof SyntaxError ? 'Invalid request.' : error.message }));
    }
    return;
  }

  const asset = assets.get(request.url);
  if (request.method !== 'GET' || !asset) {
    response.writeHead(404).end();
    return;
  }
  try {
    const file = await readFile(new URL(asset[0], import.meta.url));
    response.writeHead(200, { 'Content-Type': `${asset[1]}; charset=utf-8` }).end(file);
  } catch {
    response.writeHead(500).end('Dashboard asset could not be read.');
  }
});

server.listen(port, '127.0.0.1', () => console.log(`Glucose Peaks · http://127.0.0.1:${port}/`));
