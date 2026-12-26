import { useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import PaymentPendingModal from './PaymentPendingModal';
import Announcements from './Announcements';
import { Icon } from './Icons';
import api from '../api/client';

// Every screen a client-side role can be granted, keyed by the same screen
// key the backend's RoleScreenDefault/ClientRoleScreen tables use. `group`
// controls which labelled section of the sidebar it's rendered under.
export const SCREEN_CATALOG = [
  { key: 'billing', to: '/app/billing', label: 'Order Creation', icon: 'billing', group: 'Front Office' },
  { key: 'orders', to: '/app/orders', label: 'Orders', icon: 'orders', group: 'Front Office' },
  // Laboratory holds the workflow step tabs too, so any of their screens opens it.
  { key: 'lab', to: '/app/lab', label: 'Laboratory Worklist', icon: 'lab', group: 'Laboratory', anyOf: ['lab', 'barcode-receive', 'sample-send', 'wf-collection', 'wf-accession', 'wf-grossing', 'wf-result-entry', 'wf-quality-review', 'wf-doctor-approval'] },
  // A tab inside Laboratory (and its own page at /app/barcode-receive), not a menu item.
  { key: 'barcode-receive', to: '/app/barcode-receive', label: 'Sample Receiving', icon: 'lab', group: 'Laboratory', nav: false },
  // Sample Send: a Laboratory tab (and /app/sample-send) for labs whose tests are processed at another center.
  { key: 'sample-send', to: '/app/sample-send', label: 'Sample Send', icon: 'lab', group: 'Laboratory', nav: false },
  // Test-group workflow step screens - shown when a workflow uses the step (see Workflow Configuration).
  { key: 'wf-collection', to: '/app/wf/collection', label: 'Sample Collection', icon: 'lab', group: 'Workflow', step: 'COLLECTION', nav: false },
  { key: 'wf-accession', to: '/app/wf/accession', label: 'Accession', icon: 'invoice', group: 'Workflow', step: 'ACCESSION', nav: false },
  { key: 'wf-grossing', to: '/app/wf/grossing', label: 'Grossing', icon: 'edit', group: 'Workflow', step: 'GROSSING', nav: false },
  { key: 'wf-result-entry', to: '/app/wf/result-entry', label: 'Result Entry', icon: 'orders', group: 'Workflow', step: 'RESULT_ENTRY', nav: false },
  { key: 'wf-quality-review', to: '/app/wf/quality-review', label: 'Quality Review', icon: 'check', group: 'Workflow', step: 'QUALITY_REVIEW', nav: false },
  { key: 'wf-doctor-approval', to: '/app/wf/doctor-approval', label: 'Doctor Approval', icon: 'user', group: 'Workflow', step: 'DOCTOR_APPROVAL', nav: false },
  { key: 'pending-tests', to: '/app/pending-tests', label: 'Pending Tests', icon: 'clock', group: 'Laboratory' },
  // Analyser Interface module (Chief Admin): the lab's own analyser / machine result setup.
  { key: 'analyzer-setup', to: '/app/analyzer-setup', label: 'Analyser & Barcode Setup', icon: 'masters', group: 'Laboratory', analyzer: true },
  // Radiology module (tests with Test Master "Is Radiology") - shown for labs that have such tests.
  { key: 'rad-prep', to: '/app/radiology/preparation', label: 'Patient Preparation', icon: 'check', group: 'Radiology', radiology: true, nav: false },
  { key: 'rad-acquisition', to: '/app/radiology/acquisition', label: 'Image Acquisition', icon: 'lab', group: 'Radiology', radiology: true, nav: false },
  { key: 'rad-reporting', to: '/app/radiology/reporting', label: 'Radiologist Reporting', icon: 'edit', group: 'Radiology', radiology: true, nav: false },
  { key: 'rad-approval', to: '/app/radiology/authentication', label: 'Report Authentication', icon: 'reports', group: 'Radiology', radiology: true, nav: false },
  { key: 'rad-queue', to: '/app/radiology/token-queue', label: 'Token Queue', icon: 'team', group: 'Radiology', radiology: true, nav: false },
  { key: 'rad-display', to: '/app/radiology/display', label: 'Token Display (TV)', icon: 'home', group: 'Radiology', radiology: true },
  { key: 'rad-patients', to: '/app/radiology/patients', label: 'Radiology Patients', icon: 'user', group: 'Radiology', radiology: true, nav: false },
  { key: 'rad-setup', to: '/app/radiology/setup', label: 'Radiology Setup', icon: 'masters', group: 'Radiology', radiology: true },
  { key: 'rad-revoke', label: 'Radiology: Revoke Report', group: 'Radiology', nav: false, radiology: true },
  // Microbiology: the culture workflow (tests with Test Master "Is Culture") - shown for labs that have such tests.
  { key: 'mb-worklist', to: '/app/microbiology?step=WORKLIST', label: 'Culture Worklist & Processing', icon: 'lab', group: 'Microbiology', culture: true, nav: false },
  { key: 'mb-result', to: '/app/microbiology?step=RESULT', label: 'Culture & AST Result Entry', icon: 'edit', group: 'Microbiology', culture: true, nav: false },
  { key: 'mb-verify', to: '/app/microbiology?step=VERIFY', label: 'Culture Verification', icon: 'check', group: 'Microbiology', culture: true, nav: false },
  { key: 'mb-authenticate', label: 'Culture Authentication & Release', group: 'Microbiology', culture: true, nav: false },
  { key: 'mb-setup', to: '/app/microbiology/setup', label: 'Culture Setup', icon: 'masters', group: 'Microbiology', culture: true },
  // Histopathology: the case life cycle (tests with Test Master "Is Histopathology") - shown for labs that have such tests.
  { key: 'hp-worklist', to: '/app/histopathology?step=WORKLIST', label: 'Case Worklist', icon: 'lab', group: 'Histopathology', histo: true },
  { key: 'hp-accession', to: '/app/histopathology?step=ACCESSION', label: 'Accessioning & Gross', icon: 'edit', group: 'Histopathology', histo: true },
  { key: 'hp-processing', to: '/app/histopathology?step=PROCESSING', label: 'Tissue Processing & Slides', icon: 'lab', group: 'Histopathology', histo: true },
  { key: 'hp-report', to: '/app/histopathology?step=REPORT', label: 'Slide Review & Reporting', icon: 'reports', group: 'Histopathology', histo: true, anyOf: ['hp-verify', 'hp-authenticate'] },
  { key: 'hp-verify', label: 'Histopathology Verification', group: 'Histopathology', histo: true, nav: false },
  { key: 'hp-authenticate', label: 'Histopathology Authentication & Release', group: 'Histopathology', histo: true, nav: false },
  { key: 'reports', to: '/app/reports', label: 'Reports', icon: 'reports', group: 'Manager' },
  { key: 'report-branding', to: '/app/report-branding', label: 'Report Branding', icon: 'branding', group: 'Manager' },
  { key: 'payor-invoices', to: '/app/payor-invoices', label: 'Payor Invoices', icon: 'invoice', group: 'Manager' },
  { key: 'doctor-commission', to: '/app/doctor-commission', label: 'Doctor Commission', icon: 'percent', group: 'Manager' },
  { key: 'test-parameters', to: '/app/test-parameters', label: 'Test Parameters', icon: 'masters', group: 'Manager' },
  { key: 'masters', to: '/app/masters', label: 'Masters & Pricing', icon: 'masters', group: 'Admin' },
  { key: 'payors', to: '/app/payors', label: 'Payors', icon: 'building', group: 'Admin' },
  { key: 'tickets', to: '/app/tickets', label: 'Tickets', icon: 'tickets', group: 'General' },
  // Not a menu item: lets a role change the Orders screen's settings.
  { key: 'order-settings', label: 'Order Settings', group: 'Manager', nav: false },
  // Orders > Edit: each action its own permission (not menu items).
  { key: 'order-edit', label: 'Edit Order', group: 'Front Office', nav: false },
  { key: 'order-add-tests', label: 'Edit Order: Add Tests', group: 'Front Office', nav: false },
  { key: 'order-edit-patient', label: 'Edit Order: Change Patient Details', group: 'Front Office', nav: false },
  { key: 'order-due-collection', label: 'Edit Order: Due Collection', group: 'Front Office', nav: false },
  { key: 'order-refund', label: 'Edit Order: Cancel Test / Refund', group: 'Front Office', nav: false },
  { key: 'order-post-discount', label: 'Edit Order: Post-billing Discount', group: 'Front Office', nav: false },
  // Without it, Dashboard money and money reports show only the user's own bills.
  { key: 'finance-all', label: 'Finance: All Users (everyone\'s bills and collections)', group: 'Manager', nav: false },
];

// Extra menu items that ride on a screen above (same key) or are ADMIN only.
const EXTRA_NAV = [
  // Radiology's step screens are tabs inside one Radiology page (like Laboratory), so any of them opens it.
  { key: 'radiology', to: '/app/radiology', label: 'Radiology Worklist', icon: 'lab', group: 'Radiology', radiology: true, before: 'rad-display', anyOf: ['rad-patients', 'rad-prep', 'rad-acquisition', 'rad-reporting', 'rad-approval', 'rad-queue'] },
  // Microbiology's step screens are tabs inside one page, so any of them opens it.
  { key: 'microbiology', to: '/app/microbiology', label: 'Microbiology Worklist', icon: 'lab', group: 'Microbiology', culture: true, before: 'mb-setup', anyOf: ['mb-worklist', 'mb-result', 'mb-verify', 'mb-authenticate'] },
  { key: 'masters', to: '/app/test-master', label: 'Test Master', icon: 'masters', group: 'Admin' },
  { key: 'masters', to: '/app/patient-titles', label: 'Patient Titles', icon: 'user', group: 'Admin' },
  { key: 'masters', to: '/app/test-removal', label: 'Test Removal', icon: 'close', group: 'Admin' },
  { adminOnly: true, to: '/app/locations', label: 'Locations', icon: 'pin', group: 'Admin' },
  { adminOnly: true, to: '/app/processing-locations', label: 'Test Processing Locations', icon: 'lab', group: 'Admin' },
  { adminOnly: true, to: '/app/workflow-config', label: 'Workflow Configuration', icon: 'branding', group: 'Admin' },
  { adminOnly: true, to: '/app/departments', label: 'Departments', icon: 'branding', group: 'Admin' },
  { adminOnly: true, to: '/app/users', label: 'Users', icon: 'team', group: 'Admin' },
  { adminOnly: true, to: '/app/roles', label: 'Roles & Screens', icon: 'branding', group: 'Admin' },
];

const NAV_GROUP_ORDER = ['Front Office', 'Laboratory', 'Microbiology', 'Histopathology', 'Radiology', 'Workflow', 'Manager', 'Admin', 'General'];

/** "Front Office" -> "front-office", so each group can carry its own accent color in CSS. */
function groupSlug(label) {
  return label.toLowerCase().replace(/\s+/g, '-');
}

/** "Dr Asha Rao" -> "AR" for the menu's user card. */
function userInitials(name) {
  const w = String(name || '?').replace(/^(dr|mr|mrs|ms)\.?\s+/i, '').split(/\s+/).filter(Boolean);
  return ((w[0]?.[0] || '?') + (w[1]?.[0] || '')).toUpperCase();
}

/** "Admin", or the user's role names ("Lab User + Manager"). */
function roleLabel(user) {
  if (user?.isAdmin) return 'Admin';
  const names = (user?.roles || []).map((r) => (typeof r === 'string' ? r : r?.name)).filter(Boolean)
    .map((r) => r.toLowerCase().replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()));
  return names.join(' + ') || 'User';
}

