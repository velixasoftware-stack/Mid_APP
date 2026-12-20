import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { Icon } from '../components/Icons';
import { formatDateDMY } from '../utils/format';
import api from '../api/client';
import './appHome.css';

const EXPIRY_WARNING_DAYS = 7;

function Svg({ size = 26, children }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      {children}
    </svg>
  );
}
const I = {
  barcode: <Svg><path d="M4 5v14M7 5v14M10 5v14M13 5v14M16 5v14M20 5v14M18 5v14" /></Svg>,
  gear: <Svg><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" /></Svg>,
  report: <Svg><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z" /><path d="M14 3v6h6M8 13h8M8 17h5" /></Svg>,
  chart: <Svg><path d="M4 20h16" /><path d="M6 16v-3M10 16v-6M14 16v-4M18 16V7" /><path d="M5 11l5-4 4 3 5-5" /></Svg>,
  users: <Svg><circle cx="9" cy="8" r="3.2" /><path d="M3 20c0-3.3 2.7-5.5 6-5.5s6 2.2 6 5.5" /><circle cx="17" cy="9" r="2.5" /><path d="M16 14.6c2.8.2 5 2.2 5 5.4" /></Svg>,
  flask: <Svg><path d="M9 3h6M10 3v6L4.5 19a1.5 1.5 0 0 0 1.3 2h12.4a1.5 1.5 0 0 0 1.3-2L14 9V3" /><path d="M7 15h10" /></Svg>,
  rupee: <Svg><path d="M6 4h12M6 9h12M9 4c3.5 0 5 2 5 5s-2.5 5-6 5h-2l7 7" /></Svg>,
  clipboard: <Svg><rect x="5" y="4" width="14" height="17" rx="2" /><path d="M9 4V3h6v1M9 11h6M9 15h3" /><circle cx="16" cy="17" r="2.4" /></Svg>,
  released: <Svg><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h7" /><path d="M14 3v6h6v4M8 13h6M8 17h3" /><path d="M15 19l2 2 4-4" /></Svg>,
  addUser: <Svg><circle cx="10" cy="8" r="3.5" /><path d="M3 20c0-3.6 3-6 7-6 1.2 0 2.3.2 3.3.6" /><path d="M18 14v6M15 17h6" /></Svg>,
  bill: <Svg><path d="M6 3h12v18l-3-2-3 2-3-2-3 2z" /><path d="M9 8h6M9 12h6" /></Svg>,
  clock: <Svg><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></Svg>,
  up: <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><path d="M12 19V5M5 12l7-7 7 7" /></svg>,
  down: <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><path d="M12 5v14M5 12l7 7 7-7" /></svg>,
};

const FEATURES = [
  { label: 'Barcode Tracking', icon: I.barcode },
  { label: 'Analyzer Integration', icon: I.gear },
  { label: 'Digital Reports', icon: I.report },
  { label: 'Revenue & Analytics', icon: I.chart },
];

// Quick actions: each shows only if the user can open its screen.
const ACTIONS = [
  { label: 'Register Patient', to: '/app/billing', screens: ['billing'], icon: I.addUser, tone: 'blue' },
  { label: 'Orders', to: '/app/orders', screens: ['orders', 'billing'], icon: I.bill, tone: 'purple' },
  { label: 'Sample Send', to: '/app/sample-send', screens: ['sample-send', 'lab'], icon: I.barcode, tone: 'green', needsSend: true },
  { label: 'Sample Receiving', to: '/app/barcode-receive', screens: ['barcode-receive', 'lab'], icon: I.barcode, tone: 'green', needsReceive: true },
  { label: 'Enter Results', to: '/app/lab', screens: ['lab'], icon: I.flask, tone: 'amber' },
  { label: 'Pending Tests', to: '/app/pending-tests', screens: ['pending-tests'], icon: I.clock, tone: 'pink' },
  { label: 'View Reports', to: '/app/reports', screens: ['reports'], icon: I.chart, tone: 'sky' },
];

const money = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
const count = (n) => Number(n || 0).toLocaleString('en-IN');

