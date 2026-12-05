/**
 * Velixa Interface Agent - runs on the lab's interface PC, between the
 * analyzers (LAN, TCP/IP) and Velixa LIMS (internet, HTTPS + API key).
 *
 *   Analyzer --TCP (HL7 MLLP or ASTM E1381/E1394)--> Agent --HTTPS--> LIMS
 *
 * - Host query: the analyzer scans a tube and asks for its tests; the agent
 *   asks LIMS (GET /orders/BARCODE) and answers the analyzer.
 * - Results: the analyzer sends results; the agent forwards them to LIMS
 *   (HL7 as-is, ASTM converted to JSON) and acknowledges the analyzer.
 * - Offline: results that can't reach LIMS are queued on disk and re-sent.
 * - Status screen + settings: http://localhost:8787 (this PC only).
 *
 * Settings and queue are stored next to the program: agent.config.json,
 * agent.queue.json. Node built-ins only, so it can be packed into one .exe.
 */
const net = require('net');
const http = require('http');
const fs = require('fs');
const path = require('path');

const VERSION = '1.0.0';
let isSea = false;
try { isSea = require('node:sea').isSea(); } catch { /* not packed */ }
const HOME = isSea ? path.dirname(process.execPath) : __dirname;
const CONFIG_FILE = path.join(HOME, 'agent.config.json');
const QUEUE_FILE = path.join(HOME, 'agent.queue.json');
const UI_PORT = Number(process.env.AGENT_UI_PORT) || 8787;

const DEFAULT_CONFIG = {
  apiBase: process.env.VLIMS_API_BASE || 'http://localhost:4200/api/interface/v1', // the Velixa VLIMS API
  apiKey: '',
  instruments: [], // { code, name, protocol: 'HL7'|'ASTM', role: 'listen'|'connect', host, port, enabled }
};

/* ------------------------------------------------------------------ state */
let config = loadJson(CONFIG_FILE, DEFAULT_CONFIG);
let queue = loadJson(QUEUE_FILE, []);
const logs = [];
const status = {}; // code -> { state, peer, lastMessageAt, lastResultAt, results, queries, errors }
const servers = {}; // code -> net.Server | { socket, timer } (connect role)

function loadJson(file, fallback) {
  try { return { ...(Array.isArray(fallback) ? {} : fallback), ...JSON.parse(fs.readFileSync(file, 'utf8')) }; } catch { return Array.isArray(fallback) ? [] : { ...fallback }; }
}
function loadQueue() { try { const q = JSON.parse(fs.readFileSync(QUEUE_FILE, 'utf8')); return Array.isArray(q) ? q : []; } catch { return []; } }
queue = loadQueue();
const saveConfig = () => fs.writeFileSync(CONFIG_FILE, JSON.stringify(config, null, 2));
const saveQueue = () => fs.writeFileSync(QUEUE_FILE, JSON.stringify(queue, null, 2));

function log(level, instrument, text) {
  const line = { at: new Date().toISOString(), level, instrument: instrument || '', text: String(text).slice(0, 500) };
  logs.push(line);
  if (logs.length > 500) logs.shift();
  console.log(`${line.at.slice(11, 19)} ${level.padEnd(5)} ${(instrument || '-').padEnd(8)} ${line.text}`);
}
const st = (code) => (status[code] = status[code] || { state: 'stopped', peer: '', lastMessageAt: null, lastResultAt: null, results: 0, queries: 0, errors: 0 });

/* ------------------------------------------------------------------ LIMS API */
async function lims(method, pathAndQuery, { body, contentType, accept } = {}) {
  if (!config.apiKey) throw new Error('No API key set');
  const res = await fetch(`${config.apiBase.replace(/\/+$/, '')}${pathAndQuery}`, {
    method,
    headers: { 'X-API-Key': config.apiKey, ...(contentType ? { 'Content-Type': contentType } : {}), ...(accept ? { Accept: accept } : {}) },
    body,
    signal: AbortSignal.timeout(30000),
  });
  const text = await res.text();
  return { ok: res.ok, status: res.status, text };
}