/** Buckets a filtered link list into the labelled sections the sidebar renders, in a fixed order, dropping empty sections. */
function groupNavLinks(links) {
  const byGroup = new Map();
  for (const item of links) {
    if (!byGroup.has(item.group)) byGroup.set(item.group, []);
    byGroup.get(item.group).push(item);
  }
  return NAV_GROUP_ORDER.map((label) => ({ label, items: byGroup.get(label) || [] })).filter((g) => g.items.length > 0);
}

function initial(name) {
  return (name || '?').trim().charAt(0).toUpperCase() || '?';
}

function useClock() {
  const [now, setNow] = useState(new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);
  return now;
}

function TopbarClock() {
  const now = useClock();
  const dateStr = now.toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' });
  const timeStr = now.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  return (
    <div className="topbar-center">
      <div className="topbar-clock">
        <Icon name="clock" size={14} />
        <span>{dateStr} · {timeStr}</span>
      </div>
    </div>
  );
}

function TopbarUser({ name, meta }) {
  return (
    <div className="topbar-user">
      <div className="topbar-user-info">
        <div className="name">{name}</div>
        {meta && <div className="meta">{meta}</div>}
      </div>
      <div className="avatar-circle">{initial(name)}</div>
    </div>
  );
}

function SidebarBrand({ title, subtitle }) {
  return (
    <div className="sidebar-brand">
      <div className="mark-icon"><Icon name="lab" size={18} /></div>
      <div className="sidebar-brand-text">
        {title}
        {subtitle && <span>{subtitle}</span>}
      </div>
    </div>
  );
}

