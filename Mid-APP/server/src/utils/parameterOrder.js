// Parameters are shown in their Parameter Master "sequence" (1, 2, 3 ...)
// everywhere - result entry, the printed report, shared/trend reports.
// Parameters without a sequence go after the numbered ones, oldest first.

function seqOf(p) {
  const s = p?.sequence;
  return s == null || s === '' ? Number.MAX_SAFE_INTEGER : Number(s);
}

/** Sorts parameter objects (ParameterMaster rows/JSON) in place by sequence, then id. */
function sortParameters(params) {
  return params.sort((a, b) => seqOf(a) - seqOf(b) || (a.id || 0) - (b.id || 0));
}

/** Sorts Result rows in place by their ParameterMaster's sequence. */
function sortResultsByParameter(results) {
  return results.sort((a, b) => {
    const pa = a.ParameterMaster || {};
    const pb = b.ParameterMaster || {};
    return seqOf(pa) - seqOf(pb) || (pa.id || 0) - (pb.id || 0);
  });
}

/**
 * Where a test's sub headings print: Map parameter id -> [heading names] to put
 * just above it - the first parameter numbered at or after the heading. params:
 * the printed ones, in order. A heading with none before the next heading
 * (its parameters weren't entered) is left out.
 */
function headingsByParameter(params, headings) {
  const sorted = [...headings].sort((a, b) => a.sequence - b.sequence || a.id - b.id);
  const out = new Map();
  sorted.forEach((h, i) => {
    const next = sorted.slice(i + 1).find((x) => x.sequence > h.sequence);
    const first = params.find((p) => seqOf(p) >= h.sequence);
    if (!first || (next && seqOf(first) >= next.sequence)) return;
    out.set(first.id, [...(out.get(first.id) || []), h.name]);
  });
  return out;
}

module.exports = { sortParameters, sortResultsByParameter, headingsByParameter };
