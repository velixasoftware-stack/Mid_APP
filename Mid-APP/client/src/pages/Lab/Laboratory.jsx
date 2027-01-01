import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import StageWorklist from './StageWorklist';
import SampleSend from './SampleSend';
import ResultDesk from './ResultDesk';
import CollectionDesk from './CollectionDesk';
import BarcodeReceive from './BarcodeReceive';
import api from '../../api/client';
import { getLabelConfig, printLabels } from '../../utils/labelPrint';
import { Icon } from '../../components/Icons';
import ReviewResults from './ReviewResults';
import { SuggestionSelect } from '../../components/ResultSuggestions';
import { StatusLegend, StatusPill, TestStatusSummary, TestStatusList } from '../../components/TestStatus';
import { TEST_TYPE_LABEL, conflictsWith } from '../../utils/testType';

const testTypeOf = (s) => s.BillItem?.TestMaster?.testType || 'REGULAR';

// Default ticks for the Collect picker: every Regular test plus Fasting if the
// order has any (it's normally drawn first), otherwise Post Lunch - never both.
function defaultCollectSelection(pending, onlyId) {
  if (onlyId) return new Set([onlyId]);
  const hasFasting = pending.some((s) => testTypeOf(s) === 'FASTING');
  return new Set(pending
    .filter((s) => testTypeOf(s) === 'REGULAR' || testTypeOf(s) === (hasFasting ? 'FASTING' : 'POST_LUNCH'))
    .map((s) => s.id));
}

function daysAgoISO(days) {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return d.toISOString().slice(0, 10);
}
function todayISO() {
  return new Date().toISOString().slice(0, 10);
}

// needReceive: this client uses the Barcode Received step - a collected
// sample must be scanned in (RECEIVED) before results can be entered.
function resultEntryStatuses(needReceive) {
  return needReceive ? ['RECEIVED', 'RESULT_ENTERED', 'VERIFIED'] : ['COLLECTED', 'RECEIVED', 'RESULT_ENTERED', 'VERIFIED'];
}

const CARD_ACTION_LABEL = {
  collect: 'Collect',
  receive: 'Receive Samples',
  'goto:SAMPLE_SEND': 'Go to Sample Send',
  review: 'Enter Results',
  release: 'Release Report',
  report: 'View Report',
  'goto:ACCESSION': 'Go to Accession',
  'goto:GROSSING': 'Go to Grossing',
  'goto:QUALITY_REVIEW': 'Go to Quality Review',
};

// Every step a sample can be at, in workflow order (the server sends each sample's stage).
const STAGE_ORDER = ['COLLECTION', 'SAMPLE_SEND', 'ACCESSION', 'BARCODE_RECEIVE', 'GROSSING', 'RESULT_ENTRY', 'QUALITY_REVIEW', 'DOCTOR_APPROVAL', 'COMPLETED'];
const STAGE_ACTION = {
  COLLECTION: 'collect', SAMPLE_SEND: 'goto:SAMPLE_SEND', ACCESSION: 'goto:ACCESSION', BARCODE_RECEIVE: 'receive', GROSSING: 'goto:GROSSING',
  RESULT_ENTRY: 'review', QUALITY_REVIEW: 'goto:QUALITY_REVIEW', DOCTOR_APPROVAL: 'release', COMPLETED: 'report',
};
// Step screens (Workflow menu) by stage.
export const STAGE_PATH = {
  COLLECTION: 'collection', ACCESSION: 'accession', GROSSING: 'grossing',
  RESULT_ENTRY: 'result-entry', QUALITY_REVIEW: 'quality-review', DOCTOR_APPROVAL: 'doctor-approval',
};

// The card view's single bulk action button - derived from the earliest
// pending stage present among a bill's (currently visible) tests, so a mixed
// group always surfaces its next actionable step.
function cardActionFor(group, needReceive = false) {
  // With workflow samples on the order, its earliest step decides the action.
  if (group.samples.some((s) => s.workflowSteps?.length)) {
    const at = STAGE_ORDER.find((st) => group.samples.some((s) => s.stage === st && s.status !== 'CANCELLED'));
    if (at) return STAGE_ACTION[at];
  }
  const statuses = new Set(group.samples.map((s) => s.status));
  if (statuses.has('PENDING_COLLECTION')) return 'collect';
  // Collected for another center and not sent yet: Sample Send comes before receiving.
  if (group.samples.some((s) => s.stage === 'SAMPLE_SEND')) return 'goto:SAMPLE_SEND';
  if (needReceive && statuses.has('COLLECTED')) return 'receive';
  if (statuses.has('COLLECTED') || statuses.has('RECEIVED') || statuses.has('RESULT_ENTERED')) return 'review';
  if (statuses.has('VERIFIED')) return 'release';
  return 'report';
}

function labTag(sampleId) {
  return `#LAB${String(sampleId).padStart(5, '0')}`;
}

function formatDateTime(iso) {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('en-IN', {
    day: '2-digit', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true,
  });
}

function formatAge(age, ageUnit) {
  if (age == null || age === '') return '';
  if (ageUnit === 'Months') return `${age}mo`;
  if (ageUnit === 'Days') return `${age}d`;
  return `${age}y`;
}