/** The lab's own name in the logo's place. */
function LabBrand({ name, location }) {
  const initials = (name || 'Lab').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  return (
    <div className="lab-brand">
      <div className="lab-brand-mark" title={name}>{initials}</div>
      <div className="lab-brand-text">
        <div className="lab-brand-name" title={name}>{name || 'Your Lab'}</div>
        <div className="lab-brand-sub">{location ? `Laboratory Information System · ${location}` : 'Laboratory Information System'}</div>
      </div>
    </div>
  );
}

/** A menu section's title with + / − to open or close its items. */
function GroupHeader({ label, closed, onToggle }) {
  return (
    <button type="button" className="nav-group-label nav-group-toggle" aria-expanded={!closed}
      onClick={(e) => { e.stopPropagation(); onToggle(label); }} title={closed ? `Show ${label}` : `Hide ${label}`}>
      <span>{label}</span>
      <span className="nav-group-sign" aria-hidden="true">{closed ? '+' : '−'}</span>
    </button>
  );
}

const SearchGlyph = () => (
  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg>
);

// The built-in roles' default screens (the server's own copy decides access).
/** The screen list for this lab's role pages - Radiology screens only when the
 * Chief Admin switched the Radiology module on for the lab. */
export function useScreenCatalog() {
  const [radOn, setRadOn] = useState(false);
  const [cultureOn, setCultureOn] = useState(false);
  const [histoOn, setHistoOn] = useState(false);
  const [analyzerOn, setAnalyzerOn] = useState(false);
  useEffect(() => { api.get('/billing-settings').then((r) => { setRadOn(!!r.data.radiologyActive); setCultureOn(!!r.data.cultureActive); setHistoOn(!!r.data.histoActive); setAnalyzerOn(!!r.data.analyzerActive); }).catch(() => {}); }, []);
  return SCREEN_CATALOG.filter((s) => (!s.radiology || radOn) && (!s.culture || cultureOn) && (!s.histo || histoOn) && (!s.analyzer || analyzerOn));
}

