import api from '../api/client';

// A test (or order) sent to an outside lab: SENT -> REPORT_UPLOADED -> COMPLETED (printed).
export const OUTSOURCE_STATUS = {
  SENT: { label: 'Sent out - report awaited', badge: 'PENDING' },
  REPORT_UPLOADED: { label: 'Report uploaded - not printed', badge: 'CREATED' },
  COMPLETED: { label: 'Completed', badge: 'RELEASED' },
};

/** A sent test's report status, in the two words staff look for. */
export const reportUploadStatus = (outsource) => (outsource?.reportId
  ? { label: outsource.status === 'COMPLETED' ? 'Report uploaded · printed' : 'Report uploaded', badge: 'RELEASED' }
  : { label: 'Report not uploaded', badge: 'PENDING' });

/**
 * Opens one uploaded report, printed on the outside lab's letterhead, as a PDF
 * in a new tab (print it from there). The server marks its tests Completed,
 * unless view is set (just looking at the file).
 * The tab is opened before the request so pop-up blockers allow it.
 */
export async function openOutsourceReport(billId, reportId, view = false) {
  const win = window.open('', '_blank');
  try {
    const { data } = await api.post(`/report-view/bills/${billId}/outsource/print`, { reportId, view }, { responseType: 'blob' });
    const url = URL.createObjectURL(new Blob([data], { type: 'application/pdf' }));
    if (win) win.location.href = url;
    else window.location.href = url;
  } catch (err) {
    win?.close();
    let message = 'Could not open the report';
    const body = err.response?.data;
    if (body instanceof Blob) {
      try { message = JSON.parse(await body.text()).message || message; } catch { /* not JSON */ }
    }
    throw new Error(message);
  }
}
