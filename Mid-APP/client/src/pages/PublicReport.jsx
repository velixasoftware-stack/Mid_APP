import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import LabReport from './Lab/LabReport';

// The report is laid out for A4 (about 820px wide on screen). On a phone it is
// shown at that same layout, scaled down to the screen width - instead of
// squeezing the columns until the patient details break letter by letter.
const SHEET_W = 820;
const fitFor = () => Math.min(1, (window.innerWidth - 12) / SHEET_W);

/**
 * Opened from the QR code on a printed lab report or bill receipt (/r/<token>):
 * the patient's details and results, no login. View and print only.
 */
export default function PublicReport() {
  const { token } = useParams();
  const [fit, setFit] = useState(fitFor);
  useEffect(() => {
    const onResize = () => setFit(fitFor());
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  return (
    <div className={`public-report${fit < 1 ? ' public-report-fit' : ''}`} style={{ '--report-fit': fit }}>
      <LabReport publicToken={token} />
    </div>
  );
}
