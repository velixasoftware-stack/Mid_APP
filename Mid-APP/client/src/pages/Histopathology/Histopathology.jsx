import { useSearchParams } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import HistoWorklist from './HistoWorklist';
import HistoAccession from './HistoAccession';
import HistoProcessing from './HistoProcessing';
import HistoReport from './HistoReport';

/**
 * Histopathology: the case life cycle for histopathology tests (Test Master
 * "Is Histopathology"), one page with a tab per screen. Each tab shows when
 * the user's role has its screen (Admin sees every tab).
 */
export const HP_TABS = [
  { key: 'WORKLIST', label: 'Case Worklist', screens: ['hp-worklist'], page: HistoWorklist },
  { key: 'ACCESSION', label: 'Accessioning & Gross', screens: ['hp-accession'], page: HistoAccession },
  { key: 'PROCESSING', label: 'Tissue Processing & Slides', screens: ['hp-processing'], page: HistoProcessing },
  { key: 'REPORT', label: 'Slide Review & Reporting', screens: ['hp-report', 'hp-verify', 'hp-authenticate'], page: HistoReport },
];

export default function Histopathology() {
  const { auth } = useAuth();
  const [params, setParams] = useSearchParams();
  const isAdmin = !!auth?.user?.isAdmin;
  const mine = new Set(auth?.user?.screens || []);
  const tabs = HP_TABS.filter((t) => isAdmin || t.screens.some((s) => mine.has(s)));
  const current = tabs.find((t) => t.key === params.get('step')) || tabs[0];
  if (!current) return <div className="card">You do not have access to any Histopathology screen. Ask your lab Admin.</div>;
  const Page = current.page;
  const id = Number(params.get('id')) || null;
  const openStep = (step, caseId) => setParams({ step, ...(caseId ? { id: String(caseId) } : {}) });
  return (
    <div>
      {tabs.length > 1 && (
        <div className="lab-step-tabs" role="tablist">
          {tabs.map((t) => (
            <button key={t.key} type="button" role="tab" aria-selected={t.key === current.key}
              className={`lab-step-tab${t.key === current.key ? ' active' : ''}`}
              onClick={() => setParams({ step: t.key })}>
              {t.label}
            </button>
          ))}
        </div>
      )}
      <Page key={`${current.key}-${id || ''}`} initialId={id} openStep={openStep} />
    </div>
  );
}
