import { useSearchParams } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import CultureWorklist from './CultureWorklist';
import CultureResult from './CultureResult';
import CultureVerify from './CultureVerify';

/**
 * Microbiology: the culture workflow for culture tests (Test Master "Is
 * Culture"), one page with a tab per step like Laboratory and Radiology. Each
 * tab shows when the user's role has its screen (Admin sees every tab).
 * Culture Setup (organisms, antibiotics, panels, media) is its own menu item.
 */
export const MB_TABS = [
  { key: 'WORKLIST', label: 'Culture Worklist', screens: ['mb-worklist'], page: CultureWorklist },
  { key: 'RESULT', label: 'Culture & AST Result Entry', screens: ['mb-result'], page: CultureResult },
  { key: 'VERIFY', label: 'Verification & Authentication', screens: ['mb-verify', 'mb-authenticate'], page: CultureVerify },
];

export default function Microbiology() {
  const { auth } = useAuth();
  const [params, setParams] = useSearchParams();
  const isAdmin = !!auth?.user?.isAdmin;
  const mine = new Set(auth?.user?.screens || []);
  const tabs = MB_TABS.filter((t) => isAdmin || t.screens.some((s) => mine.has(s)));
  const current = tabs.find((t) => t.key === params.get('step')) || tabs[0];
  if (!current) return <div className="card">You do not have access to any Microbiology tab. Ask your lab Admin.</div>;
  const Page = current.page;
  const id = Number(params.get('id')) || null;
  // Another tab, opened on one specimen (e.g. Worklist > Add Result).
  const openStep = (step, sampleId) => setParams({ step, ...(sampleId ? { id: String(sampleId) } : {}) });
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
