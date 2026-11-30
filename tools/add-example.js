// 예시 도안 추가 도우미
// 사용법: 저장소 맨 위 폴더에서  node tools/add-example.js <설정 JSON 경로>
// (처음 한 번은 tools/check 폴더에서 npm install. 화면 없는 브라우저를 띄우는 데 그 패키지를 씀)
//
// 설정 파일 (경로는 설정 파일이 있는 폴더 기준으로도 쓸 수 있음):
// {
//   "slug": "cat",                         // 주소 /examples/cat/, 핀 이미지 examples/pins/cat.png
//   "name": "흰 고양이",                    // 개별 페이지 경로 표시, README 표, 점검 9번 이름
//   "pattern": "C:/.../cat-47x54.json",    // 도안 파일 → examples/img/<slug>-<가로>x<세로>.json
//   "pin": "C:/.../cat-pin.png",           // 핀 이미지(PNG) → examples/pins/<slug>.png
//   "card": { "title": "...", "description": "...", "meta": "...", "alt": "..." },  // card.description만 선택:
//                                          //   없거나 빈 글자면 카드와 개별 페이지에서 설명 <p> 줄을 빼고 만듦
//   "page": { "title": "...", "description": "..." },
//   "rss":  { "title": "...", "description": "..." }
// }
//
// 하는 일 (흰 고양이 커밋 bb4d134와 같은 방식):
// - 도안 파일과 핀 이미지를 그대로 복사
// - 도구 화면을 화면 없는 Edge(또는 Chrome)로 열어 renderExport로 미리보기 PNG, patternLink로 고쳐보기 링크를 만듦
// - examples/index.html 맨 끝에 카드, examples/<slug>/index.html 개별 페이지(가장 최근 RSS 항목의 페이지를 틀로 씀)
// - feed.xml 항목(pubDate = 실행 시각 +0900, length = 핀 이미지 크기), sitemap.xml, README.md, tools/check/run.js 페이지 목록 4곳
// - 파일마다 원래 줄 끝(CRLF/LF)을 그대로 씀
// 빠진 값(card.description 말고 모두 필수)이 있거나 slug·파일이 이미 있으면 아무것도 고치지 않고 멈춤. 커밋·푸시는 하지 않음.

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn, execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const SITE = 'https://crochetalpha.com';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const rel = p => path.join(ROOT, p);
const read = p => fs.readFileSync(rel(p), 'utf8');
const eolOf = s => (s.includes('\r\n') ? '\r\n' : '\n');
const withEol = (s, eol) => s.replace(/\r?\n/g, eol);
const countOf = (s, sub) => s.split(sub).length - 1;
const htmlEsc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function fail(msg) { throw Object.assign(new Error(msg), { userError: true }); }

/* ---------- 1. 설정 읽기와 검사 (여기까지는 아무 파일도 안 고침) ---------- */
function loadConfig(cfgPath) {
  if (!cfgPath) fail('설정 파일 경로를 주세요.  node tools/add-example.js <설정 JSON 경로>');
  const abs = path.resolve(cfgPath);
  if (!fs.existsSync(abs)) fail('설정 파일이 없어요: ' + abs);
  let c;
  try { c = JSON.parse(fs.readFileSync(abs, 'utf8').replace(/^\uFEFF/, '')); }
  catch (e) { fail('설정 파일을 JSON으로 읽지 못했어요: ' + e.message); }
  const need = ['slug', 'name', 'pattern', 'pin', 'card.title', 'card.meta', 'card.alt',
    'page.title', 'page.description', 'rss.title', 'rss.description'];
  const missing = need.filter(k => { const v = k.split('.').reduce((o, p) => (o == null ? o : o[p]), c); return typeof v !== 'string' || !v.trim(); });
  if (missing.length) fail('설정에 빠진 값이 있어요: ' + missing.join(', '));
  // card.description은 선택: 없거나 빈 글자면 설명 줄을 뺌. 글자가 아닌 값(숫자 등)이면 멈춤
  const d = c.card.description;
  if (d !== undefined && d !== null && typeof d !== 'string') fail('card.description은 글자여야 해요(없애려면 항목을 지우세요).');
  c.card.description = typeof d === 'string' && d.trim() ? d : null;
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(c.slug)) fail('slug는 영어 소문자·숫자·하이픈(-)만 쓸 수 있어요: ' + c.slug);
  const base = path.dirname(abs);
  c.patternPath = path.resolve(base, c.pattern);
  c.pinPath = path.resolve(base, c.pin);
  if (!fs.existsSync(c.patternPath)) fail('도안 파일이 없어요: ' + c.patternPath);
  if (!fs.existsSync(c.pinPath)) fail('핀 이미지가 없어요: ' + c.pinPath);
  return c;
}