function greeting(hour) {
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

function Change({ value }) {
  if (value == null) return <span className="vh-change vh-flat">No data yesterday</span>;
  const up = value >= 0;
  return (
    <span className={`vh-change ${up ? 'vh-up' : 'vh-down'}`}>
      {up ? I.up : I.down}{up ? '+' : ''}{value}% <em>vs yday</em>
    </span>
  );
}

function StatTile({ tone, icon, label, value, change, note }) {
  return (
    <div className={`vh-stat vh-${tone}`}>
      <span className="vh-stat-icon">{icon}</span>
      <div>
        <div className="vh-stat-label">{label}</div>
        <div className="vh-stat-value">{value}</div>
        {note ? <span className="vh-change vh-flat">{note}</span> : <Change value={change} />}
      </div>
    </div>
  );
}

const STATUS_ROWS = [
  { key: 'completed', label: 'Completed', color: '#14b8a6' },
  { key: 'inProcess', label: 'In Process', color: '#0ea5e9' },
  { key: 'pending', label: 'Pending', color: '#f97316' },
  { key: 'cancelled', label: 'Cancelled', color: '#d946ef' },
];

function Donut({ status }) {
  const total = STATUS_ROWS.reduce((s, r) => s + (status?.[r.key] || 0), 0);
  const R = 70;
  const C = 2 * Math.PI * R;
  let offset = 0;
  return (
    <div className="vh-donut-wrap">
      <svg viewBox="0 0 180 180" className="vh-donut">
        <circle cx="90" cy="90" r={R} fill="none" stroke="#eef2f7" strokeWidth="26" />
        {total > 0 && STATUS_ROWS.map((r) => {
          const len = ((status[r.key] || 0) / total) * C;
          const el = len > 0 && (
            <circle key={r.key} cx="90" cy="90" r={R} fill="none" stroke={r.color} strokeWidth="26"
              strokeDasharray={`${len} ${C - len}`} strokeDashoffset={-offset} transform="rotate(-90 90 90)" />
          );
          offset += len;
          return el;
        })}
        <text x="90" y="88" textAnchor="middle" className="vh-donut-num">{count(total)}</text>
        <text x="90" y="110" textAnchor="middle" className="vh-donut-sub">Tests</text>
      </svg>
      <ul className="vh-legend">
        {STATUS_ROWS.map((r) => {
          const n = status?.[r.key] || 0;
          return (
            <li key={r.key}>
              <span className="vh-dot" style={{ background: r.color }} />
              <span className="vh-legend-label">{r.label}</span>
              <span className="vh-legend-val">{count(n)} <em>({total ? Math.round((n / total) * 100) : 0}%)</em></span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Rounds the chart's top up to a tidy number (e.g. 118,000 -> 125,000). */
function niceMax(v) {
  if (v <= 0) return 1000;
  const p = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 1.25, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}
const shortMoney = (v) => (v >= 1000000 ? `${+(v / 100000).toFixed(1)}L` : v >= 1000 ? `${+(v / 1000).toFixed(1)}K` : String(Math.round(v)));

/** Today's money at a glance, in the welcome card (users who can see money only). */
function RevenueStrip({ r, own }) {
  const cells = [
    { label: 'Gross', value: money(r.gross), sub: `${count(r.bills)} bill${r.bills === 1 ? '' : 's'}`, tone: 'blue' },
    { label: 'Collection', value: money(r.collected), sub: r.outstanding > 0 ? `Due ${money(r.outstanding)}` : 'Nothing due', tone: 'green' },
    { label: 'Net', value: money(r.net), sub: r.tax > 0 ? `incl. GST ${money(r.tax)}` : 'After discount', tone: 'indigo' },
    { label: 'Discount', value: money(r.discount), sub: 'Given at billing', tone: 'amber' },
    { label: 'Post Discount', value: money(r.postDiscount), sub: 'Given after billing', tone: 'orange' },
    { label: 'Cancellation', value: money(r.refunded), sub: `${count(r.cancelledTests)} test${r.cancelledTests === 1 ? '' : 's'} cancelled`, tone: 'red' },
  ];
  return (
    <div className="vh-revenue">
      <div className="vh-revenue-title">Today&apos;s Revenue{own && <span className="vh-own"> · your bills only</span>}</div>
      <div className="vh-revenue-grid">
        {cells.map((c) => (
          <div key={c.label} className={`vh-rev vh-rev-${c.tone}`}>
            <span className="vh-rev-label">{c.label}</span>
            <span className="vh-rev-value">{c.value}</span>
            <span className="vh-rev-sub">{c.sub}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * The welcome card's right side: a drawn lab scene (gradient wave, DNA
 * helix, test tubes) with live "today" chips floating over it.
 */
function WelcomeArt({ stats }) {
  const helix = Array.from({ length: 11 }, (_, i) => {
    const y = 34 + i * 20;
    const dx = Math.sin(i * 0.62) * 34;
    return { y, a: 330 + dx, b: 330 - dx, front: Math.cos(i * 0.62) > 0 };
  });
  const tubes = [
    { x: 432, h: 120, fill: '#38bdf8' },
    { x: 468, h: 92, fill: '#14b8a6' },
    { x: 504, h: 136, fill: '#d946ef' },
    { x: 540, h: 104, fill: '#a78bfa' },
  ];
  return (
    <div className="vh-art" aria-hidden="true">
      <svg viewBox="0 0 640 280" preserveAspectRatio="xMaxYMid slice" className="vh-art-svg">
        <defs>
          <linearGradient id="vhBg" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#0f766e" />
            <stop offset="0.55" stopColor="#0d9488" />
            <stop offset="1" stopColor="#0ea5e9" />
          </linearGradient>
          <linearGradient id="vhGreen" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#14b8a6" />
            <stop offset="1" stopColor="#14b8a6" />
          </linearGradient>
          <linearGradient id="vhGlass" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#ffffff" stopOpacity="0.9" />
            <stop offset="1" stopColor="#e0f2fe" stopOpacity="0.55" />
          </linearGradient>
        </defs>
        {/* blue panel with a curved left edge and a green swoosh */}
        <path d="M150 0 H640 V280 H60 C150 220 90 80 150 0 Z" fill="url(#vhBg)" />
        <path d="M60 280 C150 220 110 90 150 0 L176 0 C128 96 176 222 96 280 Z" fill="url(#vhGreen)" />
        {/* soft dots grid */}
        {Array.from({ length: 6 }, (_, r) => Array.from({ length: 8 }, (__, c) => (
          <circle key={`${r}-${c}`} cx={210 + c * 18} cy={22 + r * 18} r="1.6" fill="#fff" opacity="0.25" />
        )))}
        {/* glow rings */}
        <circle cx="330" cy="140" r="118" fill="none" stroke="#fff" strokeOpacity="0.12" strokeWidth="18" />
        <circle cx="330" cy="140" r="78" fill="#fff" opacity="0.06" />
        {/* DNA helix */}
        {helix.map((h) => (
          <g key={h.y}>
            <line x1={h.a} y1={h.y} x2={h.b} y2={h.y} stroke="#fff" strokeOpacity="0.45" strokeWidth="2" />
            <circle cx={h.a} cy={h.y} r={h.front ? 6 : 4} fill={h.front ? '#a5f3fc' : '#99f6e4'} />
            <circle cx={h.b} cy={h.y} r={h.front ? 4 : 6} fill={h.front ? '#99f6e4' : '#a5f3fc'} />
          </g>
        ))}
        {/* test tubes in a rack */}
        {tubes.map((t) => (
          <g key={t.x}>
            <rect x={t.x} y={250 - t.h} width="24" height={t.h} rx="12" fill="url(#vhGlass)" />
            <rect x={t.x + 3} y={250 - t.h * 0.55} width="18" height={t.h * 0.55 - 3} rx="9" fill={t.fill} opacity="0.9" />
            <rect x={t.x - 2} y={244 - t.h} width="28" height="9" rx="3" fill="#fff" />
          </g>
        ))}
        <rect x="418" y="222" width="160" height="14" rx="5" fill="#fff" opacity="0.95" />
        <rect x="426" y="236" width="8" height="24" rx="2" fill="#fff" opacity="0.7" />
        <rect x="562" y="236" width="8" height="24" rx="2" fill="#fff" opacity="0.7" />
        {/* sparkles */}
        <path d="M600 40 l4 10 10 4 -10 4 -4 10 -4 -10 -10 -4 10 -4z" fill="#fff" opacity="0.8" />
        <path d="M250 214 l3 7 7 3 -7 3 -3 7 -3 -7 -7 -3 7 -3z" fill="#fff" opacity="0.6" />
      </svg>
      {/* live chips over the scene */}
      <div className="vh-chip vh-chip-1">
        <span className="vh-chip-dot vh-chip-green" />
        <div><b>{count(stats.reportsReleased?.value)}</b><small>Reports released today</small></div>
      </div>
      <div className="vh-chip vh-chip-2">
        <span className="vh-chip-dot vh-chip-amber" />
        <div><b>{count(stats.pendingResults?.value)}</b><small>Awaiting results</small></div>
      </div>
    </div>
  );
}
const dayLabel = (d) => new Date(`${d}T00:00:00`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });

function TrendChart({ points }) {
  const W = 460; const H = 240; const L = 52; const Rr = 26; const T = 32; const B = 30;
  const max = niceMax(Math.max(...points.map((p) => p.amount)));
  const x = (i) => L + (i * (W - L - Rr)) / (points.length - 1);
  const y = (v) => T + (1 - v / max) * (H - T - B);
  const line = points.map((p, i) => `${i ? 'L' : 'M'}${x(i)},${y(p.amount)}`).join(' ');
  const area = `${line} L${x(points.length - 1)},${y(0)} L${x(0)},${y(0)} Z`;
  const last = points[points.length - 1];
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * max);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="vh-trend">
      <defs>
        <linearGradient id="vhArea" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#14b8a6" stopOpacity="0.28" />
          <stop offset="1" stopColor="#14b8a6" stopOpacity="0.03" />
        </linearGradient>
      </defs>
      {ticks.map((t) => (
        <g key={t}>
          <line x1={L} x2={W - Rr} y1={y(t)} y2={y(t)} stroke="#eef2f7" />
          <text x={L - 8} y={y(t) + 4} textAnchor="end" className="vh-axis">{shortMoney(t)}</text>
        </g>
      ))}
      <path d={area} fill="url(#vhArea)" />
      <path d={line} fill="none" stroke="#0d9488" strokeWidth="2.5" strokeLinejoin="round" />
      {points.map((p, i) => (
        <g key={p.date}>
          <circle cx={x(i)} cy={y(p.amount)} r="4" fill="#0d9488" stroke="#fff" strokeWidth="1.5"><title>{`${dayLabel(p.date)}: ${money(p.amount)}`}</title></circle>
          <text x={x(i)} y={H - 8} textAnchor="middle" className="vh-axis">{dayLabel(p.date)}</text>
        </g>
      ))}
      <g transform={`translate(${Math.min(x(points.length - 1), W - Rr - 40)},${Math.max(y(last.amount) - 26, 4)})`}>
        <rect x="-44" y="0" width="88" height="20" rx="6" fill="#0d9488" />
        <text x="0" y="14" textAnchor="middle" className="vh-tip">{money(last.amount)}</text>
      </g>
    </svg>
  );
}

/**
 * The lab's home page (dashboard): a welcome card with the lab's own name,
 * today's figures, today's test status, 7 days of collections and quick
 * actions for the screens this user can open.
 */
export default function AppHome() {
  const { auth } = useAuth();
  const navigate = useNavigate();
  const [stats, setStats] = useState(null);
  const [subInfo, setSubInfo] = useState(null);
  const [needReceive, setNeedReceive] = useState(!!auth?.client?.requireBarcodeReceive);
  const [needSend, setNeedSend] = useState(false); // tests routed to another center: Sample Send
  const now = new Date();

  useEffect(() => {
    api.get('/dashboard/home').then((r) => setStats(r.data)).catch(() => setStats(false));
    api.get('/billing-settings').then((r) => { setNeedReceive(!!(r.data.barcodeReceiveActive ?? r.data.requireBarcodeReceive)); setNeedSend(!!r.data.sampleSendActive); }).catch(() => {});
  }, []);
  useEffect(() => {
    api.get('/payments/status').then((r) => setSubInfo(r.data)).catch(() => {});
  }, [auth?.client?.paymentStatus, auth?.lastPaymentAt]);

  const user = auth?.user;
  const can = (keys) => user?.isAdmin || keys.some((k) => (user?.screens || []).includes(k));
  const actions = ACTIONS.filter((a) => can(a.screens) && (!a.needsReceive || needReceive) && (!a.needsSend || needSend));

  let expiryBanner = null;
  if (subInfo) {
    const toDate = new Date(subInfo.status === 'PAID' ? (subInfo.paidThrough || subInfo.toDate) : subInfo.toDate);
    const daysLeft = Math.ceil((toDate - now) / (1000 * 60 * 60 * 24));
    const formattedDate = toDate.toLocaleDateString();
    if (subInfo.status !== 'PAID') {
      expiryBanner = { tone: 'expired', text: daysLeft < 0
        ? `Your subscription expired ${Math.abs(daysLeft)} day(s) ago, on ${formattedDate}.`
        : `Your subscription payment is pending — due ${formattedDate}.` };
    } else if (daysLeft <= EXPIRY_WARNING_DAYS) {
      expiryBanner = { tone: 'warning', text: `Your subscription expires in ${daysLeft} day${daysLeft === 1 ? '' : 's'}, on ${formattedDate}.` };
    }
  }

  const s = stats || {};
  const dateStr = now.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

  return (
    <div className="vh">
      {expiryBanner && (
        <div className={`expiry-banner expiry-banner-${expiryBanner.tone}`}>
          <Icon name="calendar" size={18} />
          <span>{expiryBanner.text} {user?.isAdmin ? <>Use <strong>Pay in Advance</strong> above to keep access uninterrupted.</> : 'Please ask your lab admin to renew.'}</span>
        </div>
      )}

      <section className="vh-welcome-card">
      <div className="vh-welcome">
        <div className="vh-welcome-text">
          <div className="vh-welcome-to">Welcome to</div>
          <h1 className="vh-lab-name">{auth?.client?.clientName || 'your lab'}</h1>
          <div className="vh-tagline">Laboratory Management System</div>
          <div className="vh-underline" />
          <div className="vh-greet">{greeting(now.getHours())}</div>
          <div className="vh-meta">
            {dateStr}
            {subInfo?.status === 'PAID' && (subInfo.paidThrough || subInfo.toDate) && <> · Paid through {formatDateDMY(subInfo.paidThrough || subInfo.toDate)}</>}
          </div>
          {!s.revenue && (
            <div className="vh-features">
              {FEATURES.map((f) => (
                <div key={f.label} className="vh-feature">{f.icon}<span>{f.label}</span></div>
              ))}
            </div>
          )}
        </div>
        <WelcomeArt stats={stats || {}} />
      </div>
      {s.revenue && <RevenueStrip r={s.revenue} own={s.financeScope === 'own'} />}
      </section>

      {stats === false && <p className="error-text">Could not load today&apos;s figures.</p>}

      <section className="vh-stats">
        {/* Each figure only for roles allowed to see it (the server leaves the others out). */}
        {s.patientsToday !== null && <StatTile tone="blue" icon={I.users} label="Patients Today" value={count(s.patientsToday?.value)} change={s.patientsToday?.change} />}
        {s.testsToday !== null && <StatTile tone="purple" icon={I.flask} label="Tests Today" value={count(s.testsToday?.value)} change={s.testsToday?.change} />}
        {s.collectionsToday !== null && (
          <StatTile tone="green" icon={I.rupee} label="Collections Today" value={money(s.collectionsToday?.value)} change={s.collectionsToday?.change} />
        )}
        {s.pendingResults !== null && <StatTile tone="pink" icon={I.clipboard} label="Pending Results" value={count(s.pendingResults?.value)} note="Awaiting results" />}
        {s.reportsReleased !== null && <StatTile tone="amber" icon={I.released} label="Reports Released" value={count(s.reportsReleased?.value)} change={s.reportsReleased?.change} />}
      </section>

      <section className={`vh-panels${[s.testStatus, s.collectionsTrend].filter((x) => x !== null && x !== undefined).length === 2 ? '' : [s.testStatus, s.collectionsTrend].some((x) => x) ? ' vh-panels-2' : ' vh-panels-1'}`}>
        {s.testStatus !== null && (
          <div className="vh-panel">
            <h3>Test Status <span>Today</span></h3>
            <Donut status={s.testStatus} />
          </div>
        )}
        {s.collectionsTrend && (
          <div className="vh-panel">
            <h3>Collections Trend <span>(Last 7 Days)</span></h3>
            <TrendChart points={s.collectionsTrend} />
          </div>
        )}
        <div className="vh-panel">
          <h3>Quick Actions</h3>
          {actions.length ? (
            <div className="vh-actions">
              {actions.map((a) => (
                <button key={a.label} type="button" className={`vh-action vh-${a.tone}`} onClick={() => navigate(a.to)}>
                  {a.icon}<span>{a.label}</span>
                </button>
              ))}
            </div>
          ) : <p className="cell-sub">Your role has no quick actions. Use the menu on the left.</p>}
        </div>
      </section>
    </div>
  );
}