/* Results that couldn't reach LIMS wait here and are retried. */
function enqueue(item) {
  queue.push({ ...item, queuedAt: new Date().toISOString(), tries: 0 });
  saveQueue();
  log('QUEUE', item.instrument, `LIMS unreachable - result for ${item.barcode || 'sample'} queued (${queue.length} waiting)`);
}
let flushing = false;
async function flushQueue() {
  if (flushing || queue.length === 0) return;
  flushing = true;
  try {
    while (queue.length) {
      const item = queue[0];
      try {
        const r = item.kind === 'hl7'
          ? await lims('POST', `/hl7?instrument=${encodeURIComponent(item.instrument)}`, { body: item.body, contentType: 'application/hl7-v2' })
          : await lims('POST', '/results', { body: JSON.stringify(item.body), contentType: 'application/json' });
        // 4xx = LIMS answered (e.g. unknown barcode) - don't retry forever.
        if (r.ok || (r.status >= 400 && r.status < 500)) {
          log(r.ok ? 'SENT' : 'WARN', item.instrument, `queued result for ${item.barcode || 'sample'} delivered (${r.status})`);
          queue.shift(); saveQueue();
        } else throw new Error(`LIMS ${r.status}`);
      } catch (err) {
        item.tries += 1; saveQueue();
        break; // still offline - try again later
      }
    }
  } finally { flushing = false; }
}
setInterval(flushQueue, 30000);

/* ------------------------------------------------------------------ HL7 (MLLP) */
const VT = '\x0b'; const FS = '\x1c'; const CR = '\r';
const hl7Field = (seg, n) => (seg[0] === 'MSH' ? seg[n - 1] : seg[n]) || '';
const hl7Comp = (v, i = 0) => String(v || '').split('^')[i] || '';
const hl7Time = () => new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);

function hl7Ack(msh, code, text) {
  return [
    `MSH|^~\\&|VELIXA-AGENT|LAB|${hl7Comp(hl7Field(msh, 3))}|${hl7Comp(hl7Field(msh, 4))}|${hl7Time()}||ACK|ACK${Date.now()}|P|2.5`,
    `MSA|${code}|${hl7Field(msh, 10)}|${String(text || '').replace(/[|\r\n]/g, ' ').slice(0, 200)}`,
  ].join(CR) + CR;
}

async function handleHl7(inst, raw, reply) {
  const text = raw.replace(/\r\n|\n/g, '\r');
  const segs = text.split('\r').filter(Boolean).map((s) => s.split('|'));
  const msh = segs.find((s) => s[0] === 'MSH');
  if (!msh) { log('WARN', inst.code, 'HL7 data without MSH ignored'); return; }
  const type = hl7Field(msh, 9);
  st(inst.code).lastMessageAt = new Date().toISOString();

  if (/^ORU/.test(type)) {
    const barcode = (() => { const obr = segs.find((s) => s[0] === 'OBR'); return obr ? (hl7Comp(obr[3]) || hl7Comp(obr[2])) : ''; })();
    try {
      const r = await lims('POST', `/hl7?instrument=${encodeURIComponent(inst.code)}`, { body: text, contentType: 'application/hl7-v2' });
      if (r.status >= 500) throw new Error(`LIMS ${r.status}`);
      st(inst.code).results += 1; st(inst.code).lastResultAt = new Date().toISOString();
      const msa = r.text.split('\r').find((l) => l.startsWith('MSA')) || '';
      log(r.ok ? 'RESULT' : 'WARN', inst.code, `${barcode}: ${msa.split('|').slice(3).join(' ') || r.status}`);
      reply(r.text.includes('MSH') ? r.text : hl7Ack(msh, r.ok ? 'AA' : 'AE', `LIMS ${r.status}`));
    } catch (err) {
      enqueue({ kind: 'hl7', instrument: inst.code, barcode, body: text });
      reply(hl7Ack(msh, 'AA', 'Queued - will be sent to LIMS')); // the analyzer must not resend endlessly
    }
    return;
  }

  if (/^(QRY|QBP)/.test(type)) {
    // Barcode: QRD-8 (QRY^Q02) or QPD-3 (QBP^Q11).
    const qrd = segs.find((s) => s[0] === 'QRD');
    const qpd = segs.find((s) => s[0] === 'QPD');
    const barcode = qrd ? hl7Comp(qrd[8]) : hl7Comp(qpd?.[3]);
    st(inst.code).queries += 1;
    try {
      const r = await lims('GET', `/orders/${encodeURIComponent(barcode)}?instrument=${encodeURIComponent(inst.code)}&format=hl7`);
      if (r.ok) { log('ORDER', inst.code, `${barcode}: order sent to analyzer`); reply(r.text); } else {
        let msg = `LIMS ${r.status}`; try { msg = JSON.parse(r.text).message || msg; } catch { /* text */ }
        log('WARN', inst.code, `${barcode}: ${msg}`); reply(hl7Ack(msh, 'AE', msg));
      }
    } catch (err) { st(inst.code).errors += 1; log('ERROR', inst.code, `${barcode}: LIMS unreachable (${err.message})`); reply(hl7Ack(msh, 'AE', 'LIMS unreachable')); }
    return;
  }
  reply(hl7Ack(msh, 'AA', 'Received'));
}

