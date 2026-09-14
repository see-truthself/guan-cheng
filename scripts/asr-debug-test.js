const http = require('http');
const { startServer } = require('../server.js');
const s = startServer(3000);
setTimeout(() => {
  const paths = [
    ['POST', '/api/voice/asr', JSON.stringify({audio:'dGVzdA=='})],
    ['POST', '/api/voice/asr/debug', JSON.stringify({pcm:'dGVzdA=='})],
    ['POST', '/api/voice/dashscope-tts', JSON.stringify({text:'hi'})],
    ['GET', '/api/health', null],
    ['GET', '/favicon.ico', null],
  ];
  let i = 0;
  const next = () => {
    if (i >= paths.length) { s.close(); process.exit(0); }
    const [m, p, body] = paths[i++];
    const headers = { 'Content-Type': 'application/json' };
    if (body) headers['Content-Length'] = Buffer.byteLength(body);
    const r = http.request({ hostname:'localhost', port:3000, path:p, method:m, headers }, res => {
      let d=''; res.on('data', c=>d+=c); res.on('end', ()=>console.log(m, p, res.statusCode, d.slice(0,120)));
      setTimeout(next, 100);
    });
    r.on('error', e => console.log('ERR', p, e.message));
    if (body) r.write(body);
    r.end();
  };
  next();
}, 1500);
