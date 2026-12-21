/**
 * Microbiology (culture) helpers. A culture test is a Test Master test with
 * "Is Culture" ticked. Its sample is collected (and received) like any other;
 * then, instead of Result Entry, it goes through the culture workflow:
 *   Processing (inoculation) -> Incubation -> Organism Identification
 *   -> AST -> Verification -> Authentication (= report released)
 * The culture's data lives on the sample (Sample.culture, JSONB).
 */

// The culture's own steps, in order.
const STAGES = ['PROCESSING', 'INCUBATION', 'IDENTIFICATION', 'AST', 'VERIFICATION', 'AUTHENTICATION', 'DONE'];
const STAGE_LABEL = {
  RECEIVING: 'Sample Receiving',
  PROCESSING: 'Culture Processing',
  INCUBATION: 'Incubation',
  IDENTIFICATION: 'Organism Identification',
  AST: 'AST (Antibiotic Sensitivity)',
  VERIFICATION: 'Verification',
  AUTHENTICATION: 'Authentication',
  DONE: 'Report Released',
};
// Stages where the result (growth, organisms, AST) is entered.
const RESULT_STAGES = ['INCUBATION', 'IDENTIFICATION', 'AST'];
const GROWTH = { NO_GROWTH: 'No Growth', SIGNIFICANT: 'Significant Growth', MIXED: 'Mixed Growth' };
const INTERP = { S: 'Susceptible', I: 'Intermediate', R: 'Resistant' };

/** The culture step a sample is at ('RECEIVING' = not received / ready yet). */
function cultureStage(sample, ready) {
  if (sample.status === 'RELEASED') return 'DONE';
  const saved = sample.culture?.stage;
  if (saved && STAGES.includes(saved)) return saved;
  return ready ? 'PROCESSING' : 'RECEIVING';
}

/** Index of a stage (RECEIVING before every step). */
const stageIndex = (s) => (s === 'RECEIVING' ? -1 : STAGES.indexOf(s));

const clip = (v, n) => String(v ?? '').trim().slice(0, n);
const num = (v) => {
  const m = /-?\d+(\.\d+)?/.exec(String(v ?? '').replace(',', '.'));
  return m ? Number(m[0]) : null;
};

/**
 * S / I / R from the zone (mm) or MIC, given the antibiotic's breakpoints
 * (zone: S >= zoneS, R <= zoneR; MIC: S <= micS, R >= micR). '' when the
 * antibiotic has no breakpoints for what was entered.
 */
function interpret(ab, zone, mic) {
  const z = num(zone);
  if (z != null && ab && ab.zoneS != null && ab.zoneR != null && ab.zoneS !== '' && ab.zoneR !== '') {
    if (z >= Number(ab.zoneS)) return 'S';
    if (z <= Number(ab.zoneR)) return 'R';
    return 'I';
  }
  const m = num(mic);
  if (m != null && ab && ab.micS != null && ab.micR != null && ab.micS !== '' && ab.micR !== '') {
    if (m <= Number(ab.micS)) return 'S';
    if (m >= Number(ab.micR)) return 'R';
    return 'I';
  }
  return '';
}

/** Cleans one organism (with its AST) sent from the screens. */
function cleanOrganism(o, i) {
  const ast = o?.ast && typeof o.ast === 'object' ? o.ast : {};
  const rows = Array.isArray(ast.rows) ? ast.rows.slice(0, 80) : [];
  return {
    id: clip(o?.id, 20) || `o${Date.now().toString(36)}${i}`,
    name: clip(o?.name, 120),
    colonyCount: clip(o?.colonyCount, 40),
    unit: clip(o?.unit, 20) || 'CFU/mL',
    method: clip(o?.method, 80),
    remarks: clip(o?.remarks, 250),
    ast: {
      method: clip(ast.method, 60),
      standard: clip(ast.standard, 40),
      panel: clip(ast.panel, 80),
      rows: rows.map((r) => ({
        antibiotic: clip(r?.antibiotic, 80),
        code: clip(r?.code, 12),
        disc: clip(r?.disc, 20),
        zone: clip(r?.zone, 10),
        mic: clip(r?.mic, 16),
        interp: ['S', 'I', 'R'].includes(String(r?.interp || '').toUpperCase()) ? String(r.interp).toUpperCase() : '',
        comment: clip(r?.comment, 120),
        report: r?.report !== false, // printed on the report (the tick box)
      })).filter((r) => r.antibiotic),
    },
  };
}

/** One history line: who did what, when. */
function historyEntry(action, by, remarks = '') {
  return { at: new Date(), by, action, ...(remarks ? { remarks: clip(remarks, 300) } : {}) };
}

// ---------------- Standard lists (Culture Setup > Load standard list) ----------------

const DEFAULT_ORGANISMS = [
  'Escherichia coli', 'Klebsiella pneumoniae', 'Klebsiella oxytoca', 'Pseudomonas aeruginosa', 'Acinetobacter baumannii',
  'Proteus mirabilis', 'Proteus vulgaris', 'Enterobacter cloacae', 'Citrobacter freundii', 'Citrobacter koseri',
  'Morganella morganii', 'Serratia marcescens', 'Salmonella Typhi', 'Salmonella Paratyphi A', 'Shigella spp.',
  'Staphylococcus aureus', 'Methicillin-resistant Staphylococcus aureus (MRSA)', 'Coagulase-negative Staphylococcus',
  'Enterococcus faecalis', 'Enterococcus faecium', 'Streptococcus pyogenes', 'Streptococcus pneumoniae',
  'Streptococcus agalactiae', 'Viridans group Streptococci', 'Haemophilus influenzae', 'Burkholderia cepacia',
  'Stenotrophomonas maltophilia', 'Candida albicans', 'Candida tropicalis', 'Non-albicans Candida',
].map((name) => ({ name, gram: /Candida/.test(name) ? 'Fungus' : /Staphylo|Enterococ|Streptococ/.test(name) ? 'Gram Positive' : 'Gram Negative' }));

