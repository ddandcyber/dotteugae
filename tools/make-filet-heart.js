// 홈 "방안뜨기" 카드 그림(assets/filet-heart.webp)을 도구가 그리는 기호도로 다시 만듦
// 사용법: 저장소 맨 위 폴더에서  node tools/make-filet-heart.js [PNG 사본 경로]
// (처음 한 번은 tools/check 폴더에서 npm install. 화면 없는 브라우저를 띄우는 데 그 패키지를 씀)
//
// 하는 일:
// - 도안 만들기 페이지를 화면 없는 Edge(또는 Chrome)로 열어, 그 페이지의 filetPlan·filetChartPrims·filetStrokePrims로
//   하트 예시(examples/img/heart-coaster.json, 13×12)를 방식 b(사슬 2 + 한길긴뜨기)로 그림
// - 흰 바탕, 선과 글자는 모두 #222222. 줄 번호는 인쇄용처럼 굵게, "시작 사슬 n코" 글자는 넣지 않음
// - 폭 644px, 높이는 맨 아래 시작 사슬까지(여백 포함)에 맞춤. 무손실 WebP로 저장하고 크기를 알려 줌
// 기호도 모양(assets/pattern.js의 filetChartPrims 등)을 고치면 이 명령을 다시 돌려 홈 그림도 같게 맞추고,
// 높이가 바뀌면 index.html·en/index.html의 width/height와 filet-heart.webp?v= 값도 함께 고침

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const puppeteer = require('./check/node_modules/puppeteer-core');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'assets/filet-heart.webp');
const PNG_COPY = process.argv[2] || null;
const WIDTH = 644;      // 홈 그림 폭 (고정)
const PX = 16;          // 줄 번호 글자 크기 (기호도 단위). 여백 LM이 이 크기로 정해짐 (목표 그림과 같은 배율 약 1.46)
const LW = 1.6;         // 기둥 선 굵기 (기호도 단위, 인쇄용과 같음). 사슬은 filetStrokePrims가 0.85배로 그림
const PAD_BOTTOM = 2;   // 맨 아래 시작 사슬 아래 여백 (기호도 단위, 선 굵기가 잘리지 않을 만큼)

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml' };
const BROWSERS = [process.env.CHECK_BROWSER,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/microsoft-edge', '/usr/bin/google-chrome', '/usr/bin/chromium'].filter(Boolean);

(async () => {
  const exe = BROWSERS.find(p => fs.existsSync(p));
  if (!exe) throw new Error('Edge나 Chrome을 찾지 못했어요. CHECK_BROWSER 환경 변수에 브라우저 실행 파일 위치를 넣어 주세요.');
  const server = http.createServer((req, res) => {
    let p = decodeURIComponent(req.url.split('?')[0].split('#')[0]);
    if (p.endsWith('/')) p += 'index.html';
    const f = path.join(ROOT, p);
    if (!f.startsWith(ROOT)) { res.writeHead(403); res.end(); return; }
    fs.readFile(f, (e, d) => {
      if (e) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' }); res.end(d);
    });
  });
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  const base = 'http://127.0.0.1:' + server.address().port;
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'dotteugae-filet-'));
  // 점검 도구(tools/check/run.js)와 같은 방식: 브라우저를 직접 띄우고 연결
  const proc = spawn(exe, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'], { stdio: 'ignore' });
  const portFile = path.join(profile, 'DevToolsActivePort');
  for (let i = 0; i < 100 && !fs.existsSync(portFile); i++) await new Promise(ok => setTimeout(ok, 100));
  if (!fs.existsSync(portFile)) { proc.kill(); server.close(); throw new Error('브라우저를 띄우지 못했어요'); }
  await new Promise(ok => setTimeout(ok, 100));
  const browser = await puppeteer.connect({ browserURL: 'http://127.0.0.1:' + fs.readFileSync(portFile, 'utf8').split('\n')[0].trim(), defaultViewport: null });
  try {
    const page = await browser.newPage();
    // 애드센스 등 바깥 요청은 막음 (그림과 상관없음)
    await page.setRequestInterception(true);
    page.on('request', r => r.url().startsWith(base) || r.url().startsWith('data:') ? r.continue() : r.abort());
    await page.goto(base + '/pattern/', { waitUntil: 'load' });
    const heart = JSON.parse(fs.readFileSync(path.join(ROOT, 'examples/img/heart-coaster.json'), 'utf8'));
    const r = await page.evaluate(async (heart, o) => {
      // 도안 파일 풀기: 색이 칠해진 칸 = 막힌 칸 (하트는 흰 바탕 + 빨강 한 색)
      const solid = [];
      heart.cells.forEach(([v, n]) => { for (let q = 0; q < n; q++) solid.push(v !== 0); });
      const plan = filetPlan({ cols: heart.cols, rows: heart.rows, solid }, 'b');
      const LM = Math.max(48, Math.ceil(o.PX * 0.62 * (String(plan.rows).length + 2)) + 12); // 인쇄용 이미지와 같은 여백 계산
      const ch = filetChartPrims(plan, { print: true, px: o.PX, LM });
      const P = ch.P.filter(p => !(p.t === 'text' && /시작 사슬|Foundation/.test(p.s))); // "시작 사슬 n코" 글자는 뺌
      const bottom = Math.max(...P.filter(p => p.t === 'ell').map(p => p.cy + p.ry)) + o.PAD_BOTTOM;
      const sc = o.WIDTH / ch.W;
      const c = document.createElement('canvas');
      c.width = o.WIDTH; c.height = Math.ceil(bottom * sc);
      const x = c.getContext('2d');
      x.fillStyle = '#FFFFFF'; x.fillRect(0, 0, c.width, c.height);
      x.scale(sc, sc);
      x.strokeStyle = '#222222'; x.lineWidth = o.LW; x.lineCap = 'round';
      filetStrokePrims(x, P);
      await document.fonts.load('700 ' + o.PX + 'px ' + FILET_PRINT_FONT);
      x.fillStyle = '#222222'; x.font = '700 ' + o.PX + 'px ' + FILET_PRINT_FONT;
      x.textAlign = 'center'; x.textBaseline = 'middle';
      P.forEach(p => { if (p.t === 'text') x.fillText(p.s, p.x, p.y); });
      return { webp: c.toDataURL('image/webp', 1), png: c.toDataURL('image/png'), w: c.width, h: c.height, chartW: ch.W, scale: sc,
        rows: plan.rows, cols: plan.cols, texts: P.filter(p => p.t === 'text').map(p => p.s) };
    }, heart, { PX, LW, WIDTH, PAD_BOTTOM });
    const webp = Buffer.from(r.webp.split(',')[1], 'base64');
    if (webp.slice(8, 12).toString() !== 'WEBP') throw new Error('브라우저가 WebP를 만들지 못했어요');
    fs.writeFileSync(OUT, webp);
    if (PNG_COPY) fs.writeFileSync(PNG_COPY, Buffer.from(r.png.split(',')[1], 'base64'));
    console.log(`만들었어요: assets/filet-heart.webp  ${r.w}×${r.h}px, ${Math.round(webp.length / 1024)}KB (도안 ${r.cols}×${r.rows}, 배율 ${r.scale.toFixed(3)})`);
    console.log('글자: ' + r.texts.join(' | '));
    if (PNG_COPY) console.log('PNG 사본: ' + PNG_COPY);
  } finally {
    try { await browser.close(); } catch (e) {}
    try { proc.kill(); } catch (e) {}
    server.close();
    await new Promise(ok => setTimeout(ok, 500));
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch (e) {}
  }
})().catch(e => { console.error('멈췄어요: ' + (e.message || e)); process.exit(1); });