// The post-billing flow, top to bottom: a sample is collected, its results are
// entered and verified, then its report is released. Each tab is a bucket of
// one or more Sample statuses - "Result Entry" covers both COLLECTED (not yet
// entered) and RESULT_ENTERED (entered, not yet verified). "Report Release"
// is VERIFIED only (ready to release, action still needed) and "Completed" is
// RELEASED only (already released) - kept as separate steps so a finished
// report doesn't sit mixed in with ones still awaiting release. "All" shows
// every status, including CANCELLED.
// With the Barcode Received step, collected samples sit in their own tab until scanned in.
function statusTabs(needReceive) {
  return [
    { key: '', label: 'All', statuses: null },
    { key: 'SAMPLE_COLLECTION', label: 'Sample Collection', statuses: ['PENDING_COLLECTION'] },
    ...(needReceive ? [{ key: 'BARCODE_RECEIVE', label: 'Sample Receiving', statuses: ['COLLECTED'] }] : []),
    { key: 'RESULT_ENTRY', label: 'Result Entry', statuses: needReceive ? ['RECEIVED', 'RESULT_ENTERED'] : ['COLLECTED', 'RECEIVED', 'RESULT_ENTERED'] },
    { key: 'REPORT_RELEASE', label: 'Report Release', statuses: ['VERIFIED'] },
    { key: 'COMPLETED', label: 'Completed', statuses: ['RELEASED'] },
  ];
}

function groupByBill(samples) {
  const groups = new Map();
  for (const s of samples) {
    const bill = s.BillItem?.Bill;
    if (!bill) continue;
    if (!groups.has(bill.id)) {
      groups.set(bill.id, { billId: bill.id, billNo: bill.billNo, bill, patient: bill.Patient, samples: [] });
    }
    groups.get(bill.id).samples.push(s);
  }
  return [...groups.values()].sort((a, b) => b.billId - a.billId);
}

function matchesSearch(sample, q) {
  if (!q) return true;
  const bill = sample.BillItem?.Bill;
  const haystack = [
    bill?.Patient?.name, bill?.Patient?.umr, labTag(sample.id), sample.barcode,
  ].filter(Boolean).join(' ').toLowerCase();
  return haystack.includes(q.toLowerCase());
}

// Laboratory's tabs: All Tests, then each workflow step in order. A step tab
// shows when a test-group workflow uses the step and the user's role has its
// screen (Admin sees every tab).
const STEP_TABS = [
  { key: 'COLLECTION', label: 'Sample Collection', screen: 'wf-collection', alsoLab: true, always: true },
  { key: 'ACCESSION', label: 'Accession', screen: 'wf-accession' },
  // Sample Send: only for labs that route tests to another center (billing center != processing center).
  { key: 'SAMPLE_SEND', label: 'Sample Send', screen: 'sample-send', alsoLab: true },
  { key: 'BARCODE_RECEIVE', label: 'Sample Receiving', screen: 'barcode-receive', alsoLab: true },
  { key: 'GROSSING', label: 'Grossing', screen: 'wf-grossing' },
  { key: 'RESULT_ENTRY', label: 'Result Entry', screen: 'wf-result-entry', alsoLab: true, always: true },
  { key: 'QUALITY_REVIEW', label: 'Quality Review', screen: 'wf-quality-review' },
  { key: 'DOCTOR_APPROVAL', label: 'Doctor Approval', screen: 'wf-doctor-approval', alsoLab: true, always: true },
];

export default function Laboratory() {
  const { auth } = useAuth();
  const [params, setParams] = useSearchParams();
  const [info, setInfo] = useState(null); // { needReceive, stepsInUse }
  useEffect(() => {
    api.get('/billing-settings')
      .then((r) => setInfo({ needReceive: !!(r.data.barcodeReceiveActive ?? r.data.requireBarcodeReceive), needSend: !!r.data.sampleSendActive, stepsInUse: r.data.workflowStepsInUse || [] }))
      .catch(() => setInfo({ needReceive: false, needSend: false, stepsInUse: [] }));
  }, []);
  if (!info) return <div className="card">Loading…</div>;

  const isAdmin = !!auth?.user?.isAdmin;
  const mine = new Set(auth?.user?.screens || []);
  const can = (key) => isAdmin || mine.has(key);
  const tabs = [];
  if (can('lab')) tabs.push({ key: 'ALL', label: 'All Patients' });
  for (const t of STEP_TABS) {
    // Result Entry and Doctor Approval exist in every lab (the standard flow's results and release).
    const used = t.always || info.stepsInUse.includes(t.key) || (t.key === 'BARCODE_RECEIVE' && info.needReceive) || (t.key === 'SAMPLE_SEND' && info.needSend);
    if (used && (can(t.screen) || (t.alsoLab && can('lab')))) tabs.push(t);
  }
  const asked = params.get('step');
  const current = tabs.find((t) => t.key === asked) || tabs[0];
  if (!current) return <div className="card">You do not have access to any Laboratory tab. Ask your lab Admin.</div>;

  return (
    <div>
      {tabs.length > 1 && (
        <div className="lab-step-tabs" role="tablist">
          {tabs.map((t) => (
            <button key={t.key} type="button" role="tab" aria-selected={t.key === current.key}
              className={`lab-step-tab${t.key === current.key ? ' active' : ''}`}
              onClick={() => setParams(t.key === 'ALL' ? {} : { step: t.key })}>
              {t.label}
            </button>
          ))}
        </div>
      )}
      {current.key === 'ALL' && <LabAllTests />}
      {current.key === 'SAMPLE_SEND' && <SampleSend />}
      {current.key === 'BARCODE_RECEIVE' && <BarcodeReceive />}
      {['RESULT_ENTRY', 'QUALITY_REVIEW', 'DOCTOR_APPROVAL'].includes(current.key) && <ResultDesk key={current.key} stage={current.key} />}
      {current.key === 'COLLECTION' && <CollectionDesk />}
      {['ACCESSION', 'GROSSING'].includes(current.key) && <StageWorklist key={current.key} stage={current.key} />}
    </div>
  );
}