// Name, code and disc content. Breakpoints are left for the lab to enter (they
// depend on the organism group and the CLSI / EUCAST version the lab follows).
const DEFAULT_ANTIBIOTICS = [
  ['Amikacin', 'AK', '30'], ['Gentamicin', 'GEN', '10'], ['Netilmicin', 'NET', '30'], ['Tobramycin', 'TOB', '10'],
  ['Ampicillin', 'AMP', '10'], ['Amoxicillin / Clavulanate', 'AMC', '20/10'], ['Piperacillin / Tazobactam', 'TZP', '100/10'],
  ['Cefazolin', 'CZ', '30'], ['Cefuroxime', 'CXM', '30'], ['Cefoxitin', 'FOX', '30'], ['Ceftriaxone', 'CRO', '30'],
  ['Cefotaxime', 'CTX', '30'], ['Ceftazidime', 'CAZ', '30'], ['Cefepime', 'FEP', '30'], ['Cefoperazone / Sulbactam', 'CFS', '75/30'],
  ['Aztreonam', 'ATM', '30'], ['Imipenem', 'IPM', '10'], ['Meropenem', 'MEM', '10'], ['Ertapenem', 'ETP', '10'],
  ['Ciprofloxacin', 'CIP', '5'], ['Levofloxacin', 'LEV', '5'], ['Ofloxacin', 'OFX', '5'], ['Norfloxacin', 'NOR', '10'], ['Nalidixic Acid', 'NA', '30'],
  ['Cotrimoxazole', 'COT', '1.25/23.75'], ['Nitrofurantoin', 'NIT', '300'], ['Fosfomycin', 'FOS', '200'],
  ['Tetracycline', 'TE', '30'], ['Doxycycline', 'DO', '30'], ['Minocycline', 'MI', '30'], ['Tigecycline', 'TGC', '15'],
  ['Chloramphenicol', 'C', '30'], ['Azithromycin', 'AZM', '15'], ['Erythromycin', 'E', '15'], ['Clindamycin', 'CD', '2'],
  ['Penicillin', 'P', '10 U'], ['Oxacillin', 'OX', '1'], ['Vancomycin', 'VA', ''], ['Teicoplanin', 'TEI', '30'],
  ['Linezolid', 'LZ', '30'], ['Colistin', 'CL', ''], ['Polymyxin B', 'PB', ''],
  ['Fluconazole', 'FLC', '25'], ['Voriconazole', 'VRC', '1'],
].map(([name, code, disc]) => ({ name, code, disc, zoneS: '', zoneR: '', micS: '', micR: '' }));

const DEFAULT_PANELS = [
  { name: 'Urine - Gram Negative', antibiotics: ['Amikacin', 'Gentamicin', 'Ampicillin', 'Amoxicillin / Clavulanate', 'Piperacillin / Tazobactam', 'Cefuroxime', 'Ceftriaxone', 'Ceftazidime', 'Cefepime', 'Imipenem', 'Meropenem', 'Ciprofloxacin', 'Levofloxacin', 'Norfloxacin', 'Nalidixic Acid', 'Cotrimoxazole', 'Nitrofurantoin', 'Fosfomycin'] },
  { name: 'Gram Negative (General)', antibiotics: ['Amikacin', 'Gentamicin', 'Amoxicillin / Clavulanate', 'Piperacillin / Tazobactam', 'Cefoperazone / Sulbactam', 'Ceftriaxone', 'Ceftazidime', 'Cefepime', 'Aztreonam', 'Imipenem', 'Meropenem', 'Ciprofloxacin', 'Levofloxacin', 'Cotrimoxazole', 'Tetracycline', 'Tigecycline', 'Colistin'] },
  { name: 'Gram Positive', antibiotics: ['Penicillin', 'Oxacillin', 'Cefoxitin', 'Erythromycin', 'Clindamycin', 'Azithromycin', 'Gentamicin', 'Ciprofloxacin', 'Levofloxacin', 'Cotrimoxazole', 'Tetracycline', 'Doxycycline', 'Vancomycin', 'Teicoplanin', 'Linezolid'] },
  { name: 'Urine - Gram Positive', antibiotics: ['Penicillin', 'Ampicillin', 'Oxacillin', 'Cefoxitin', 'Ciprofloxacin', 'Levofloxacin', 'Norfloxacin', 'Nitrofurantoin', 'Fosfomycin', 'Tetracycline', 'Vancomycin', 'Linezolid'] },
  { name: 'Fungal (Yeast)', antibiotics: ['Fluconazole', 'Voriconazole'] },
];

const DEFAULT_MEDIA = [
  'Blood Agar', 'MacConkey Agar', 'CLED Agar', 'Chocolate Agar', 'Nutrient Agar', 'Mueller-Hinton Agar',
  'Sabouraud Dextrose Agar', 'XLD Agar', 'Selenite F Broth', 'Brain Heart Infusion Broth', 'Thioglycollate Broth', 'Blood Culture Bottle',
].map((name) => ({ name }));

const DEFAULT_INCUBATION = { temperature: '35 - 37 °C', period: '24 - 48 Hours', atmosphere: 'Aerobic' };

module.exports = {
  STAGES, STAGE_LABEL, RESULT_STAGES, GROWTH, INTERP, DEFAULT_INCUBATION,
  cultureStage, stageIndex, interpret, cleanOrganism, historyEntry, clip,
  DEFAULT_ORGANISMS, DEFAULT_ANTIBIOTICS, DEFAULT_PANELS, DEFAULT_MEDIA,
};
