const http = require('http');

// 改为搜索 GitHub API 查找邮箱关联的用户
const https = require('https');

const options = {
  hostname: 'api.github.com',
  path: '/search/users?q=282113164%40qq.com+in:email',
  method: 'GET',
  headers: {
    'User-Agent': 'OpenClaw-Agent',
    'Accept': 'application/vnd.github.v3+json'
  }
};

const req = https.request(options, (res) => {
  let data = '';
  res.setEncoding('utf8');
  res.on('data', chunk => data += chunk);
  res.on('end', () => {
    console.log(data);
  });
});

req.on('error', (e) => {
  console.log(JSON.stringify({ error: e.message }));
});
req.end();
