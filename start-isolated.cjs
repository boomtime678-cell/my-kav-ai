'use strict';
if (process.env.KAV_ACTIVE === '1') {
  require('./isolation.cjs').config();
  // Intentionally disable optional music and third-party search on first acceptance.
  process.env.SONGS_EXT = 'off';
  process.env.MUSIC = 'off';
  process.env.KEY_CHECK_MIN = '0';
  process.env.ERR_SPEAK = 'off';
  require('./server.js');
} else {
  require('node:http').createServer((req,res)=>{
    const health=req.method==='GET' && req.url==='/';
    res.writeHead(health?200:503,{'content-type':'text/plain; charset=utf-8','cache-control':'no-store'});
    res.end(health?'kav-ai isolated: waiting for activation':'service is not active');
  }).listen(process.env.PORT || 3000,'0.0.0.0');
}
