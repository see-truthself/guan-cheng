const fs = require('fs');
const http = require('http');

const audioPath = 'C:\\Windows\\Media\\Windows Notify System Generic.wav';
const audio = fs.readFileSync(audioPath);
const base64 = audio.toString('base64');

console.log(`Audio: ${audio.length} bytes, base64: ${base64.length} chars`);

const body = JSON.stringify({ audio: base64, mimeType: 'audio/webm' });

const options = {
  hostname: 'localhost', port: 3000, path: '/api/asr',
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(body)
  }
};

const req = http.request(options, (res) => {
  let data = '';
  res.on('data', chunk => data += chunk);
  res.on('end', () => {
    console.log(`STATUS: ${res.statusCode}`);
    console.log(`BODY: ${data.slice(0, 300)}`);
  });
});

req.on('error', e => console.error('ERR:', e.message));
req.write(body);
req.end();
