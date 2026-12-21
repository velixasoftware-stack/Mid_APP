import { useSearchParams } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import RadPatients from './RadPatients';
import RadPrep from './RadPrep';
import RadAcquisition from './RadAcquisition';
import RadReporting from './RadReporting';
import RadApproval from './RadApproval';
import TokenQueue from './TokenQueue';

/**
 * Radiology worklist: one page with a tab per step, like Laboratory. Each tab
 * shows when the user's role has that screen (Admin sees every tab).
 * The TV Display and Radiology Setup stay separate menu items.
 */
export const RAD_TABS = [
  { key: 'PATIENTS', label: 'All Patients', screen: 'rad-patients', page: RadPatients },
  { key: 'PREPARATION', label: 'Patient Preparation', screen: 'rad-prep', page: RadPrep },
  { key: 'ACQUISITION', label: 'Image Acquisition', screen: 'rad-acquisition', page: RadAcquisition },
  { key: 'REPORTING', label: 'Radiologist Reporting', screen: 'rad-reporting', page: RadReporting },
  { key: 'AUTHENTICATION', label: 'Report Authentication', screen: 'rad-approval', page: RadApproval },
  { key: 'QUEUE', label: 'Token Queue', screen: 'rad-queue', page: TokenQueue },
];

export default function Radiology() {
  const { auth } = useAuth();
  const [params, setParams] = useSearchParams();
  const isAdmin = !!auth?.user?.isAdmin;
  const mine = new Set(auth?.user?.screens || []);
  const tabs = RAD_TABS.filter((t) => isAdmin || mine.has(t.screen));
  const current = tabs.find((t) => t.key === params.get('step')) || tabs[0];
  if (!current) return <div className="card">You do not have access to any Radiology tab. Ask your lab Admin.</div>;
  const Page = current.page;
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
      <Page key={current.key} />
    </div>
  );
}