export const DEFAULT_ROLE_SCREENS = {
  FRONT_OFFICE: ['billing', 'orders', 'pending-tests', 'order-edit', 'order-add-tests', 'order-edit-patient', 'order-due-collection'],
  LAB_USER: ['lab', 'pending-tests', 'barcode-receive', 'sample-send', 'wf-collection', 'wf-accession', 'wf-grossing', 'wf-result-entry'],
  MANAGER: ['finance-all', 'order-edit', 'order-add-tests', 'order-edit-patient', 'order-due-collection', 'order-refund', 'order-post-discount', 'wf-quality-review', 'wf-doctor-approval', 'reports', 'tickets', 'report-branding', 'payor-invoices', 'test-parameters', 'orders', 'pending-tests', 'doctor-commission'],
  MASTER_MANAGER: ['masters', 'payors'],
  MARKETING: [], // a lab's sales person (Sales Person on Ref Doctors / Payors)
};

/**
 * The menu for a signed-in lab user: the screens their roles give them
 * (built-in or created by the lab). ADMIN sees every screen, plus Users and Roles.
 */
/** A menu link with ?step= (a tab of a page) is active only on that tab. */
function stepMatches(to, search) {
  const want = new URLSearchParams(to.split('?')[1] || '').get('step');
  if (!want) return true;
  const at = new URLSearchParams(search).get('step');
  return at ? at === want : want === 'WORKLIST';
}

export function getNavLinks(user) {
  const isAdmin = !!user?.isAdmin;
  const mine = new Set(user?.screens || []);
  // An extra item with before: sits just above that screen in the menu.
  const all = [...SCREEN_CATALOG];
  for (const x of EXTRA_NAV) {
    const at = x.before ? all.findIndex((s) => s.key === x.before) : -1;
    if (at >= 0) all.splice(at, 0, x); else all.push(x);
  }
  return all
    .filter((s) => s.nav !== false)
    .filter((s) => (s.adminOnly ? isAdmin : isAdmin || mine.has(s.key) || (s.anyOf || []).some((k) => mine.has(k))));
}

