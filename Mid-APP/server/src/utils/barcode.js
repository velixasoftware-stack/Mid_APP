const { Op } = require('sequelize');
const { sequelize, Client, Sample } = require('../models');

/**
 * Sample barcodes: 10 characters = the client's 3-letter prefix + a 7-digit
 * running number of its own, e.g. ABC Diagnostics -> ABC0000001, ABC0000002 ...
 *
 * The prefix is the first 3 letters of the client's name, fixed once and
 * stored on the client (Client.barcodePrefix). Barcodes are unique across all
 * clients, so if another client already has those letters (two "NAVANI ..."
 * labs, several "SRI ..." labs) the nearest free combination is used - first
 * letter + other letters of the name, then + A-Z - e.g. a second NAVANI gets NAD.
 */

const PREFIX_LOCK = 939999999; // one prefix assigned at a time, platform-wide
const SERIES_LOCK = 930000000; // + clientId: one barcode series per client at a time
const SERIES_RE = (prefix) => new RegExp(`^${prefix}\\d{7}$`);

function candidates(name) {
  const letters = String(name || '').toUpperCase().replace(/[^A-Z]/g, '') || 'LAB';
  const out = [];
  const push = (p) => { if (p.length === 3 && !out.includes(p)) out.push(p); };
  push(letters.slice(0, 3).padEnd(3, 'X'));
  // first letter + two later letters of the name, in order
  for (let i = 1; i < letters.length; i += 1) for (let j = i + 1; j < letters.length; j += 1) push(letters[0] + letters[i] + letters[j]);
  // first two letters + any letter, then first letter + any two letters
  const AZ = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  for (const c of AZ) push(letters.slice(0, 2).padEnd(2, 'X') + c);
  for (const a of AZ) for (const b of AZ) push(letters[0] + a + b);
  return out;
}

/** The client's 3-letter barcode prefix - assigned (uniquely) the first time it's needed. */
async function barcodePrefix(clientId, transaction) {
  const client = await Client.findByPk(clientId, { attributes: ['id', 'clientName', 'barcodePrefix'], transaction });
  if (client?.barcodePrefix) return client.barcodePrefix;
  await sequelize.query('SELECT pg_advisory_xact_lock(:key)', { replacements: { key: PREFIX_LOCK }, transaction });
  const fresh = await Client.findByPk(clientId, { attributes: ['id', 'clientName', 'barcodePrefix'], transaction });
  if (fresh.barcodePrefix) return fresh.barcodePrefix;
  const taken = new Set((await Client.findAll({ where: { barcodePrefix: { [Op.ne]: null } }, attributes: ['barcodePrefix'], raw: true, transaction })).map((c) => c.barcodePrefix));
  const prefix = candidates(fresh.clientName).find((p) => !taken.has(p));
  await fresh.update({ barcodePrefix: prefix }, { transaction });
  return prefix;
}

/**
 * The next `count` barcodes of this client's series. Must run inside the
 * transaction that creates the samples: the per-client lock makes two orders
 * saved at the same moment wait for each other, so numbers never repeat.
 */
async function nextBarcodes(clientId, count, transaction) {
  if (count <= 0) return [];
  const prefix = await barcodePrefix(clientId, transaction);
  await sequelize.query('SELECT pg_advisory_xact_lock(:key)', { replacements: { key: SERIES_LOCK + Number(clientId) }, transaction });
  const [row] = await sequelize.query(
    'SELECT MAX(CAST(SUBSTRING(barcode FROM 4) AS INTEGER)) AS n FROM sample WHERE barcode ~ :re',
    { replacements: { re: `^${prefix}[0-9]{7}$` }, type: sequelize.QueryTypes.SELECT, transaction },
  );
  let n = Number(row?.n) || 0;
  const out = [];
  while (out.length < count) {
    n += 1;
    if (n > 9999999) throw new Error(`Barcode series ${prefix} is full`);
    out.push(`${prefix}${String(n).padStart(7, '0')}`);
  }
  return out;
}

module.exports = { nextBarcodes, barcodePrefix, candidates, SERIES_RE };