function attachHl7(socket, inst) {
  let buf = '';
  socket.setEncoding('latin1');
  socket.on('data', (chunk) => {
    buf += chunk;
    let start = buf.indexOf(VT);
    let end = buf.indexOf(FS + CR);
    while (start !== -1 && end !== -1 && end > start) {
      const msg = buf.slice(start + 1, end);
      buf = buf.slice(end + 2);
      handleHl7(inst, msg, (out) => socket.write(VT + out + FS + CR, 'latin1')).catch((e) => log('ERROR', inst.code, e.message));
      start = buf.indexOf(VT); end = buf.indexOf(FS + CR);
    }
    if (buf.length > 1e6) buf = ''; // garbage protection
  });
}

/* ------------------------------------------------------------------ ASTM (E1381 low level + E1394 records) */
const ENQ = 0x05; const ACK = 0x06; const NAK = 0x15; const EOT = 0x04; const STX = 0x02; const ETX = 0x03; const ETB = 0x17;
const checksum = (bytes) => (bytes.reduce((s, b) => (s + b) % 256, 0)).toString(16).toUpperCase().padStart(2, '0');

function astmParse(text) {
  const lines = text.split(/\r\n|\r|\n/).filter(Boolean);
  const h = lines.find((l) => l[0] === 'H');
  const fd = h ? h[1] : '|';
  const rd = h ? h[2] : '\\';
  const cd = h ? h[3] : '^';
  return { lines: lines.map((l) => l.split(fd)), fd, rd, cd };
}

function astmSender(socket, inst) {
  // Sends one message (array of record strings) with ENQ / framed text / EOT, waiting for ACKs.
  const waiters = [];
  const onByte = (b) => { const w = waiters.shift(); if (w) w(b); };
  const waitAck = () => new Promise((resolve) => {
    const t = setTimeout(() => { resolve(null); }, 15000);
    waiters.push((b) => { clearTimeout(t); resolve(b); });
  });
  async function send(records) {
    socket.write(Buffer.from([ENQ]));
    if ((await waitAck()) !== ACK) { log('WARN', inst.code, 'analyzer did not accept ENQ'); socket.write(Buffer.from([EOT])); return false; }
    let fn = 1;
    for (const rec of records) {
      const text = Buffer.from(`${rec}\r`, 'latin1');
      for (let i = 0; i < text.length; i += 240) {
        const part = text.subarray(i, i + 240);
        const last = i + 240 >= text.length;
        const body = Buffer.concat([Buffer.from(String(fn % 8)), part, Buffer.from([last ? ETX : ETB])]);
        const frame = Buffer.concat([Buffer.from([STX]), body, Buffer.from(checksum([...body]) + '\r\n', 'latin1')]);
        let tries = 0; let ok = false;
        while (tries < 6 && !ok) { socket.write(frame); ok = (await waitAck()) === ACK; tries += 1; }
        if (!ok) { log('WARN', inst.code, 'analyzer rejected a frame'); socket.write(Buffer.from([EOT])); return false; }
        fn += 1;
      }
    }
    socket.write(Buffer.from([EOT]));
    return true;
  }
  return { send, onByte, get waiting() { return waiters.length > 0; } };
}

