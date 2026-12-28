import { useEffect } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { installInspectGuard } from './utils/disableInspect';
import { ChiefAdminLayout, AppLayout } from './components/Layout';
import ProtectedRoute from './components/ProtectedRoute';
import Login from './pages/Login';
import AppHome from './pages/AppHome';
import ChiefAdminDashboard from './pages/ChiefAdmin/Dashboard';
import ClientCreate from './pages/ChiefAdmin/ClientCreate';
import ClientDetail from './pages/ChiefAdmin/ClientDetail';
import ChiefAdminUsers from './pages/ChiefAdmin/ChiefAdminUsers';
import RemovedParameters from './pages/ChiefAdmin/RemovedParameters';
import SalesRoleScreens from './pages/ChiefAdmin/SalesRoleScreens';
import ClientMessaging from './pages/ChiefAdmin/ClientMessaging';
import LabIntegration from './pages/ChiefAdmin/LabIntegration';
import ClientDataReset from './pages/ChiefAdmin/ClientDataReset';
import PublicReport from './pages/PublicReport';
import PublicOrder from './pages/PublicOrder';
import PayorPortal from './pages/PayorPortal';
import ChiefAdminTickets from './pages/ChiefAdmin/Tickets';
import Integrations from './pages/ChiefAdmin/Integrations';
import SalesDashboard from './pages/ChiefAdmin/SalesDashboard';
import TeamPasswordReset from './pages/ChiefAdmin/TeamPasswordReset';
import RoleScreenDefaults from './pages/ChiefAdmin/RoleScreenDefaults';
import ResetPassword from './pages/ResetPassword';
import Masters from './pages/Admin/Masters';
import Payors from './pages/Admin/Payors';
import Tickets from './pages/Admin/Tickets';
import Roles from './pages/Admin/Roles';
import Users from './pages/Admin/Users';
import Departments from './pages/Admin/Departments';
import Locations from './pages/Admin/Locations';
import ProcessingLocations from './pages/Admin/ProcessingLocations';
import { ChiefTestMaster, ChiefPatientTitles, ChiefTestRemoval, ChiefWorkflow } from './pages/ChiefAdmin/MasterScope';
import WorkflowConfig from './pages/Admin/WorkflowConfig';

import TestMaster from './pages/Admin/TestMaster';
import PatientTitles from './pages/Admin/PatientTitles';
import TestRemoval from './pages/Admin/TestRemoval';
import FrontDesk from './pages/FrontOffice/FrontDesk';
import Orders from './pages/FrontOffice/Orders';
import EditOrder from './pages/FrontOffice/EditOrder';
import BillPrint from './pages/FrontOffice/BillPrint';
import Laboratory from './pages/Lab/Laboratory';
import PendingTests from './pages/Lab/PendingTests';
import Announcements from './pages/ChiefAdmin/Announcements';
import LabReport from './pages/Lab/LabReport';
import Reports from './pages/Manager/Reports';
import ReportBranding from './pages/Manager/ReportBranding';
import PayorInvoices from './pages/Manager/PayorInvoices';
import DoctorCommission from './pages/Manager/DoctorCommission';
import BarcodeReceive from './pages/Lab/BarcodeReceive';
import SampleSend from './pages/Lab/SampleSend';
import TokenDisplay from './pages/Radiology/TokenDisplay';
import RadSetup from './pages/Radiology/RadSetup';
import Radiology from './pages/Radiology/Radiology';
import Microbiology from './pages/Microbiology/Microbiology';
import CultureSetup from './pages/Microbiology/CultureSetup';
import AnalyzerSetup from './pages/Lab/AnalyzerSetup';
import Histopathology from './pages/Histopathology/Histopathology';
import PayorInvoiceView from './pages/Manager/PayorInvoiceView';
import TestParameters from './pages/Manager/TestParameters';

