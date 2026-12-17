const { app, BrowserWindow, dialog, shell, Menu } = require('electron');
const { spawn, execSync } = require('child_process');
const fs = require('fs'), http = require('http'), path = require('path');
let servidor;
const T0 = Date.now();
let anotar = () => {};

if (!app.requestSingleInstanceLock()) app.quit();
else app.whenReady().then(() => {
  const instalado = app.isPackaged;
  const dados = instalado ? app.getPath('userData') : __dirname;
  fs.mkdirSync(dados, { recursive: true });
  const arqTempo = path.join(dados, 'inicio.log');
  fs.writeFileSync(arqTempo, '');
  anotar = (msg) => fs.appendFileSync(arqTempo, `${String(Date.now() - T0).padStart(6)} ms  ${msg}\n`);
  anotar('Electron pronto');

  const envArq = path.join(dados, '.env');
  if (instalado && !fs.existsSync(envArq)) {
    const antigo = path.join(process.env.LOCALAPPDATA || '', 'vox-studio', '.env');
    if (fs.existsSync(antigo)) fs.copyFileSync(antigo, envArq);
    else fs.writeFileSync(envArq, 'VOX_MODO=local\r\n');
  }
  const chaves = {};
  if (fs.existsSync(envArq))
    for (const l of fs.readFileSync(envArq, 'utf8').split(/\r?\n/)) {
      const m = l.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/);
      if (m && m[2]) chaves[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }

  const extra = [];
  for (const pacote of ['@ffmpeg-installer/ffmpeg', '@ffprobe-installer/ffprobe'])
    try { extra.push(path.dirname(require(pacote).path)); } catch {}
  const env = { ...process.env, ...chaves, NODE_ENV: 'production', VOX_DATA: dados,
    PATH: [...extra, process.env.PATH].join(path.delimiter) };

  const log = fs.openSync(path.join(dados, 'servidor.log'), 'w');
  const tsx = path.join('node_modules', 'tsx', 'dist', 'cli.mjs');
  const pronto = path.join('dist-server', 'server.mjs');
  const alvo = fs.existsSync(path.join(__dirname, pronto)) ? [pronto] : [tsx, 'server.ts'];
  servidor = instalado
    ? spawn(process.execPath, alvo, { cwd: __dirname, env: { ...env, ELECTRON_RUN_AS_NODE: '1' }, stdio: ['ignore', log, log], windowsHide: true })
    : spawn('node', alvo, { cwd: __dirname, env, stdio: ['ignore', log, log], windowsHide: true });

  const naoVoz = path.join(dados, 'naovoz');
  if (instalado && !fs.existsSync(path.join(dados, '.venv', 'voz-ok')) && !fs.existsSync(naoVoz)) {
    const r = dialog.showMessageBoxSync({ message: 'Instalar agora a voz local (gratuita, sem cota)? Precisa de internet e leva alguns minutos.', buttons: ['Instalar agora', 'Agora não', 'Não perguntar mais'], cancelId: 1 });
    if (r === 0) spawn('cmd', ['/c', 'start', '', path.join(__dirname, 'INSTALAR-VOZ.bat')], { env, detached: true, stdio: 'ignore' }).unref();
    if (r === 2) fs.writeFileSync(naoVoz, '1');
  }

  anotar('motor do app ligado (processo criado)');
  const janela = new BrowserWindow({ width: 1280, height: 800, icon: path.join(__dirname, 'icone.ico'), backgroundColor: '#07070d' });
  janela.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent('<body style="margin:0;background:#07070d"></body>'));
  const ir = (rota) => () => janela.loadURL('http://localhost:3000' + rota);
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'Vox Studio', submenu: [{ label: 'Início do app', click: ir('/') }, { role: 'reload', label: 'Recarregar' }, { type: 'separator' }, { role: 'quit', label: 'Sair' }] },
    { label: 'Ferramentas', submenu: [
      { label: 'Ler legenda do vídeo', click: ir('/legendas.html') },
      { label: 'Dublar ou trocar a voz no PC', click: ir('/local.html') },
      { label: 'Clonar voz', click: ir('/clonar.html') },
    ] },
    { label: 'Tela', submenu: [{ role: 'togglefullscreen', label: 'Tela cheia' }] },
  ]));
  janela.webContents.on('console-message', (_e, _n, msg) => { if (String(msg).startsWith('[vox]')) anotar(String(msg)); });
  janela.webContents.on('did-finish-load', () => anotar('pagina carregada: ' + janela.webContents.getURL().slice(0, 40)));
  app.on('second-instance', () => { janela.restore(); janela.focus(); });
  let tentativas = 0;
  const esperar = () => http.get('http://127.0.0.1:3000', (r) => { r.resume(); anotar('motor do app respondeu'); janela.loadURL('http://localhost:3000'); })
    .on('error', (e) => {
      if (tentativas % 20 === 0) anotar('aguardando o motor: ' + (e.code || e.message));
      if (++tentativas < 480) return setTimeout(esperar, 250);
      dialog.showErrorBox('Vox Studio', 'O app não iniciou. Veja o arquivo servidor.log em ' + dados);
    });
  esperar();
});

app.on('window-all-closed', () => app.quit());
app.on('quit', () => {
  if (!servidor) return;
  if (process.platform !== 'win32') return servidor.kill();
  try { execSync(`taskkill /pid ${servidor.pid} /t /f`, { windowsHide: true }); } catch {}
});