async function handleAstmMessage(inst, text, sender) {
  const { lines, rd, cd } = astmParse(text);
  st(inst.code).lastMessageAt = new Date().toISOString();
  const comp = (v, i) => String(v || '').split(cd)[i] || '';

  // Host query: Q|1|^SPECIMEN||^^^ALL ...
  const q = lines.find((l) => l[0] === 'Q');
  if (q) {
    const barcode = comp(q[2], 1) || comp(q[2], 0);
    st(inst.code).queries += 1;
    let order = null;
    try {
      const r = await lims('GET', `/orders/${encodeURIComponent(barcode)}?instrument=${encodeURIComponent(inst.code)}`);
      if (r.ok) order = JSON.parse(r.text);
      else { let m = `LIMS ${r.status}`; try { m = JSON.parse(r.text).message || m; } catch { /* text */ } log('WARN', inst.code, `${barcode}: ${m}`); }
    } catch (err) { st(inst.code).errors += 1; log('ERROR', inst.code, `${barcode}: LIMS unreachable (${err.message})`); }
    const sex = /^m/i.test(order?.patient?.gender || '') ? 'M' : /^f/i.test(order?.patient?.gender || '') ? 'F' : 'U';
    const tests = order ? [order.test.code, ...order.parameters.map((p) => p.code)].filter(Boolean) : [];
    const universal = [...new Set(order?.parameters?.length ? order.parameters.map((p) => p.code) : tests)].map((c) => `${cd}${cd}${cd}${c}`).join(rd);
    const records = order
      ? [
        `H${'|'}\\^&|||VELIXA-AGENT|||||||P|1`,
        `P|1||${order.patient.umr || ''}||${(order.patient.name || '').replace(/[|\\^&]/g, ' ')}||||${sex}`,
        `O|1|${barcode}||${universal}|R||||||A||||||||||||||O`,
        'L|1|N',
      ]
      : ['H|\\^&|||VELIXA-AGENT|||||||P|1', 'L|1|I']; // I = no information for this specimen
    setTimeout(() => sender.send(records).then((ok) => ok && order && log('ORDER', inst.code, `${barcode}: order sent (${universal.split(rd).length} tests)`)), 300);
    return;
  }

  // Results: O (specimen) followed by R records.
  let barcode = '';
  const samples = [];
  for (const l of lines) {
    if (l[0] === 'O') { barcode = comp(l[2], 0) || comp(l[3], 0); samples.push({ barcode, results: [] }); }
    if (l[0] === 'R' && samples.length) {
      const id = String(l[2] || '').split(cd);
      const code = id[3] || id.find(Boolean) || '';
      samples[samples.length - 1].results.push({ code, value: comp(l[3], 0), unit: comp(l[4], 0), flag: comp(l[6], 0) });
    }
  }
  for (const s of samples.filter((x) => x.results.length)) {
    const body = { instrument: inst.code, barcode: s.barcode, results: s.results };
    try {
      const r = await lims('POST', '/results', { body: JSON.stringify(body), contentType: 'application/json' });
      if (r.status >= 500) throw new Error(`LIMS ${r.status}`);
      let msg = ''; try { msg = JSON.parse(r.text).results?.[0]?.message || ''; } catch { /* text */ }
      st(inst.code).results += 1; st(inst.code).lastResultAt = new Date().toISOString();
      log(r.ok ? 'RESULT' : 'WARN', inst.code, `${s.barcode}: ${msg || r.status}`);
    } catch (err) { enqueue({ kind: 'json', instrument: inst.code, barcode: s.barcode, body }); }
  }
}

function attachAstm(socket, inst) {
  const sender = astmSender(socket, inst);
  let receiving = false; let frames = '';
  let pending = Buffer.alloc(0);
  socket.on('data', (data) => {
    pending = Buffer.concat([pending, data]);
    while (pending.length) {
      const b = pending[0];
      if (sender.waiting && (b === ACK || b === NAK || b === EOT)) { pending = pending.subarray(1); sender.onByte(b); continue; }
      if (b === ENQ) { pending = pending.subarray(1); receiving = true; frames = ''; socket.write(Buffer.from([ACK])); continue; }
      if (b === EOT) {
        pending = pending.subarray(1);
        if (receiving && frames) handleAstmMessage(inst, frames, sender).catch((e) => log('ERROR', inst.code, e.message));
        receiving = false; frames = '';
        continue;
      }
      if (b === STX) {
        const lf = pending.indexOf(0x0a);
        if (lf === -1) break; // wait for the rest of the frame
        const frame = pending.subarray(1, lf + 1); pending = pending.subarray(lf + 1);
        const endIdx = Math.max(frame.lastIndexOf(ETX), frame.lastIndexOf(ETB));
        const body = frame.subarray(0, endIdx + 1);
        const cs = frame.subarray(endIdx + 1, endIdx + 3).toString('latin1');
        if (endIdx < 1 || checksum([...body]) !== cs.toUpperCase()) { socket.write(Buffer.from([NAK])); continue; }
        frames += body.subarray(1, body.length - 1).toString('latin1'); // drop frame number + ETX/ETB
        socket.write(Buffer.from([ACK]));
        continue;
      }
      pending = pending.subarray(1); // stray byte
    }
  });
}