function readPattern(file) {
  let p;
  try { p = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); }
  catch (e) { fail('도안 파일을 JSON으로 읽지 못했어요: ' + e.message); }
  if (p.app !== 'crochet-pattern-tool' || !Number.isInteger(p.cols) || !Number.isInteger(p.rows) || !Array.isArray(p.cells))
    fail('도트뜨개 도안 파일이 아니에요: ' + file);
  return p;
}

function pngSize(file) {
  const b = fs.readFileSync(file);
  if (b.length < 24 || b.toString('hex', 0, 8) !== '89504e470d0a1a0a' || b.toString('ascii', 12, 16) !== 'IHDR')
    fail('PNG 파일이 아니에요: ' + file);
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20), bytes: b.length };
}

/* ---------- 2. 화면 없는 브라우저로 미리보기 PNG·고쳐보기 링크 만들기 ---------- */
function findBrowser() {
  return [
    process.env.CHECK_BROWSER,
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Google/Chrome/Application/chrome.exe'),
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/microsoft-edge', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  ].filter(Boolean).find(p => fs.existsSync(p));
}

// 이 스크립트가 띄운 브라우저만 닫음 (그 프로세스와 그 자식들만. 평소 쓰는 Edge 창은 건드리지 않음)
// 임시 폴더가 남던 까닭: (1) 띄운 msedge.exe는 0.1초 만에 실제 브라우저 프로세스에 넘기고 끝나서, 그 번호로는 브라우저를 못 끝냄
// (2) 정상 종료(browser.close) 중인 브라우저가 폴더를 지운 뒤에 'Local State' 같은 파일을 다시 써서 폴더가 다시 생김.
// 그래서 연결하자마자 실제 브라우저 프로세스 번호를 물어 두고(SystemInfo.getProcessInfo), 끝낼 때 그 번호의 프로세스 묶음째
// 바로 끝내고(taskkill /T), 끝난 것을 확인한 뒤 폴더를 지우고, 다시 생기지 않는지까지 확인함
let browserProc = null, browserPid = null, browserProfile = null;
function pidAlive(pid) { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } }
function killTree(pid) {
  try {
    if (process.platform === 'win32') execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
    else process.kill(-pid, 'SIGKILL');
  } catch (e) { try { process.kill(pid, 'SIGKILL'); } catch (e2) {} }
}
// 묶음 밖에서 따로 도는 도우미(utility·identity_helper 등)까지: 명령줄에 이번 임시 폴더 이름이 든 Edge·Chrome 프로세스만 끝냄
// (폴더 이름은 실행마다 무작위라서 평소 쓰는 Edge 창은 해당되지 않음). Windows만
function sweepByProfile() {
  if (process.platform !== 'win32' || !browserProfile) return;
  const name = path.basename(browserProfile);
  if (!/^dotteugae-add-[A-Za-z0-9]+$/.test(name)) return;
  const ps = "$n='" + name + "'; for($i=0;$i -lt 5;$i++){ " +
    "$p=@(Get-CimInstance Win32_Process -Filter \"Name='msedge.exe' or Name='identity_helper.exe' or Name='chrome.exe'\" | " +
    "Where-Object { $_.CommandLine -and $_.CommandLine.Contains($n) }); if($p.Count -eq 0){ break }; " +
    "$p | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }; Start-Sleep -Milliseconds 300 }";
  try { execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', ps], { stdio: 'ignore', timeout: 20000 }); } catch (e) {}
}
function killOwnBrowser() {
  if (browserPid && pidAlive(browserPid)) killTree(browserPid);
  const proc = browserProc;
  if (proc && proc.exitCode === null && proc.signalCode === null) killTree(proc.pid);
}
function waitExit(proc, ms) {
  return new Promise(res => {
    if (!proc || proc.exitCode !== null || proc.signalCode !== null) return res(true);
    const t = setTimeout(() => res(false), ms);
    proc.once('exit', () => { clearTimeout(t); res(true); });
  });
}
async function closeOwnBrowser(browser) {
  if (browser && !browserPid) { try { await browser.close(); } catch (e) {} } // 번호를 모르면 정상 종료라도
  else if (browser) { try { await browser.disconnect(); } catch (e) {} }
  const proc = browserProc;
  killOwnBrowser();
  await waitExit(proc, 5000);
  for (let i = 0; i < 50 && browserPid && pidAlive(browserPid); i++) await sleep(100); // 최대 5초
  sweepByProfile();
  browserProc = null; browserPid = null;
}
// 지운 뒤 0.5초씩 두 번 연속으로 없어야 끝(다시 생기는 것까지 확인). 최대 약 10초, 그래도 남으면 경로를 알림
async function removeProfileSure() {
  const p = browserProfile;
  if (!p) return true;
  let gone = 0;
  for (let i = 0; i < 20 && gone < 2; i++) {
    try { fs.rmSync(p, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }); } catch (e) {}
    await sleep(500);
    gone = fs.existsSync(p) ? 0 : gone + 1;
  }
  if (fs.existsSync(p)) { console.error('[알림] 임시 브라우저 폴더를 지우지 못했어요: ' + p); return false; }
  browserProfile = null;
  return true;
}
// 갑자기 끝날 때(Ctrl+C 등): 기다릴 수 없으므로 끝내기와 지우기를 한 번씩만
function cleanupNow() {
  killOwnBrowser();
  sweepByProfile();
  if (browserProfile) { try { fs.rmSync(browserProfile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch (e) {} }
}
process.on('exit', cleanupNow);
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => { cleanupNow(); process.exit(130); });

function startServer() {
  const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
  const server = http.createServer((req, res) => {
    let p;
    try { p = decodeURIComponent(req.url.split('?')[0].split('#')[0]); } catch (e) { res.writeHead(400); return res.end(); }
    let file = path.join(ROOT, p);
    if (!file.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
    fs.readFile(file, (err, data) => {
      if (err) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      res.end(data);
    });
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server)));
}

async function renderInTool(patternText) {
  let puppeteer;
  try { puppeteer = require(path.join(ROOT, 'tools/check/node_modules/puppeteer-core')); }
  catch (e) { fail('브라우저 도구가 없어요. 먼저 tools/check 폴더에서 npm install 을 한 번 해 주세요.'); }
  const exe = findBrowser();
  if (!exe) fail('Edge나 Chrome을 찾지 못했어요. CHECK_BROWSER 환경 변수에 브라우저 실행 파일 위치를 넣어 주세요.');

  const server = await startServer();
  let browser = null;
  try {
    const base = 'http://127.0.0.1:' + server.address().port;
    browserProfile = fs.mkdtempSync(path.join(os.tmpdir(), 'dotteugae-add-'));
    // 칸 번호 글자: 기존 예시 미리보기와 같게 브라우저 기본 고정폭 글꼴을 Courier New로
    fs.mkdirSync(path.join(browserProfile, 'Default'));
    fs.writeFileSync(path.join(browserProfile, 'Default', 'Preferences'),
      JSON.stringify({ webkit: { webprefs: { fonts: { fixed: { Zyyy: 'Courier New' } } } } }));
    browserProc = spawn(exe, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
      '--hide-scrollbars', '--remote-debugging-port=0', '--user-data-dir=' + browserProfile, 'about:blank'],
      { stdio: 'ignore', detached: process.platform !== 'win32' });
    const portFile = path.join(browserProfile, 'DevToolsActivePort');
    for (let i = 0; i < 100 && !fs.existsSync(portFile); i++) await sleep(100);
    if (!fs.existsSync(portFile)) fail('브라우저를 띄우지 못했어요.');
    await sleep(200);
    const port = fs.readFileSync(portFile, 'utf8').split(/\s+/)[0];
    browser = await puppeteer.connect({ browserURL: 'http://127.0.0.1:' + port, defaultViewport: null });
    // 실제 브라우저 프로세스 번호 (띄운 msedge.exe는 금방 끝나고 다른 프로세스가 브라우저가 됨)
    try {
      const cdp = await browser.target().createCDPSession();
      const info = await cdp.send('SystemInfo.getProcessInfo');
      const bp = (info.processInfo || []).find(p => p.type === 'browser');
      if (bp && bp.id) browserPid = bp.id;
      await cdp.detach();
    } catch (e) { /* 모르면 끝낼 때 정상 종료로 */ }
    const page = await browser.newPage();
    // 이 컴퓨터 안의 작은 서버 말고는 아무 데도 요청하지 않음 (광고 코드 등)
    await page.setRequestInterception(true);
    page.on('request', q => ((q.url().startsWith(base) || q.url().startsWith('data:')) ? q.continue() : q.abort()));
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    // 빈 도안으로 열면 뜨는 시작 화면은 "빈 격자로 시작"을 눌러 넘김 (자동 점검과 같은 방법)
    await page.evaluateOnNewDocument(() => {
      document.addEventListener('DOMContentLoaded', () => {
        const b = document.getElementById('startBlank');
        if (b && document.querySelector('.app.start-mode')) b.click();
      });
    });
    await page.goto(base + '/pattern/', { waitUntil: 'networkidle0', timeout: 60000 });
    let r;
    try {
      r = await page.evaluate(async text => {
        applyPattern(validatePattern(JSON.parse(text)), '');
        await document.fonts.ready;
        const c = renderExport(); // 이미지로 저장과 같은 그림 (주소 띠 없음)
        return { png: c.toDataURL('image/png'), w: c.width, h: c.height, link: patternLink(), rows, cols, realRatio };
      }, patternText);
    } catch (e) {
      fail('도구가 이 도안 파일을 열지 못했어요: ' + String(e && e.message || e).split('\n')[0]);
    }
    if (errors.length) fail('도구 화면에서 오류가 났어요: ' + errors.join(' / '));
    const m = r.link.match(/#p=([A-Za-z0-9_-]+)$/);
    if (!m) fail('고쳐보기 링크를 만들지 못했어요.');
    return { png: Buffer.from(r.png.split(',')[1], 'base64'), w: r.w, h: r.h, hash: m[1], rows: r.rows, cols: r.cols, realRatio: r.realRatio };
  } finally {
    await closeOwnBrowser(browser);
    server.close();
    await removeProfileSure();
  }
}

/* ---------- 3. 고칠 내용 만들기 (메모리에서만) ---------- */
function kstNow() {
  const d = new Date(Date.now() + 9 * 3600 * 1000); // UTC 값을 한국 시각으로 옮겨서 UTC 함수로 읽음
  const DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const p2 = n => String(n).padStart(2, '0');
  return {
    rfc: `${DAY[d.getUTCDay()]}, ${p2(d.getUTCDate())} ${MON[d.getUTCMonth()]} ${d.getUTCFullYear()} ${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}:00 +0900`,
    ymd: `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())}`,
  };
}

function planEdits(c, pat, img, pin, now) {
  const slug = c.slug, imgBase = `${slug}-${pat.cols}x${pat.rows}`;
  const pageUrl = `${SITE}/examples/${slug}/`, pinUrl = `${SITE}/examples/pins/${slug}.png`;
  const edits = {}; // 저장소 안 경로 → 새 내용(문자열 또는 Buffer)

  // 예시 목록: 맨 끝 카드 뒤에 새 카드
  {
    const s = read('examples/index.html'), eol = eolOf(s);
    const re = /(<\/a>\r?\n[ \t]*<\/div>\r?\n[ \t]*)<\/article><\/div>/g;
    const n = [...s.matchAll(re)].length;
    if (n !== 1) fail(`examples/index.html에서 카드 목록 끝을 찾지 못했어요 (${n}곳).`);
    const card = withEol(`</article><article class="card ex-card">
      <div class="thumb"><img src="../examples/img/${imgBase}.png" alt="${htmlEsc(c.card.alt)}" loading="lazy"></div>
      <div class="ex-body">
        <h3>${htmlEsc(c.card.title)}</h3>
${c.card.description ? `        <p>${htmlEsc(c.card.description)}</p>
` : ''}        <div class="ex-meta">${htmlEsc(c.card.meta)}</div>
        <p class="ex-more"><a href="${slug}/">도안 자세히 보기 →</a></p>
        <a class="btn" href="../pattern/#p=${img.hash}">이 도안 열어서 고쳐보기</a>
      </div>
    </article></div>`, eol);
    edits['examples/index.html'] = s.replace(re, (all, pre) => pre + card);
  }

  // 개별 페이지: feed.xml 마지막 항목의 페이지를 틀로 (머리말·메뉴·푸터는 그대로, 도안 부분만 바꿈)
  {
    const feed = read('feed.xml');
    const links = [...feed.matchAll(/<link>https:\/\/crochetalpha\.com\/examples\/([a-z0-9-]+)\/<\/link>/g)];
    if (!links.length) fail('feed.xml에서 틀로 쓸 개별 페이지를 찾지 못했어요.');
    const tplSlug = links[links.length - 1][1];
    const tplPath = `examples/${tplSlug}/index.html`;
    if (!fs.existsSync(rel(tplPath))) fail('틀로 쓸 페이지가 없어요: ' + tplPath);
    let p = read(tplPath);
    const eol = eolOf(p);
    const sub = (re, val, what) => {
      const n = (p.match(new RegExp(re.source, 'g')) || []).length;
      if (n !== 1) fail(`틀(${tplPath})에서 ${what}을(를) 찾지 못했어요 (${n}곳).`);
      p = p.replace(re, () => val);
    };
    const T = htmlEsc(c.page.title), D = htmlEsc(c.page.description);
    sub(/<title>[^<]*<\/title>/, `<title>${T}</title>`, 'title');
    sub(/<meta name="description" content="[^"]*">/, `<meta name="description" content="${D}">`, 'description');
    sub(/<link rel="canonical" href="[^"]*">/, `<link rel="canonical" href="${pageUrl}">`, 'canonical');
    sub(/<meta property="og:title" content="[^"]*">/, `<meta property="og:title" content="${T}">`, 'og:title');
    sub(/<meta property="og:description" content="[^"]*">/, `<meta property="og:description" content="${D}">`, 'og:description');
    sub(/<meta property="og:url" content="[^"]*">/, `<meta property="og:url" content="${pageUrl}">`, 'og:url');
    sub(/<meta property="og:image" content="[^"]*">/, `<meta property="og:image" content="${pinUrl}">`, 'og:image');
    sub(/<meta property="og:image:width" content="[^"]*">/, `<meta property="og:image:width" content="${pin.w}">`, 'og:image:width');
    sub(/<meta property="og:image:height" content="[^"]*">/, `<meta property="og:image:height" content="${pin.h}">`, 'og:image:height');
    const body = withEol(`<div class="wrap narrow article">
  <div class="crumb"><a href="../">예시 도안</a> › ${htmlEsc(c.name)}</div>
  <h1>${htmlEsc(c.card.title)}</h1>
  <figure class="guide-fig photo">
    <img src="../img/${imgBase}.png" width="${img.w}" height="${img.h}" alt="${htmlEsc(c.card.alt)}">
  </figure>
  <p class="ex-meta">${htmlEsc(c.card.meta)}</p>
${c.card.description ? `  <p>${htmlEsc(c.card.description)}</p>
` : ''}  <p class="btn-row"><a class="btn" href="../../pattern/#p=${img.hash}">이 도안 열어서 고쳐보기</a></p>
  <p><a href="../">← 예시 도안 목록으로</a></p>
</div>
</main>`, eol);
    sub(/<div class="wrap narrow article">[\s\S]*?<\/div>\r?\n<\/main>/, body, '본문');
    edits[`examples/${slug}/index.html`] = p;
  }

  // feed.xml: 맨 끝 항목 뒤
  {
    const s = read('feed.xml'), eol = eolOf(s);
    if (countOf(s, '  </channel>') !== 1) fail('feed.xml에서 </channel>을 찾지 못했어요.');
    const item = withEol(`    <item>
      <title>${htmlEsc(c.rss.title)}</title>
      <link>${pageUrl}</link>
      <guid isPermaLink="true">${pageUrl}</guid>
      <pubDate>${now.rfc}</pubDate>
      <description>${htmlEsc(c.rss.description)}</description>
      <enclosure url="${pinUrl}" length="${pin.bytes}" type="image/png"/>
    </item>
`, eol);
    edits['feed.xml'] = s.replace('  </channel>', () => item + '  </channel>');
  }

  // sitemap.xml: 마지막 예시 개별 페이지 줄 뒤
  {
    const s = read('sitemap.xml'), eol = eolOf(s);
    const re = /  <url><loc>https:\/\/crochetalpha\.com\/examples\/[a-z0-9-]+\/<\/loc><lastmod>[^<]*<\/lastmod><\/url>\r?\n/g;
    const all = [...s.matchAll(re)];
    if (!all.length) fail('sitemap.xml에서 예시 개별 페이지 줄을 찾지 못했어요.');
    const last = all[all.length - 1], at = last.index + last[0].length;
    edits['sitemap.xml'] = s.slice(0, at) + `  <url><loc>${pageUrl}</loc><lastmod>${now.ymd}</lastmod></url>${eol}` + s.slice(at);
  }

  // README.md: 표의 마지막 예시 개별 페이지 줄 뒤
  {
    const s = read('README.md'), eol = eolOf(s);
    const re = /\| `\/examples\/[a-z0-9-]+\/` \| [^\r\n]*\r?\n/g;
    const all = [...s.matchAll(re)];
    if (!all.length) fail('README.md 표에서 예시 개별 페이지 줄을 찾지 못했어요.');
    const last = all[all.length - 1], at = last.index + last[0].length;
    const row = `| \`/examples/${slug}/\` | \`examples/${slug}/index.html\` | 예시 도안 개별 페이지: ${c.name} (핀 이미지 \`examples/pins/${slug}.png\`) |`;
    edits['README.md'] = s.slice(0, at) + row + eol + s.slice(at);
  }

  // tools/check/run.js: 9번 페이지 목록 1곳 + 20·21·23번 PAGES 3곳
  {
    let s = read('tools/check/run.js');
    const re9 = /\['\/examples\/[a-z0-9-]+\/', '예시: [^']*'\],/g;
    const all = [...s.matchAll(re9)];
    if (!all.length) fail('run.js 9번 페이지 목록에서 예시 개별 페이지를 찾지 못했어요.');
    const last = all[all.length - 1], at = last.index + last[0].length;
    const esc = c.name.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    s = s.slice(0, at) + ` ['/examples/${slug}/', '예시: ${esc}'],` + s.slice(at);
    const lines = s.split('\n');
    let n = 0;
    for (let i = 0; i < lines.length; i++) {
      if (!/^\s*const PAGES = \[/.test(lines[i])) continue;
      if (countOf(lines[i], ", '/about/'") !== 1) fail('run.js PAGES 줄에서 /about/ 자리를 찾지 못했어요: ' + (i + 1) + '번째 줄');
      lines[i] = lines[i].replace(", '/about/'", `, '/examples/${slug}/', '/about/'`);
      n++;
    }
    if (n !== 3) fail(`run.js의 PAGES 목록이 3곳이 아니라 ${n}곳이에요. 스크립트를 확인해 주세요.`);
    edits['tools/check/run.js'] = lines.join('\n');
  }

  // 복사·생성 파일
  edits[`examples/img/${imgBase}.json`] = fs.readFileSync(c.patternPath);
  edits[`examples/img/${imgBase}.png`] = img.png;
  edits[`examples/pins/${slug}.png`] = fs.readFileSync(c.pinPath);
  return { edits, imgBase };
}

/* ---------- 4. 쓰기 (중간에 실패하면 원래대로 되돌림) ---------- */
function writeAll(edits) {
  const done = []; // [경로, 원래 내용 또는 null(새 파일)]
  try {
    for (const [p, content] of Object.entries(edits)) {
      const abs = rel(p);
      done.push([p, fs.existsSync(abs) ? fs.readFileSync(abs) : null]);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, content);
    }
  } catch (e) {
    for (const [p, orig] of done.reverse()) {
      try { if (orig === null) fs.rmSync(rel(p), { force: true }); else fs.writeFileSync(rel(p), orig); } catch (e2) {}
    }
    for (const p of Object.keys(edits)) { // 새로 만든 빈 폴더 정리
      const d = path.dirname(rel(p));
      try { if (fs.readdirSync(d).length === 0) fs.rmdirSync(d); } catch (e2) {}
    }
    fail('파일을 쓰다가 실패해서 원래대로 되돌렸어요: ' + e.message);
  }
}

/* ---------- 실행 ---------- */
async function main() {
  const c = loadConfig(process.argv[2]);
  const patternText = fs.readFileSync(c.patternPath, 'utf8');
  const pat = readPattern(c.patternPath);
  const pin = pngSize(c.pinPath);
  const imgBase = `${c.slug}-${pat.cols}x${pat.rows}`;

  // 이미 있는지 확인 (하나라도 있으면 멈춤)
  const exists = [`examples/${c.slug}`, `examples/pins/${c.slug}.png`, `examples/img/${imgBase}.json`, `examples/img/${imgBase}.png`]
    .filter(p => fs.existsSync(rel(p)));
  const pageUrl = `${SITE}/examples/${c.slug}/`;
  if (read('feed.xml').includes(pageUrl)) exists.push('feed.xml 안의 ' + pageUrl);
  if (read('sitemap.xml').includes(pageUrl)) exists.push('sitemap.xml 안의 ' + pageUrl);
  if (read('README.md').includes(`/examples/${c.slug}/`)) exists.push('README.md 안의 /examples/' + c.slug + '/');
  if (read('tools/check/run.js').includes(`'/examples/${c.slug}/'`)) exists.push('run.js 안의 /examples/' + c.slug + '/');
  if (read('examples/index.html').includes(`img/${imgBase}.png`) || read('examples/index.html').includes(`href="${c.slug}/"`))
    exists.push('examples/index.html 안의 같은 카드');
  if (exists.length) fail('이미 있어요. 아무것도 고치지 않았어요:\n  - ' + exists.join('\n  - '));

  console.log(`도안 ${pat.cols}×${pat.rows} · 미리보기와 링크를 만드는 중...`);
  const img = await renderInTool(patternText);
  if (img.cols !== pat.cols || img.rows !== pat.rows) fail(`도구가 연 도안 크기(${img.cols}×${img.rows})가 파일(${pat.cols}×${pat.rows})과 달라요.`);

  const now = kstNow();
  const { edits } = planEdits(c, pat, img, pin, now);
  writeAll(edits);

  console.log('다 했어요. 바뀐 파일:');
  for (const p of Object.keys(edits)) console.log('  ' + p);
  console.log(`미리보기 ${img.w}×${img.h}${img.realRatio ? ' (실제 비율)' : ''} · 핀 ${pin.w}×${pin.h}, ${pin.bytes}바이트 · pubDate ${now.rfc}`);
  console.log('다음: 점검 5,9,20,21,22,23,24번을 돌리고 커밋하세요 (스크립트는 커밋·푸시하지 않음).');
}

main().then(() => process.exit(0), async e => {
  await closeOwnBrowser(null);
  await removeProfileSure();
  console.error('[멈춤] ' + (e.userError ? e.message : (e && e.stack) || e));
  process.exit(1);
});