export default function App() {
  useEffect(() => installInspectGuard(), []);

  return (
    <Routes>
      <Route path="/" element={<Login />} />
      <Route path="/chief-admin/login" element={<Login variant="chief" />} />
      {/* No login: the QR code printed on a lab report opens this. */}
      <Route path="/r/:token" element={<PublicReport />} />
      <Route path="/o/:token" element={<PublicOrder />} />
      {/* A payor's own login: book tests under its name and print its reports. */}
      <Route path="/payor/login" element={<Login variant="payor" />} />
      <Route path="/payor" element={<ProtectedRoute type="PAYOR_USER"><PayorPortal /></ProtectedRoute>} />

      <Route
        path="/chief-admin"
        element={<ProtectedRoute type="CHIEF_ADMIN"><ChiefAdminLayout /></ProtectedRoute>}
      >
        <Route index element={<ChiefAdminDashboard />} />
        <Route path="clients/new" element={<ProtectedRoute type="CHIEF_ADMIN" roles={['ADMIN', 'MARKETING', 'MARKETING_LEAD']}><ClientCreate /></ProtectedRoute>} />
        <Route path="clients/:id" element={<ClientDetail />} />
        <Route path="masters" element={<ProtectedRoute type="CHIEF_ADMIN" roles={['ADMIN', 'MARKETING', 'MARKETING_LEAD']}><ChiefTestMaster /></ProtectedRoute>} />
        <Route path="workflow" element={<ProtectedRoute type="CHIEF_ADMIN" roles={['ADMIN']}><ChiefWorkflow /></ProtectedRoute>} />
        <Route path="patient-titles" element={<ProtectedRoute type="CHIEF_ADMIN" roles={['ADMIN', 'MARKETING', 'MARKETING_LEAD']}><ChiefPatientTitles /></ProtectedRoute>} />
        <Route path="test-removal" element={<ProtectedRoute type="CHIEF_ADMIN" roles={['ADMIN', 'MARKETING', 'MARKETING_LEAD']}><ChiefTestRemoval /></ProtectedRoute>} />
        <Route path="removed-parameters" element={<ProtectedRoute type="CHIEF_ADMIN" roles={['ADMIN', 'MARKETING', 'MARKETING_LEAD']}><RemovedParameters /></ProtectedRoute>} />
        <Route path="data-reset" element={<ProtectedRoute type="CHIEF_ADMIN" roles={['ADMIN', 'MARKETING', 'MARKETING_LEAD']}><ClientDataReset /></ProtectedRoute>} />
        <Route path="users" element={<ProtectedRoute type="CHIEF_ADMIN" roles={['ADMIN', 'MARKETING', 'MARKETING_LEAD']}><ChiefAdminUsers /></ProtectedRoute>} />
        <Route path="sales-role-screens" element={<ProtectedRoute type="CHIEF_ADMIN" roles={['ADMIN']}><SalesRoleScreens /></ProtectedRoute>} />
        <Route path="client-messaging" element={<ProtectedRoute type="CHIEF_ADMIN" roles={['ADMIN']}><ClientMessaging /></ProtectedRoute>} />
        <Route path="lab-integration" element={<ProtectedRoute type="CHIEF_ADMIN" roles={['ADMIN', 'MARKETING_LEAD']}><LabIntegration /></ProtectedRoute>} />
        <Route path="tickets" element={<ProtectedRoute type="CHIEF_ADMIN" roles={['ADMIN', 'MARKETING', 'MARKETING_LEAD']}><ChiefAdminTickets /></ProtectedRoute>} />
        <Route path="integrations" element={<ProtectedRoute type="CHIEF_ADMIN" roles={['ADMIN', 'MARKETING', 'MARKETING_LEAD']}><Integrations /></ProtectedRoute>} />
        <Route path="sales-dashboard" element={<ProtectedRoute type="CHIEF_ADMIN" roles={['ADMIN', 'MARKETING', 'MARKETING_LEAD']}><SalesDashboard /></ProtectedRoute>} />
        <Route path="team-passwords" element={<ProtectedRoute type="CHIEF_ADMIN" roles={['ADMIN', 'MARKETING', 'MARKETING_LEAD']}><TeamPasswordReset /></ProtectedRoute>} />
        <Route path="role-screen-defaults" element={<ProtectedRoute type="CHIEF_ADMIN" roles={['ADMIN', 'MARKETING', 'MARKETING_LEAD']}><RoleScreenDefaults /></ProtectedRoute>} />
        <Route path="announcements" element={<ProtectedRoute type="CHIEF_ADMIN" roles={['ADMIN', 'MARKETING', 'MARKETING_LEAD']}><Announcements /></ProtectedRoute>} />
        <Route path="reset-password" element={<ProtectedRoute type="CHIEF_ADMIN"><ResetPassword /></ProtectedRoute>} />
      </Route>

      <Route
        path="/app"
        element={<ProtectedRoute type="CLIENT_USER"><AppLayout /></ProtectedRoute>}
      >
        <Route index element={<AppHome />} />
        {/* Lab pages: access comes from the screens the user's roles give (built-in or the lab's own). */}
        <Route path="masters" element={<ProtectedRoute type="CLIENT_USER" screens={['masters']}><Masters /></ProtectedRoute>} />
        <Route path="test-master" element={<ProtectedRoute type="CLIENT_USER" screens={['masters']}><TestMaster /></ProtectedRoute>} />
        <Route path="patient-titles" element={<ProtectedRoute type="CLIENT_USER" screens={['masters']}><PatientTitles /></ProtectedRoute>} />
        <Route path="test-removal" element={<ProtectedRoute type="CLIENT_USER" screens={['masters']}><TestRemoval /></ProtectedRoute>} />
        <Route path="payors" element={<ProtectedRoute type="CLIENT_USER" screens={['payors']}><Payors /></ProtectedRoute>} />
        <Route path="tickets" element={<Tickets />} />
        <Route path="billing" element={<ProtectedRoute type="CLIENT_USER" screens={['billing']}><FrontDesk /></ProtectedRoute>} />
        <Route path="orders" element={<ProtectedRoute type="CLIENT_USER" screens={['orders','billing']}><Orders /></ProtectedRoute>} />
        <Route path="orders/:billId/edit" element={<ProtectedRoute type="CLIENT_USER" screens={['order-edit']}><EditOrder /></ProtectedRoute>} />
        <Route path="billing/print/:billId" element={<ProtectedRoute type="CLIENT_USER" screens={['orders','billing']}><BillPrint /></ProtectedRoute>} />
        <Route path="lab" element={<ProtectedRoute type="CLIENT_USER" screens={['lab', 'barcode-receive', 'sample-send', 'wf-collection', 'wf-accession', 'wf-grossing', 'wf-result-entry', 'wf-quality-review', 'wf-doctor-approval']}><Laboratory /></ProtectedRoute>} />
        <Route path="barcode-receive" element={<ProtectedRoute type="CLIENT_USER" screens={['barcode-receive','lab']}><BarcodeReceive /></ProtectedRoute>} />
        <Route path="sample-send" element={<ProtectedRoute type="CLIENT_USER" screens={['sample-send','lab']}><SampleSend /></ProtectedRoute>} />
        <Route path="radiology" element={<ProtectedRoute type="CLIENT_USER" screens={['rad-patients', 'rad-prep', 'rad-acquisition', 'rad-reporting', 'rad-approval', 'rad-queue']}><Radiology /></ProtectedRoute>} />
        {/* The step screens are tabs inside Radiology; old links open that tab. */}
        {Object.entries({'preparation':'PREPARATION','acquisition':'ACQUISITION','reporting':'REPORTING','authentication':'AUTHENTICATION','token-queue':'QUEUE','patients':'PATIENTS'}).map(([path, step]) => <Route key={path} path={`radiology/${path}`} element={<Navigate to={`/app/radiology?step=${step}`} replace />} />)}
        <Route path="radiology/display" element={<ProtectedRoute type="CLIENT_USER" screens={['rad-display', 'rad-queue']}><TokenDisplay /></ProtectedRoute>} />
        {/* Microbiology: the culture workflow; its steps are tabs (?step=WORKLIST|RESULT|VERIFY). */}
        <Route path="microbiology" element={<ProtectedRoute type="CLIENT_USER" screens={['mb-worklist', 'mb-result', 'mb-verify', 'mb-authenticate']}><Microbiology /></ProtectedRoute>} />
        {/* Histopathology: the case life cycle; its screens are tabs (?step=WORKLIST|ACCESSION|PROCESSING|REPORT). */}
        <Route path="histopathology" element={<ProtectedRoute type="CLIENT_USER" screens={['hp-worklist', 'hp-accession', 'hp-processing', 'hp-report', 'hp-verify', 'hp-authenticate']}><Histopathology /></ProtectedRoute>} />
        <Route path="analyzer-setup" element={<ProtectedRoute type="CLIENT_USER" screens={['analyzer-setup']}><AnalyzerSetup /></ProtectedRoute>} />
        <Route path="microbiology/setup" element={<ProtectedRoute type="CLIENT_USER" screens={['mb-setup']}><CultureSetup /></ProtectedRoute>} />
        <Route path="radiology/setup" element={<ProtectedRoute type="CLIENT_USER" screens={['rad-setup']}><RadSetup /></ProtectedRoute>} />
        {/* Test-group workflow step screens */}
        {/* Workflow steps are tabs inside Laboratory; old step links open that tab. */}
        {[['collection', 'COLLECTION'], ['accession', 'ACCESSION'], ['grossing', 'GROSSING'], ['result-entry', 'RESULT_ENTRY'], ['quality-review', 'QUALITY_REVIEW'], ['doctor-approval', 'DOCTOR_APPROVAL']].map(([path, step]) => (
          <Route key={path} path={`wf/${path}`} element={<Navigate to={`/app/lab?step=${step}`} replace />} />
        ))}
        <Route path="workflow-config" element={<ProtectedRoute type="CLIENT_USER" adminOnly><WorkflowConfig /></ProtectedRoute>} />
        <Route path="pending-tests" element={<ProtectedRoute type="CLIENT_USER" screens={['pending-tests']}><PendingTests /></ProtectedRoute>} />
        <Route path="report/:billId" element={<ProtectedRoute type="CLIENT_USER" screens={['lab','billing','orders','reports','pending-tests']}><LabReport /></ProtectedRoute>} />
        <Route path="reports" element={<ProtectedRoute type="CLIENT_USER" screens={['reports']}><Reports /></ProtectedRoute>} />
        <Route path="report-branding" element={<ProtectedRoute type="CLIENT_USER" screens={['report-branding']}><ReportBranding /></ProtectedRoute>} />
        <Route path="payor-invoices" element={<ProtectedRoute type="CLIENT_USER" screens={['payor-invoices']}><PayorInvoices /></ProtectedRoute>} />
        <Route path="doctor-commission" element={<ProtectedRoute type="CLIENT_USER" screens={['doctor-commission']}><DoctorCommission /></ProtectedRoute>} />
        <Route path="payor-invoices/:invoiceId" element={<ProtectedRoute type="CLIENT_USER" screens={['payor-invoices']}><PayorInvoiceView /></ProtectedRoute>} />
        <Route path="test-parameters" element={<ProtectedRoute type="CLIENT_USER" screens={['test-parameters','masters']}><TestParameters /></ProtectedRoute>} />
        <Route path="users" element={<ProtectedRoute type="CLIENT_USER" adminOnly><Users /></ProtectedRoute>} />
        <Route path="departments" element={<ProtectedRoute type="CLIENT_USER" adminOnly><Departments /></ProtectedRoute>} />
        <Route path="locations" element={<ProtectedRoute type="CLIENT_USER" adminOnly><Locations /></ProtectedRoute>} />
        <Route path="processing-locations" element={<ProtectedRoute type="CLIENT_USER" adminOnly><ProcessingLocations /></ProtectedRoute>} />
        <Route path="roles" element={<ProtectedRoute type="CLIENT_USER" adminOnly><Roles /></ProtectedRoute>} />
        <Route path="role-screens" element={<Navigate to="/app/roles" replace />} />
        <Route path="reset-password" element={<ProtectedRoute type="CLIENT_USER"><ResetPassword /></ProtectedRoute>} />
      </Route>

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