export function ChiefAdminLayout() {
  const { auth, logout } = useAuth();
  const roles = auth?.user?.roles || [];
  const isAdmin = roles.includes('ADMIN');
  const isSales = !isAdmin && roles.some((r) => r === 'MARKETING' || r === 'MARKETING_LEAD');
  const [navOpen, setNavOpen] = useState(false);
  // A sales role's menu: the screens ADMIN gave it (Chief Admin > Sales Role Screens).
  const [salesScreens, setSalesScreens] = useState([]);
  useEffect(() => {
    if (!isSales) return;
    api.get('/chief-admin-role-screens/mine').then((r) => setSalesScreens(r.data.screens || [])).catch(() => setSalesScreens([]));
  }, [isSales]);
  const hasScreen = (key) => salesScreens.includes(key);

  return (
    <div className="app-shell">
      <div className={`sidebar-overlay${navOpen ? ' open' : ''}`} onClick={() => setNavOpen(false)} />
      <aside className={`sidebar${navOpen ? ' open' : ''}`}>
        <SidebarBrand title="Chief Admin" subtitle="Control Center" />
        <nav onClick={() => setNavOpen(false)}>
          <NavLink to="/chief-admin" end><Icon name="dashboard" size={17} /><span>Dashboard</span></NavLink>
          {isAdmin && (
            <div className="nav-group nav-group-administration">
              <div className="nav-group-label">Administration</div>
              <NavLink to="/chief-admin/clients/new"><Icon name="building" size={17} /><span>Create Client</span></NavLink>
              <NavLink to="/chief-admin/masters"><Icon name="masters" size={17} /><span>Test Master</span></NavLink>
              <NavLink to="/chief-admin/workflow"><Icon name="branding" size={17} /><span>Workflow Configuration</span></NavLink>
              <NavLink to="/chief-admin/patient-titles"><Icon name="user" size={17} /><span>Patient Titles</span></NavLink>
              <NavLink to="/chief-admin/test-removal"><Icon name="close" size={17} /><span>Test Removal</span></NavLink>
              <NavLink to="/chief-admin/removed-parameters"><Icon name="masters" size={17} /><span>Removed Parameters</span></NavLink>
              <NavLink to="/chief-admin/data-reset"><Icon name="trash" size={17} /><span>Client Data Reset</span></NavLink>
              <NavLink to="/chief-admin/users"><Icon name="team" size={17} /><span>Team</span></NavLink>
              <NavLink to="/chief-admin/team-passwords"><Icon name="lock" size={17} /><span>Reset Passwords</span></NavLink>
              <NavLink to="/chief-admin/tickets"><Icon name="tickets" size={17} /><span>Tickets</span></NavLink>
              <NavLink to="/chief-admin/integrations"><Icon name="plug" size={17} /><span>Integrations</span></NavLink>
              <NavLink to="/chief-admin/client-messaging"><Icon name="plug" size={17} /><span>Client Messaging</span></NavLink>
              <NavLink to="/chief-admin/lab-integration"><Icon name="lab" size={17} /><span>Lab Integration</span></NavLink>
              <NavLink to="/chief-admin/sales-dashboard"><Icon name="reports" size={17} /><span>Sales Dashboard</span></NavLink>
              <NavLink to="/chief-admin/role-screen-defaults"><Icon name="branding" size={17} /><span>Role Screen Defaults</span></NavLink>
              <NavLink to="/chief-admin/sales-role-screens"><Icon name="branding" size={17} /><span>Sales Role Screens</span></NavLink>
              <NavLink to="/chief-admin/announcements"><Icon name="sparkle" size={17} /><span>Login Captions</span></NavLink>
            </div>
          )}
          {/* MARKETING / MARKETING LEAD: their own clients only, and only the
              screens ADMIN gave their role (Sales Role Screens). */}
          {isSales && (salesScreens.length > 0 || roles.includes('MARKETING_LEAD')) && (
            <div className="nav-group nav-group-administration">
              <div className="nav-group-label">Sales</div>
              {hasScreen('create-client') && <NavLink to="/chief-admin/clients/new"><Icon name="building" size={17} /><span>Create Client</span></NavLink>}
              {hasScreen('masters') && <NavLink to="/chief-admin/masters"><Icon name="masters" size={17} /><span>Test Master</span></NavLink>}
              {hasScreen('patient-titles') && <NavLink to="/chief-admin/patient-titles"><Icon name="user" size={17} /><span>Patient Titles</span></NavLink>}
              {hasScreen('test-removal') && <NavLink to="/chief-admin/test-removal"><Icon name="close" size={17} /><span>Test Removal</span></NavLink>}
              {hasScreen('removed-parameters') && <NavLink to="/chief-admin/removed-parameters"><Icon name="masters" size={17} /><span>Removed Parameters</span></NavLink>}
              {hasScreen('data-reset') && <NavLink to="/chief-admin/data-reset"><Icon name="trash" size={17} /><span>Client Data Reset</span></NavLink>}
              {hasScreen('team-view') && <NavLink to="/chief-admin/users"><Icon name="team" size={17} /><span>Team</span></NavLink>}
              {hasScreen('team-passwords') && <NavLink to="/chief-admin/team-passwords"><Icon name="lock" size={17} /><span>Reset Passwords</span></NavLink>}
              {hasScreen('tickets') && <NavLink to="/chief-admin/tickets"><Icon name="tickets" size={17} /><span>Tickets</span></NavLink>}
              {hasScreen('integrations') && <NavLink to="/chief-admin/integrations"><Icon name="plug" size={17} /><span>Integrations</span></NavLink>}
              {hasScreen('sales-dashboard') && <NavLink to="/chief-admin/sales-dashboard"><Icon name="reports" size={17} /><span>Sales Dashboard</span></NavLink>}
              {hasScreen('role-screen-defaults') && <NavLink to="/chief-admin/role-screen-defaults"><Icon name="branding" size={17} /><span>Role Screen Defaults</span></NavLink>}
              {hasScreen('announcements') && <NavLink to="/chief-admin/announcements"><Icon name="sparkle" size={17} /><span>Login Captions</span></NavLink>}
              {/* Analyzer interface + barcode labels: Marketing Lead only (and Admin above). */}
              {roles.includes('MARKETING_LEAD') && <NavLink to="/chief-admin/lab-integration"><Icon name="lab" size={17} /><span>Lab Integration</span></NavLink>}
            </div>
          )}
          <div className="nav-group-label">Account</div>
          <div className="nav-group nav-group-account">
            <NavLink to="/chief-admin/reset-password"><Icon name="lock" size={17} /><span>My Password</span></NavLink>
          </div>
        </nav>
        <div className="sidebar-footer-brand">
          <img src="/velixa-icon.png" alt="Velixa Software Solutions" />
          <span>Velixa Software<br />Solutions Pvt Ltd</span>
        </div>
      </aside>
      <main className="main-content">
        <div className="topbar">
          <div className="topbar-left">
            <button className="hamburger-btn" aria-label="Open menu" onClick={() => setNavOpen(true)}>
              <Icon name="menu" size={18} />
            </button>
          </div>
          <TopbarClock />
          <div className="topbar-right">
            <TopbarUser name={auth?.user?.username} meta={roles.join(' + ')} />
            <button className="secondary" onClick={logout}><Icon name="logout" size={15} /> Logout</button>
          </div>
        </div>
        <Outlet />
      </main>
    </div>
  );
}