/* ------------------------------------------------------------------ connections */
function stopInstrument(code) {
  const s = servers[code];
  if (!s) return;
  if (s.server) s.server.close();
  if (s.socket) s.socket.destroy();
  if (s.timer) clearTimeout(s.timer);
  for (const c of s.clients || []) c.destroy();
  delete servers[code];
  st(code).state = 'stopped';
}

function startInstrument(inst) {
  stopInstrument(inst.code);
  if (inst.enabled === false) { st(inst.code).state = 'disabled'; return; }
  const attach = (socket) => {
    socket.setKeepAlive(true, 30000);
    st(inst.code).state = 'connected'; st(inst.code).peer = `${socket.remoteAddress}:${socket.remotePort}`;
    log('INFO', inst.code, `analyzer connected from ${st(inst.code).peer}`);
    socket.on('close', () => { st(inst.code).state = inst.role === 'connect' ? 'reconnecting' : 'waiting'; log('INFO', inst.code, 'connection closed'); });
    socket.on('error', (e) => { st(inst.code).errors += 1; log('ERROR', inst.code, e.message); });
    if (inst.protocol === 'ASTM') attachAstm(socket, inst); else attachHl7(socket, inst);
  };
  if (inst.role === 'connect') {
    const entry = { clients: [] };
    servers[inst.code] = entry;
    const dial = () => {
      if (servers[inst.code] !== entry) return;
      st(inst.code).state = 'connecting';
      const socket = net.connect({ host: inst.host, port: Number(inst.port) }, () => attach(socket));
      entry.socket = socket;
      socket.on('close', () => { if (servers[inst.code] === entry) entry.timer = setTimeout(dial, 10000); });
      socket.on('error', () => {});
    };
    dial();
  } else {
    const clients = [];
    const server = net.createServer((socket) => { clients.push(socket); socket.on('close', () => clients.splice(clients.indexOf(socket), 1)); attach(socket); });
    server.on('error', (e) => { st(inst.code).state = 'error'; log('ERROR', inst.code, `port ${inst.port}: ${e.message}`); });
    server.listen(Number(inst.port), '0.0.0.0', () => { st(inst.code).state = 'waiting'; log('INFO', inst.code, `listening on port ${inst.port} (${inst.protocol})`); });
    servers[inst.code] = { server, clients };
  }
}

function startAll() {
  for (const code of Object.keys(servers)) if (!config.instruments.find((i) => i.code === code)) stopInstrument(code);
  for (const inst of config.instruments) startInstrument(inst);
}

