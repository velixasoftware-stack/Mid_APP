/**
 * A test sent to an outside lab (Orders > Send Out): not collected, resulted or
 * printed here - that lab's uploaded report is its report. Needs the bill
 * item's outsourceLabId / outsourceReportId loaded.
 */
const isSentOut = (item) => !!(item?.outsourceLabId || item?.outsourceReportId);
/** BillItem where: only tests done in this lab. */
const IN_HOUSE = { outsourceLabId: null, outsourceReportId: null };
const SENT_OUT_MESSAGE = 'This test was sent to an outside lab - upload its report from Orders > Send Out';

module.exports = { isSentOut, IN_HOUSE, SENT_OUT_MESSAGE };