/** The All Tests tab: every order's tests with their next action (the original Laboratory screen). */
function LabAllTests() {
  const navigate = useNavigate();
  const [samples, setSamples] = useState([]);
  // Read fresh (not from login), so switching the step on/off applies without signing out.
  const [needReceive, setNeedReceive] = useState(false);
  useEffect(() => {
    api.get('/billing-settings').then((r) => setNeedReceive(!!(r.data.barcodeReceiveActive ?? r.data.requireBarcodeReceive))).catch(() => {});
  }, []);
  const STATUS_TABS = useMemo(() => statusTabs(needReceive), [needReceive]);
  const TAB_STATUSES = useMemo(() => Object.fromEntries(STATUS_TABS.filter((t) => t.statuses).map((t) => [t.key, t.statuses])), [STATUS_TABS]);
  const RESULT_ENTRY_STATUSES = resultEntryStatuses(needReceive);
  // Barcode label printing (QZ Tray) - set up per lab in Chief Admin > Lab Integration.
  const [labelCfg, setLabelCfg] = useState(null);
  useEffect(() => { getLabelConfig().then(setLabelCfg).catch(() => setLabelCfg(null)); }, []);
  async function printFor(list) {
    try {
      const n = await printLabels(list, labelCfg);
      if (n) setNotice(`${n} barcode label(s) sent to ${labelCfg.printerName}.`);
    } catch (err) {
      setNotice(`Label not printed: ${err.message}`);
    }
  }
  const [statusFilter, setStatusFilter] = useState('');
  // ?q= from the top bar search.
  const [search, setSearch] = useState(() => new URLSearchParams(window.location.search).get('q') || '');
  const [fromDate, setFromDate] = useState(() => daysAgoISO(3));
  const [toDate, setToDate] = useState(() => todayISO());
  // grid: one row per patient · list ("Details"): one row per test · cards. Remembered on this computer.
  const [viewMode, setViewModeState] = useState(() => localStorage.getItem('vl_lab_view') || 'cards');
  const setViewMode = (v) => { setViewModeState(v); localStorage.setItem('vl_lab_view', v); };
  const [expandedCards, setExpandedCards] = useState(() => new Set()); // billIds whose per-test status list is open
  const [reviewGroup, setReviewGroup] = useState(null); // bill group open in the full-screen Review Results panel
  const [reviewFocusId, setReviewFocusId] = useState(null); // which test within it starts focused
  const [error, setError] = useState('');
  const [notice, setNotice] = useState(''); // e.g. which tests a Review Results save couldn't verify
  const [busy, setBusy] = useState(false);
  const [confirmRelease, setConfirmRelease] = useState(null); // samples[] pending a release confirmation, or null
  const [releaseValues, setReleaseValues] = useState({}); // results changed in that window: sampleId -> { parameterId: value }
  const [revokeFor, setRevokeFor] = useState(null); // { billId, patient, candidates: samples[] } open in the Revoke dialog, or null
  const [revokeIds, setRevokeIds] = useState(() => new Set());
  const [revokeReason, setRevokeReason] = useState('');
  const [revokeError, setRevokeError] = useState('');
  const [revokeSaving, setRevokeSaving] = useState(false);
  const [collectFor, setCollectFor] = useState(null); // { billId, patient, pending: samples[] } open in the Collect picker
  const [collectIds, setCollectIds] = useState(() => new Set());

  // Always loaded unfiltered - the status tabs below filter client-side so the
  // counts strip (Total/Pending/Done/Cancelled) can keep reflecting every
  // sample regardless of which tab is currently selected.
  async function load() {
    const { data } = await api.get('/lab/samples');
    setSamples(data);
  }
  useEffect(() => { load(); }, []);

  const counts = useMemo(() => {
    const total = samples.length;
    const cancelled = samples.filter((s) => s.status === 'CANCELLED').length;
    const done = samples.filter((s) => s.status === 'RELEASED').length;
    return { total, cancelled, done, pending: total - done - cancelled };
  }, [samples]);

  // Newest-first, filtered by status tab, the search box, and the walk-in
  // date range - shared by both the flat List view and the grouped Cards
  // view below. The date range only narrows down RELEASED (and CANCELLED)
  // samples - anything still outstanding (not yet collected/entered/
  // verified/released) always shows regardless of date, so a sample that's
  // been sitting pending for longer than the default window never silently
  // drops off the queue.
  // Department (test group) chips with their open-test counts; one picked narrows the list.
  const [dept, setDept] = useState('');
  const deptCounts = useMemo(() => {
    const m = new Map();
    for (const s of samples) {
      if (['RELEASED', 'CANCELLED'].includes(s.status)) continue;
      const name = s.BillItem?.TestMaster?.category?.trim() || 'Other';
      m.set(name, (m.get(name) || 0) + 1);
    }
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [samples]);
  const visibleSamples = useMemo(() => {
    const q = search.trim();
    const bucket = TAB_STATUSES[statusFilter];
    const list = samples.filter((s) => {
      const isOutstanding = !['RELEASED', 'CANCELLED'].includes(s.status);
      const walkInDate = s.BillItem?.Bill?.walkInDate;
      const matchesFrom = isOutstanding || !fromDate || !walkInDate || walkInDate >= fromDate;
      const matchesTo = isOutstanding || !toDate || !walkInDate || walkInDate <= toDate;
      const inDept = !dept || (s.BillItem?.TestMaster?.category?.trim() || 'Other') === dept;
      return (!bucket || bucket.includes(s.status)) && matchesSearch(s, q) && matchesFrom && matchesTo && inDept;
    });
    return [...list].sort((a, b) => b.id - a.id);
  }, [samples, statusFilter, search, fromDate, toDate, TAB_STATUSES, dept]);

  const visibleGroups = useMemo(() => groupByBill(visibleSamples), [visibleSamples]);

  // Per-tab sample counts under the current search and date range (ignoring
  // the tab itself), shown as a number on each status tab.
  const tabCounts = useMemo(() => {
    const q = search.trim();
    const inRange = samples.filter((s) => {
      const isOutstanding = !['RELEASED', 'CANCELLED'].includes(s.status);
      const walkInDate = s.BillItem?.Bill?.walkInDate;
      return matchesSearch(s, q)
        && (isOutstanding || !fromDate || !walkInDate || walkInDate >= fromDate)
        && (isOutstanding || !toDate || !walkInDate || walkInDate <= toDate);
    });
    return Object.fromEntries(STATUS_TABS.map((t) => [
      t.key, t.statuses ? inRange.filter((s) => t.statuses.includes(s.status)).length : inRange.length,
    ]));
  }, [samples, search, fromDate, toDate, STATUS_TABS]);

  function toggleCard(billId) {
    setExpandedCards((prev) => {
      const next = new Set(prev);
      if (next.has(billId)) next.delete(billId); else next.add(billId);
      return next;
    });
  }

  // Looked up when opening Review Results, so it always carries every test on that
  // bill (not just the ones visible under the current tab) - unfiltered, unlike above.
  const billGroupsById = useMemo(() => {
    const map = new Map();
    for (const g of groupByBill(samples)) map.set(g.billId, g);
    return map;
  }, [samples]);

  async function doAction(sample, action) {
    await api.post(`/lab/samples/${sample.id}/${action}`);
  }

  async function runAction(fn) {
    if (busy) return;
    setError('');
    setBusy(true);
    try {
      await fn();
      await load();
    } catch (err) {
      setError(err.response?.data?.message || 'Action failed');
    } finally {
      setBusy(false);
    }
  }

  // Results entry AND verify both open the same Review Results screen - "enter
  // a value" and "confirm a value" are really the same review, just at a
  // different point, so one screen (checkbox-select which tests, edit inline,
  // then Save/Mark Reviewed) covers both instead of two different modals.
  function openReview(group, focusSampleId = null) {
    setReviewGroup(group);
    setReviewFocusId(focusSampleId);
  }

  // Opens the Collect picker over every still-pending test on the order (not
  // just the visible ones), so staff choose which samples are drawn now.
  function openCollect(billId, onlySampleId = null) {
    const group = billGroupsById.get(billId);
    if (!group) return;
    const pending = group.samples.filter((s) => s.status === 'PENDING_COLLECTION');
    setError('');
    setCollectFor({ billId, patient: group.patient, pending });
    setCollectIds(defaultCollectSelection(pending, onlySampleId));
  }

  function toggleCollect(sample) {
    setCollectIds((prev) => {
      const next = new Set(prev);
      if (next.has(sample.id)) next.delete(sample.id); else next.add(sample.id);
      return next;
    });
  }

  function handleCollect() {
    const { billId } = collectFor;
    const sampleIds = [...collectIds];
    const collected = collectFor.pending.filter((s) => collectIds.has(s.id));
    setCollectFor(null);
    runAction(async () => {
      await api.post(`/lab/bills/${billId}/collect`, { sampleIds });
      // Collection is saved - now the labels (a printer problem never undoes the collection).
      if (labelCfg?.enabled && labelCfg.autoPrint) printFor(collected.map((s) => ({ ...s, collectedAt: new Date().toISOString() })));
    });
  }

  // Barcode Received for the given collected samples (the card's button / a row's Receive).
  function receive(sampleIds) {
    runAction(async () => {
      const { data } = await api.post('/lab/receive', { sampleIds });
      const failed = data.results.filter((r) => !r.ok && !r.already);
      if (failed.length) setError(failed.map((r) => `${r.testName || r.barcode}: ${r.message}`).join(' · '));
    });
  }

  function runCardAction(group) {
    const kind = cardActionFor(group, needReceive);
    if (kind === 'collect') {
      openCollect(group.billId);
    } else if (kind === 'receive') {
      receive(group.samples.filter((s) => s.status === 'COLLECTED').map((s) => s.id));
    } else if (kind === 'release') {
      // Only the still-VERIFIED tests need releasing - an already-RELEASED one
      // in the same bucket (Report Release covers both) would 400 if re-sent.
      const toRelease = group.samples.filter((s) => s.status === 'VERIFIED');
      openRelease(toRelease);
    } else if (kind === 'report') {
      navigate(`/app/report/${group.billId}`);
    } else if (kind.startsWith('goto:')) {
      navigate(`/app/lab?step=${kind.slice(5)}`);
    } else {
      openReview(billGroupsById.get(group.billId) || group);
    }
  }

  function openRelease(list) {
    setReleaseValues({});
    setConfirmRelease(list);
  }

  // A test's parameters with result suggestions (free-text ones aside), each with its saved value - shown, and changeable, at release.
  function suggestedResults(sample) {
    return (sample.BillItem?.TestMaster?.ParameterMasters || [])
      .filter((p) => p.suggestions?.length && !p.isInterpretation)
      .map((p) => ({ param: p, value: sample.Results?.find((r) => r.parameterId === p.id)?.value || '' }));
  }

  function handleConfirmRelease() {
    const toRelease = confirmRelease;
    const edits = releaseValues;
    setConfirmRelease(null);
    runAction(() => Promise.all(toRelease.map(async (s) => {
      const results = suggestedResults(s)
        .filter(({ param, value }) => edits[s.id]?.[param.id] !== undefined && edits[s.id][param.id] !== value)
        .map(({ param }) => ({ parameterId: param.id, value: edits[s.id][param.id] }));
      // A changed result goes through save and verify again before release.
      if (results.length) {
        await api.post(`/lab/samples/${s.id}/results`, { results });
        // A workflow test stays at Doctor Approval when corrected there.
        if (!s.workflowSteps?.length) await doAction(s, 'verify');
      }
      await doAction(s, 'release');
    })));
  }

  // Lists every test on the order still revocable (released, within the
  // server's revoke window) as tick boxes; onlySampleId pre-ticks just that one.
  function openRevoke(billId, onlySampleId = null) {
    const group = billGroupsById.get(billId);
    if (!group) return;
    const candidates = group.samples.filter((s) => s.canRevoke);
    if (candidates.length === 0) return;
    setRevokeFor({ billId, patient: group.patient, candidates });
    setRevokeIds(new Set(onlySampleId ? [onlySampleId] : candidates.length === 1 ? [candidates[0].id] : []));
    setRevokeReason('');
    setRevokeError('');
  }

  function toggleRevoke(sampleId) {
    setRevokeIds((prev) => {
      const next = new Set(prev);
      if (next.has(sampleId)) next.delete(sampleId); else next.add(sampleId);
      return next;
    });
  }

  async function handleRevoke(e) {
    e.preventDefault();
    if (revokeSaving) return; // guard against a rapid double-submit
    setRevokeError('');
    setRevokeSaving(true);
    try {
      await api.put(`/lab/bills/${revokeFor.billId}/revoke`, { sampleIds: [...revokeIds], reason: revokeReason });
      setRevokeFor(null);
      await load();
    } catch (err) {
      setRevokeError(err.response?.data?.message || 'Failed to revoke report');
    } finally {
      setRevokeSaving(false);
    }
  }

  return (
    <div>
      {deptCounts.length > 1 && (
        <div className="lab-dept-chips">
          {deptCounts.map(([name, n]) => (
            <button key={name} type="button" className={`lab-dept-chip${dept === name ? ' active' : ''}`}
              onClick={() => setDept((d) => (d === name ? '' : name))} title={dept === name ? 'Show all departments' : `Show only ${name}`}>
              {name}<strong>{n}</strong>
            </button>
          ))}
        </div>
      )}
      <div className="topbar compact-header">
        <h3 className="section-heading" style={{ margin: 0 }}>
          <span className="icon-badge"><Icon name="lab" size={15} /></span> Patients
        </h3>
        <div className="status-summary">
          <div className="stat-chip"><span className="stat-value">{counts.total}</span><span className="stat-label">Total</span></div>
          <div className="stat-chip pending"><span className="stat-value">{counts.pending}</span><span className="stat-label">Pending</span></div>
          <div className="stat-chip done"><span className="stat-value">{counts.done}</span><span className="stat-label">Done</span></div>
          <div className="stat-chip cancelled"><span className="stat-value">{counts.cancelled}</span><span className="stat-label">Cancel</span></div>
        </div>
        <div className="compact-filters">
          <div className="df-field"><span>From</span><input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} /></div>
          <div className="df-field"><span>To</span><input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} /></div>
          {(fromDate || toDate) && (
            <button type="button" className="secondary" onClick={() => { setFromDate(''); setToDate(''); }}>
              Clear
            </button>
          )}
          <input
            placeholder="Search patient, UMR or sample…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <select value={viewMode} onChange={(e) => setViewMode(e.target.value)} aria-label="View">
            <option value="grid">Grid</option>
            <option value="list">Details</option>
            <option value="cards">Cards</option>
          </select>
        </div>
      </div>

      <StatusLegend showReceived={needReceive} />
      {error && <p className="error-text">{error}</p>}
      {notice && (
        <div className="lab-notice" role="status">
          <span>⚠ {notice}</span>
          <button type="button" aria-label="Dismiss" onClick={() => setNotice('')}>×</button>
        </div>
      )}

      {viewMode === 'grid' && (
        <div className="card orders-card">
          <table className="orders-table lab-grid-table">
            <thead>
              <tr><th>Patient</th><th>Order</th><th>Tests</th><th>Progress</th><th>Last updated</th><th>Action</th></tr>
            </thead>
            <tbody>
              {visibleGroups.map((g) => {
                const actionKind = cardActionFor(g, needReceive);
                const live = g.samples.filter((x) => x.status !== 'CANCELLED');
                const done = live.filter((x) => x.status === 'RELEASED').length;
                const last = g.samples.reduce((m, x) => (!m || new Date(x.updatedAt) > new Date(m.updatedAt) ? x : m), null);
                return (
                  <tr key={g.billId}>
                    <td>
                      <div className="cell-main">{g.patient?.name}</div>
                      <div className="cell-sub">{g.patient?.umr} · {g.patient?.gender || '—'} · {formatAge(g.patient?.age, g.patient?.ageUnit)}</div>
                    </td>
                    <td><span className="lab-row-id">{g.billNo}</span></td>
                    <td className="lab-grid-tests">{g.samples.map((x) => <span key={x.id} className={`lab-grid-test st-${x.status}`} title={x.status}>{x.BillItem?.TestMaster?.testName}</span>)}</td>
                    <td>
                      <div className="lab-grid-progress"><span style={{ width: `${live.length ? Math.round((done / live.length) * 100) : 0}%` }} /></div>
                      <div className="cell-sub">{done}/{live.length} released</div>
                    </td>
                    <td className="cell-sub">{formatDateTime(last?.updatedAt)}</td>
                    <td>
                      <div className="row-actions">
                        <button type="button" className="secondary" title="View bill report" onClick={() => navigate(`/app/report/${g.billId}`)}>Report</button>
                        <button type="button" disabled={busy} onClick={() => runCardAction(g)}>{CARD_ACTION_LABEL[actionKind]}</button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {visibleGroups.length === 0 && <tr><td colSpan={6}>No patients.</td></tr>}
            </tbody>
          </table>
        </div>
      )}

      {viewMode === 'list' && (
        <div className="card orders-card">
          <table className="orders-table lab-list-table">
            <thead>
              <tr><th>Sample</th><th>Patient</th><th>Test</th><th>Status</th><th>Last updated</th><th>Actions</th></tr>
            </thead>
            <tbody>
              {visibleSamples.map((s) => {
                const bill = s.BillItem?.Bill;
                const group = bill ? billGroupsById.get(bill.id) : null;
                return (
                  <tr key={s.id}>
                    <td><span className="lab-row-id">{labTag(s.id)}</span></td>
                    <td>
                      <div className="cell-main">{bill?.Patient?.name}</div>
                      <div className="cell-sub">{bill?.Patient?.umr}</div>
                    </td>
                    <td>{s.BillItem?.TestMaster?.testName}</td>
                    <td>
                      <StatusPill status={s.status} />
                      {s.status === 'VERIFIED' && s.Report?.status === 'REVOKED' && (
                        <div className="revoked-note" title={s.Report.revokedReason}>Previously revoked</div>
                      )}
                    </td>
                    <td>
                      <div className="cell-sub">{formatDateTime(s.updatedAt)}</div>
                      {s.updatedBy && <div className="cell-sub">by {s.updatedBy}</div>}
                    </td>
                    <td>
                      <div className="row-actions">
                        {s.status === 'PENDING_COLLECTION' && bill && <button onClick={() => openCollect(bill.id, s.id)} disabled={busy}>Collect</button>}
                        {needReceive && s.status === 'COLLECTED' && <button onClick={() => receive([s.id])} disabled={busy}>Receive</button>}
                        {labelCfg?.enabled && !['PENDING_COLLECTION', 'CANCELLED'].includes(s.status) && (
                          <button className="secondary" title="Print this sample's barcode label" onClick={() => printFor([s])}>Label</button>
                        )}
                        {RESULT_ENTRY_STATUSES.includes(s.status) && (
                          <button onClick={() => openReview(group, s.id)} disabled={busy}>
                            {s.status === 'RESULT_ENTERED' ? 'Verify' : s.status === 'VERIFIED' ? 'Edit' : 'Results'}
                          </button>
                        )}
                        {s.status === 'VERIFIED' && (
                          <button onClick={() => openRelease([s])} disabled={busy}>
                            {s.Report?.status === 'REVOKED' ? 'Release Again' : 'Release'}
                          </button>
                        )}
                        {s.status === 'RELEASED' && bill && (
                          <>
                            <button className="secondary" onClick={() => navigate(`/app/report/${bill.id}`)}>Report</button>
                            {s.canRevoke && <button className="danger" onClick={() => openRevoke(bill.id, s.id)} disabled={busy}>Revoke</button>}
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {visibleSamples.length === 0 && <tr><td colSpan={6}>No samples.</td></tr>}
            </tbody>
          </table>
        </div>
      )}

      {viewMode === 'cards' && (
        <div className="lab-cards">
          {visibleGroups.map((g) => {
            const lastUpdated = g.samples.reduce((max, s) => (
              !max || new Date(s.updatedAt) > new Date(max.updatedAt) ? s : max
            ), null);
            const actionKind = cardActionFor(g, needReceive);
            // The single CTA button above only surfaces the group's one "next
            // step" action (e.g. Release once everything's VERIFIED), which
            // hid two things list view already has: editing results that are
            // VERIFIED-but-not-yet-released, and revoking an already-RELEASED
            // one. Both need their own entry point here regardless of actionKind.
            const hasVerified = g.samples.some((s) => s.status === 'VERIFIED');
            const canRevokeAny = g.samples.some((s) => s.canRevoke); // released within the revoke window
            // Verified tests (including a revoked report rolled back to VERIFIED)
            // must stay releasable even while other tests on the same order are
            // still being collected/entered - otherwise the CTA, which follows
            // the earliest pending stage, leaves no way to release them.
            const verifiedSamples = g.samples.filter((s) => s.status === 'VERIFIED');
            const tests = g.samples.map((s) => ({ testName: s.BillItem?.TestMaster?.testName, status: s.status }));
            const expanded = expandedCards.has(g.billId);
            return (
              <div className="lab-card3" key={g.billId}>
                <div className="lab-card3-head">
                  <div className="lab-card3-name">{g.patient?.name}</div>
                  <span className="lab-row-id">{labTag(g.samples[0].id)}</span>
                </div>
                <div className="lab-card3-head">
                  <div className="lab-card3-sub">
                    {g.patient?.umr} · <span className="gender">{g.patient?.gender}</span>
                    {g.patient?.age != null && g.patient?.age !== '' && ` · ${formatAge(g.patient.age, g.patient.ageUnit)}`}
                  </div>
                  <div className="lab-card3-tags">
                    {g.bill?.visitType && <span className="badge-outline visit-type">{g.bill.visitType}</span>}
                    {/* ROUTINE is the default - only flag the exceptions (e.g. URGENT) */}
                    {g.bill?.priority && g.bill.priority !== 'ROUTINE' && <span className="badge-outline urgent">{g.bill.priority}</span>}
                  </div>
                </div>

                <TestStatusSummary tests={tests} chipsShown={2} expanded={expanded} onToggle={() => toggleCard(g.billId)} />
                {expanded && <TestStatusList tests={tests} />}

                <div className="lab-card3-foot">
                  <span className="meta-item" title={lastUpdated?.updatedBy ? `Last updated by ${lastUpdated.updatedBy}` : ''}>
                    <Icon name="clock" size={11} /> {formatDateTime(lastUpdated?.updatedAt)}
                    {lastUpdated?.updatedBy ? ` · ${lastUpdated.updatedBy}` : ''}
                  </span>
                </div>
                <div className="lab-card3-actions">
                  <button type="button" className="icon-btn" title="View bill report" onClick={() => navigate(`/app/report/${g.billId}`)}>
                    <Icon name="orders" size={13} />
                  </button>
                  {hasVerified && actionKind !== 'review' && (
                    <button type="button" className="secondary" disabled={busy} onClick={() => openReview(g)}>Edit</button>
                  )}
                  {verifiedSamples.length > 0 && actionKind !== 'release' && (
                    <button
                      type="button"
                      className="release-btn"
                      disabled={busy}
                      title={`Release ${verifiedSamples.length} verified test${verifiedSamples.length === 1 ? '' : 's'}`}
                      onClick={() => openRelease(verifiedSamples)}
                    >
                      Release{verifiedSamples.length > 1 ? ` (${verifiedSamples.length})` : ''}
                    </button>
                  )}
                  {canRevokeAny && (
                    <button type="button" className="secondary danger" disabled={busy} onClick={() => openRevoke(g.billId)}>Revoke</button>
                  )}
                  <button type="button" className="cta-btn" disabled={busy} onClick={() => runCardAction(g)}>
                    {CARD_ACTION_LABEL[actionKind]}
                  </button>
                </div>
              </div>
            );
          })}
          {visibleGroups.length === 0 && <p>No samples.</p>}
        </div>
      )}

      {confirmRelease && (
        <div className="modal-overlay" onClick={() => setConfirmRelease(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <h2>Confirm Report Release</h2>
            <p>
              You're about to release {confirmRelease.length === 1 ? 'this report' : `these ${confirmRelease.length} reports`} —
              once released, the patient/front office can view and print {confirmRelease.length === 1 ? 'it' : 'them'}. This can be undone later with Revoke if needed.
            </p>
            <ul style={{ fontSize: 13, color: '#334155', paddingLeft: 18, margin: '0 0 16px', textAlign: 'left' }}>
              {confirmRelease.map((s) => (
                <li key={s.id}>
                  {s.BillItem?.TestMaster?.testName}
                  {suggestedResults(s).map(({ param, value }) => (
                    <div key={param.id} className="release-result">
                      <span>{param.parameterName}</span>
                      <div className="rt-input">
                        <SuggestionSelect
                          className=""
                          value={releaseValues[s.id]?.[param.id] ?? value}
                          suggestions={param.suggestions}
                          onChange={(v) => setReleaseValues((all) => ({ ...all, [s.id]: { ...all[s.id], [param.id]: v } }))}
                          label={`${param.parameterName} result`}
                        />
                      </div>
                    </div>
                  ))}
                </li>
              ))}
            </ul>
            {error && <p className="error-text">{error}</p>}
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button type="button" className="secondary" onClick={() => setConfirmRelease(null)} disabled={busy}>Cancel</button>
              <button type="button" onClick={handleConfirmRelease} disabled={busy}>{busy ? 'Releasing…' : 'Confirm & Release'}</button>
            </div>
          </div>
        </div>
      )}

      {collectFor && (() => {
        const selectedTypes = collectFor.pending.filter((s) => collectIds.has(s.id)).map(testTypeOf);
        return (
          <div className="modal-overlay" onClick={() => setCollectFor(null)}>
            <div className="modal-card" style={{ textAlign: 'left' }} onClick={(e) => e.stopPropagation()}>
              <h2>Collect Samples</h2>
              <p style={{ fontSize: 13, color: '#64748b', marginTop: 0 }}>
                {collectFor.patient?.name} — tick the tests whose sample is being collected now. Fasting and Post Lunch
                samples are collected separately: collect one now and the other later.
              </p>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, margin: '0 0 16px' }}>
                {collectFor.pending.map((s) => {
                  const type = testTypeOf(s);
                  const blocked = !collectIds.has(s.id) && selectedTypes.some((t) => conflictsWith(t, type));
                  return (
                    <label
                      key={s.id}
                      style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 0, fontWeight: 'normal', opacity: blocked ? 0.5 : 1 }}
                      title={blocked ? 'Can\'t be collected together with the other timed sample - collect it separately' : ''}
                    >
                      <input type="checkbox" style={{ width: 'auto' }} checked={collectIds.has(s.id)} disabled={blocked} onChange={() => toggleCollect(s)} />
                      <span style={{ flex: 1 }}>{s.BillItem?.TestMaster?.testName}</span>
                      {type !== 'REGULAR' && <span className="badge-outline">{TEST_TYPE_LABEL[type]}</span>}
                    </label>
                  );
                })}
              </div>
              <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                <button type="button" className="secondary" onClick={() => setCollectFor(null)}>Cancel</button>
                <button type="button" onClick={handleCollect} disabled={busy || collectIds.size === 0}>
                  Collect {collectIds.size} test{collectIds.size === 1 ? '' : 's'}
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {revokeFor && (
        <div className="modal-overlay" onClick={() => setRevokeFor(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <h2>Revoke Released Report</h2>
            <p style={{ fontSize: 13, color: '#64748b' }}>
              {revokeFor.patient?.name} — tick the tests to revoke. They'll no longer be visible on the patient's
              report until corrected and released again. This is kept as a record, not deleted. A test can only be
              revoked within 5 days of its release.
            </p>
            <form onSubmit={handleRevoke}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, margin: '0 0 12px' }}>
                {revokeFor.candidates.map((s) => (
                  <label key={s.id} style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 0, fontWeight: 'normal' }}>
                    <input type="checkbox" style={{ width: 'auto' }} checked={revokeIds.has(s.id)} onChange={() => toggleRevoke(s.id)} />
                    <span style={{ flex: 1 }}>{s.BillItem?.TestMaster?.testName}</span>
                    <span className="cell-sub">Released {formatDateTime(s.Report?.releasedAt)}</span>
                  </label>
                ))}
              </div>
              <label><span>Reason (required)</span>
                <input value={revokeReason} onChange={(e) => setRevokeReason(e.target.value)} required autoFocus />
              </label>
              {revokeError && <p className="error-text">{revokeError}</p>}
              <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 12 }}>
                <button type="button" className="secondary" onClick={() => setRevokeFor(null)} disabled={revokeSaving}>Cancel</button>
                <button type="submit" className="danger" disabled={revokeSaving || revokeIds.size === 0}>
                  {revokeSaving ? 'Revoking…' : `Revoke ${revokeIds.size} test${revokeIds.size === 1 ? '' : 's'}`}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {reviewGroup && (
        <ReviewResults
          group={reviewGroup}
          needReceive={needReceive}
          focusSampleId={reviewFocusId}
          onClose={() => setReviewGroup(null)}
          onSaved={(info) => { setReviewGroup(null); setNotice(info?.notice || ''); load(); }}
        />
      )}
    </div>
  );
}