/* ------------------------------------------------------------------ status screen (this PC only) */
const PAGE = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Velixa Interface Agent</title><style>
body{font-family:Segoe UI,Arial,sans-serif;margin:0;background:#f1f5f9;color:#0f172a}header{background:#0f766e;color:#fff;padding:14px 20px}
h1{margin:0;font-size:19px}main{max-width:1100px;margin:0 auto;padding:16px}.card{background:#fff;border-radius:10px;padding:14px;margin-bottom:14px;box-shadow:0 1px 3px rgba(0,0,0,.08)}
h2{font-size:15px;margin:0 0 10px}label{display:block;font-size:12px;font-weight:600;color:#334155;margin-bottom:8px}input,select{width:100%;padding:7px;border:1px solid #cbd5e1;border-radius:6px;box-sizing:border-box;font-size:13px}
table{width:100%;border-collapse:collapse;font-size:13px}th,td{text-align:left;padding:6px;border-bottom:1px solid #e2e8f0;vertical-align:top}button{background:#0f766e;color:#fff;border:0;border-radius:6px;padding:7px 12px;cursor:pointer;font-size:13px}
button.sec{background:#e2e8f0;color:#0f172a}.pill{padding:2px 8px;border-radius:99px;font-size:12px;font-weight:600}.connected{background:#dcfce7;color:#166534}.waiting{background:#e0f2fe;color:#075985}
.error,.disabled,.stopped{background:#fee2e2;color:#b91c1c}.connecting,.reconnecting{background:#fef9c3;color:#854d0e}.row{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px;align-items:end}
#log{font-family:Consolas,monospace;font-size:12px;max-height:340px;overflow:auto;background:#0f172a;color:#e2e8f0;padding:8px;border-radius:6px}.RESULT{color:#86efac}.ORDER{color:#93c5fd}.WARN,.QUEUE{color:#fde68a}.ERROR{color:#fca5a5}
.muted{color:#64748b;font-size:12px}</style></head><body><header><h1>Velixa Interface Agent <span style="font-weight:400;font-size:13px">v${VERSION}</span></h1></header><main>
<div class="card"><h2>Connection to Velixa LIMS</h2><div class="row"><label style="grid-column:span 2">LIMS interface address<input id="apiBase"></label>
<label style="grid-column:span 2">API key (Chief Admin &gt; Lab Integration)<input id="apiKey" type="password" placeholder="vlx_..."></label></div>
<button onclick="saveConn()">Save</button> <button class="sec" onclick="testConn()">Test connection</button> <span id="connMsg" class="muted"></span>
<div class="muted" id="queueInfo" style="margin-top:6px"></div></div>
<div class="card"><h2>Analyzers</h2><table><thead><tr><th>Code</th><th>Name</th><th>Protocol</th><th>Connection</th><th>Status</th><th>Results / Queries</th><th></th></tr></thead><tbody id="insts"></tbody></table>
<h2 style="margin-top:14px">Add / edit analyzer</h2><div class="row">
<label>Code (as in LIMS)<input id="i_code" placeholder="XN350"></label><label>Name<input id="i_name" placeholder="Sysmex XN-350"></label>
<label>Protocol<select id="i_protocol"><option>HL7</option><option>ASTM</option></select></label>
<label>Who connects<select id="i_role"><option value="listen">Analyzer connects to this PC</option><option value="connect">This PC connects to analyzer</option></select></label>
<label>Analyzer IP (if this PC connects)<input id="i_host" placeholder="192.168.1.50"></label><label>Port<input id="i_port" placeholder="5000"></label></div>
<button onclick="saveInst()">Save analyzer</button></div>
<div class="card"><h2>Activity</h2><div id="log"></div></div>
<p class="muted">Keep this program running. To start it with Windows: press Win+R, type shell:startup, and put a shortcut to VelixaInterfaceAgent.exe there.</p>
</main><script>
const $=id=>document.getElementById(id);let cfg={};
async function api(p,o){const r=await fetch(p,o);return r.json()}
async function load(){cfg=await api('/api/config');$('apiBase').value=cfg.apiBase;$('apiKey').placeholder=cfg.apiKeySet?'saved (••••'+cfg.apiKeyHint+') - leave empty to keep':'vlx_...';refresh()}
async function refresh(){const s=await api('/api/status');$('insts').innerHTML=s.instruments.map(i=>'<tr><td><b>'+i.code+'</b></td><td>'+(i.name||'')+'</td><td>'+i.protocol+'</td><td>'+(i.role==='connect'?'PC → '+i.host+':'+i.port:'listening on port '+i.port)+'</td><td><span class="pill '+i.status.state+'">'+i.status.state+'</span><div class="muted">'+(i.status.peer||'')+'</div></td><td>'+i.status.results+' / '+i.status.queries+(i.status.lastResultAt?'<div class="muted">last '+new Date(i.status.lastResultAt).toLocaleTimeString()+'</div>':'')+'</td><td><button class="sec" onclick="edit(\\''+i.code+'\\')">Edit</button> <button class="sec" onclick="del(\\''+i.code+'\\')">Remove</button></td></tr>').join('')||'<tr><td colspan=7 class="muted">No analyzers yet - add one below.</td></tr>';
$('queueInfo').textContent=s.queue?s.queue+' result(s) waiting to be sent to LIMS (internet down?) - retried every 30 seconds.':'No results waiting.';
$('log').innerHTML=s.logs.slice().reverse().map(l=>'<div class="'+l.level+'">'+new Date(l.at).toLocaleTimeString()+' '+l.level.padEnd(6)+' '+(l.instrument||'-').padEnd(8)+' '+l.text.replace(/</g,'&lt;')+'</div>').join('')}
function edit(c){const i=cfg.instruments.find(x=>x.code===c);['code','name','protocol','role','host','port'].forEach(k=>$('i_'+k).value=i[k]||'')}
async function saveConn(){cfg=await api('/api/config',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({apiBase:$('apiBase').value,apiKey:$('apiKey').value})});$('apiKey').value='';$('connMsg').textContent='Saved.';load()}
async function testConn(){$('connMsg').textContent='Testing…';const r=await api('/api/test',{method:'POST'});$('connMsg').textContent=r.message}
async function saveInst(){const i={};['code','name','protocol','role','host','port'].forEach(k=>i[k]=$('i_'+k).value.trim());i.code=i.code.toUpperCase();if(!i.code||!i.port)return alert('Code and port are required');
const list=cfg.instruments.filter(x=>x.code!==i.code);list.push({...i,enabled:true});cfg=await api('/api/config',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({instruments:list})});load()}
async function del(c){if(!confirm('Remove '+c+'?'))return;cfg=await api('/api/config',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({instruments:cfg.instruments.filter(x=>x.code!==c)})});load()}
load();setInterval(refresh,3000);
</script></body></html>`;

function publicConfig() {
  return { apiBase: config.apiBase, apiKeySet: !!config.apiKey, apiKeyHint: (config.apiKey || '').slice(-4), instruments: config.instruments };
}

http.createServer(async (req, res) => {
  const send = (code, body, type = 'application/json') => { res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' }); res.end(type === 'application/json' ? JSON.stringify(body) : body); };
  try {
    if (req.method === 'GET' && req.url === '/') return send(200, PAGE, 'text/html; charset=utf-8');
    if (req.method === 'GET' && req.url === '/api/config') return send(200, publicConfig());
    if (req.method === 'GET' && req.url === '/api/status') {
      return send(200, { queue: queue.length, logs: logs.slice(-200), instruments: config.instruments.map((i) => ({ ...i, status: st(i.code) })) });
    }
    if (req.method === 'POST' && req.url === '/api/config') {
      let raw = ''; for await (const c of req) raw += c;
      const body = JSON.parse(raw || '{}');
      if (typeof body.apiBase === 'string' && body.apiBase.trim()) config.apiBase = body.apiBase.trim();
      if (typeof body.apiKey === 'string' && body.apiKey.trim()) config.apiKey = body.apiKey.trim();
      if (Array.isArray(body.instruments)) {
        config.instruments = body.instruments.map((i) => ({
          code: String(i.code || '').toUpperCase(), name: String(i.name || ''), protocol: i.protocol === 'ASTM' ? 'ASTM' : 'HL7',
          role: i.role === 'connect' ? 'connect' : 'listen', host: String(i.host || ''), port: Number(i.port), enabled: i.enabled !== false,
        })).filter((i) => i.code && i.port);
        startAll();
      }
      saveConfig();
      log('INFO', '', 'settings saved');
      return send(200, publicConfig());
    }
    if (req.method === 'POST' && req.url === '/api/test') {
      try {
        const r = await lims('GET', '/orders');
        let msg; try { const j = JSON.parse(r.text); msg = r.ok ? `Connected - ${j.count} pending order(s) in LIMS.` : (j.message || `LIMS ${r.status}`); } catch { msg = `LIMS ${r.status}`; }
        return send(200, { ok: r.ok, message: msg });
      } catch (err) { return send(200, { ok: false, message: `Cannot reach LIMS: ${err.message}` }); }
    }
    return send(404, { message: 'Not found' });
  } catch (err) { return send(500, { message: err.message }); }
}).listen(UI_PORT, '127.0.0.1', () => {
  log('INFO', '', `Velixa Interface Agent ${VERSION} - status screen: http://localhost:${UI_PORT}`);
  if (process.platform === 'win32' && isSea && !process.env.AGENT_NO_BROWSER) {
    require('child_process').exec(`start "" http://localhost:${UI_PORT}`);
  }
});

startAll();
flushQueue();
process.on('uncaughtException', (e) => log('ERROR', '', `unexpected: ${e.message}`));