export function AppLayout() {
  const { auth, logout, paymentRequired, setMyScreens } = useAuth();
  const [showPaymentModal, setShowPaymentModal] = useState(false);
  const [navOpen, setNavOpen] = useState(false);
  const [roleScreens, setRoleScreens] = useState(DEFAULT_ROLE_SCREENS);
  // Barcode Received is in the menu only for a lab that uses that step.
  const [needReceive, setNeedReceive] = useState(!!auth?.client?.requireBarcodeReceive);
  // Workflow step screens show only for steps a test-group workflow uses.
  const [stepsInUse, setStepsInUse] = useState([]);
  const [radiologyOn, setRadiologyOn] = useState(false); // Chief Admin switched the Radiology module on
  const [cultureOn, setCultureOn] = useState(false); // the lab has culture tests (Microbiology)
  const [histoOn, setHistoOn] = useState(false); // the lab has histopathology tests
  const [analyzerOn, setAnalyzerOn] = useState(false); // Chief Admin switched the Analyser Interface module on
  const links = getNavLinks(auth?.user)
    .filter((l) => !l.radiology || radiologyOn) // the lab's Radiology module (Chief Admin)
    .filter((l) => !l.culture || cultureOn) // Microbiology: the lab has culture tests
    .filter((l) => !l.histo || histoOn) // Histopathology: the lab has histopathology tests
    .filter((l) => !l.analyzer || analyzerOn) // the lab's Analyser Interface module (Chief Admin)
    .filter((l) => l.key !== 'barcode-receive' || needReceive || stepsInUse.includes('BARCODE_RECEIVE'))
    .filter((l) => !l.step || stepsInUse.includes(l.step));
  // Collapsed = icons only; remembered on this computer.
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem('vl_nav_collapsed') === '1');
  const [menuQuery, setMenuQuery] = useState('');
  const searchRef = useRef(null);
  const location = useLocation();
  const navigate = useNavigate();
  function toggleCollapsed() {
    setCollapsed((c) => { localStorage.setItem('vl_nav_collapsed', c ? '0' : '1'); return !c; });
  }
  // Menu sections closed with "−" (remembered on this computer).
  const [closedGroups, setClosedGroups] = useState(() => {
    try { return new Set(JSON.parse(localStorage.getItem('vl_nav_closed') || '[]')); } catch { return new Set(); }
  });
  function toggleGroup(label) {
    setClosedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(label)) next.delete(label); else next.add(label);
      localStorage.setItem('vl_nav_closed', JSON.stringify([...next]));
      return next;
    });
  }
  // ☰: on a computer it shrinks/grows the menu; on a phone it opens the slide-out menu.
  function menuButton() {
    if (window.matchMedia('(max-width: 900px)').matches) setNavOpen(true); else toggleCollapsed();
  }
  const allItems = [
    { to: '/app', label: 'Dashboard', icon: 'home', end: true },
    ...links,
    { to: '/app/reset-password', label: 'Reset Password', icon: 'lock', group: 'Account' },
    { to: '/app/tickets', label: '24/7 Support', icon: 'tickets', group: 'Support' },
  ].filter((item, i, arr) => arr.findIndex((o) => o.to === item.to) === i);
  const q = menuQuery.trim().toLowerCase();
  const matches = q ? allItems.filter((i) => i.label.toLowerCase().includes(q) || (i.group || '').toLowerCase().includes(q)) : [];
  function openSearch() {
    if (collapsed) toggleCollapsed();
    setNavOpen(true);
    setTimeout(() => searchRef.current?.focus(), 60);
  }
  function go(to) { setMenuQuery(''); setNavOpen(false); navigate(to); }
  // Ctrl+K jumps to the menu search from anywhere.
  useEffect(() => {
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openSearch(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  useEffect(() => {
    api.get('/role-screens/effective').then((r) => setRoleScreens(r.data)).catch(() => {});
    // Re-read this user's own screens: a role may have changed since login.
    api.get('/role-screens/mine').then((r) => setMyScreens(r.data)).catch(() => {});
    const loadReceive = () => api.get('/billing-settings')
      .then((r) => { setNeedReceive(!!(r.data.barcodeReceiveActive ?? r.data.requireBarcodeReceive)); setStepsInUse(r.data.workflowStepsInUse || []); setRadiologyOn(!!r.data.radiologyActive); setCultureOn(!!r.data.cultureActive); setHistoOn(!!r.data.histoActive); setAnalyzerOn(!!r.data.analyzerActive); }).catch(() => {});
    loadReceive();
    // Orders > Settings turned the Barcode Received step on/off: update the menu now.
    window.addEventListener('vl-settings-changed', loadReceive);
    return () => window.removeEventListener('vl-settings-changed', loadReceive);
  }, []);

  return (
    <div className={`app-shell lab-shell${collapsed ? ' nav-collapsed' : ''}`}>
      <div className={`sidebar-overlay${navOpen ? ' open' : ''}`} onClick={() => setNavOpen(false)} />
      <aside className={`sidebar${navOpen ? ' open' : ''}`}>
        <LabBrand name={auth?.client?.clientName} location={auth?.client?.multiLocation ? auth.client.locationName : ''}
 />
        <div className="lab-search">
          <button type="button" className="lab-search-icon" onClick={openSearch} title="Search menu (Ctrl+K)"><SearchGlyph /></button>
          <input ref={searchRef} value={menuQuery} placeholder="Search menu…" aria-label="Search menu"
            onChange={(e) => setMenuQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && matches[0]) go(matches[0].to);
              if (e.key === 'Escape') setMenuQuery('');
            }} />
          {menuQuery
            ? <button type="button" className="lab-search-clear" onClick={() => setMenuQuery('')} aria-label="Clear search">×</button>
            : <kbd className="lab-search-kbd">Ctrl K</kbd>}
        </div>
        <nav onClick={() => setNavOpen(false)}>
          {q ? (
            <div className="nav-group">
              <div className="nav-group-label">{matches.length ? `${matches.length} match${matches.length === 1 ? '' : 'es'}` : 'No screen matches'}</div>
              {matches.map((item) => (
                <NavLink key={item.to} to={item.to} end={item.end} title={item.label} onClick={() => setMenuQuery('')}>
                  <Icon name={item.icon} size={17} /><span>{item.label}{item.group && <small className="lab-match-group">{item.group}</small>}</span>
                </NavLink>
              ))}
            </div>
          ) : (
            <>
              <div className="nav-group-label lab-overview-label">Overview</div>
              <NavLink to="/app" end title="Dashboard"><Icon name="home" size={17} /><span>Dashboard</span></NavLink>
              {groupNavLinks(links).map((g) => (
                <div className={`nav-group nav-group-${groupSlug(g.label)}${closedGroups.has(g.label) ? ' closed' : ''}`} key={g.label}>
                  <GroupHeader label={g.label} closed={closedGroups.has(g.label)} onToggle={toggleGroup} />
                  <div className="nav-group-items">
                    {g.items.map((item) => (
                      <NavLink key={item.to} to={item.to} title={item.label} className={({ isActive }) => (isActive && stepMatches(item.to, location.search) ? 'active' : '')}><Icon name={item.icon} size={17} /><span>{item.label}</span></NavLink>
                    ))}
                  </div>
                </div>
              ))}
              <div className={`nav-group nav-group-account${closedGroups.has('Account') ? ' closed' : ''}`}>
                <GroupHeader label="Account" closed={closedGroups.has('Account')} onToggle={toggleGroup} />
                <div className="nav-group-items">
                  <NavLink to="/app/reset-password" title="Reset Password"><Icon name="lock" size={17} /><span>Reset Password</span></NavLink>
                </div>
              </div>
            </>
          )}
        </nav>
        <nav className="lab-nav-foot" onClick={() => setNavOpen(false)}>
          <NavLink to="/app/tickets" title="24/7 Support"><Icon name="tickets" size={17} /><span>24/7 Support</span></NavLink>
        </nav>
        {/* Signed-in user, as in the design: avatar, name and role. */}
        <div className="lab-user-card" title={auth?.user?.name || auth?.user?.username}>
          <span className="lab-user-avatar">{userInitials(auth?.user?.name || auth?.user?.username)}</span>
          <span className="lab-user-text">
            <strong>{auth?.user?.name || auth?.user?.username}</strong>
            <small>{roleLabel(auth?.user)}</small>
          </span>
        </div>
        {/* Collapse / expand, on the menu's edge (☰ in the top bar does the same). */}
        <button type="button" className="lab-edge-toggle" onClick={toggleCollapsed}
          aria-label={collapsed ? 'Expand menu' : 'Collapse menu'} title={collapsed ? 'Expand menu' : 'Collapse menu'}>
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
            {collapsed ? <path d="M6 6l6 6-6 6M12 6l6 6-6 6" /> : <path d="M18 6l-6 6 6 6M12 6l-6 6 6 6" />}
          </svg>
        </button>
      </aside>
      <main className="main-content">
        <div className="topbar">
          <div className="topbar-left">
            <button className="hamburger-btn lab-menu-toggle" onClick={menuButton}
              aria-label={collapsed ? 'Maximise menu' : 'Minimise menu'} title={collapsed ? 'Maximise menu' : 'Minimise menu'}>
              <Icon name="menu" size={18} />
            </button>
            {auth?.client?.multiLocation && auth.client.locationName && (
              <span className="topbar-location" title="The location you are logged in at"><Icon name="pin" size={14} />{auth.client.locationName}</span>
            )}
          </div>
          <TopbarClock />
          <div className="topbar-right">
            <span className={`badge ${auth?.client?.paymentStatus}`}>{auth?.client?.paymentStatus}</span>
            {/* Paying for the lab is the lab admin's job only. */}
            {auth?.user?.isAdmin && !paymentRequired && auth?.client?.qrPaymentRequired !== false && (
              <button className="secondary" onClick={() => setShowPaymentModal(true)}>Pay in Advance</button>
            )}
            <TopbarUser name={auth?.user?.name || auth?.user?.username} />
            <button className="secondary" onClick={logout}><Icon name="logout" size={15} /> Logout</button>
          </div>
        </div>
        <Announcements />
        {/* Don't render any screen behind the payment-pending modal - it must block access, not just cover it. */}
        {!paymentRequired && <Outlet context={{ roleScreens }} />}
      </main>
      {(paymentRequired || showPaymentModal) && (
        <PaymentPendingModal dismissible={!paymentRequired} onClose={() => setShowPaymentModal(false)} />
      )}
    </div>
  );
}
