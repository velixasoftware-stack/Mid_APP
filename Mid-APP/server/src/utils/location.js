const { Op } = require('sequelize');
const { sequelize, Client, ClientLocation, ClientLocationTestPrice, ClientUserLocation, ClientTestProcessingLocation } = require('../models');

/** A client's active locations, Main first. */
function activeLocations(clientId) {
  return ClientLocation.findAll({
    where: { clientId, active: true },
    order: [['isMain', 'DESC'], ['name', 'ASC']],
  });
}

/**
 * The locations a user is tagged to, or null when they may work at every
 * location. Older single-location users (locationId only) count as tagged to it.
 */
async function allowedLocationIds(user) {
  if (!user || user.allLocations) return null;
  const tagged = await ClientUserLocation.findAll({ where: { userId: user.id }, attributes: ['locationId'] });
  const ids = tagged.map((t) => t.locationId);
  if (ids.length === 0 && user.locationId) ids.push(user.locationId);
  return ids;
}

/**
 * The location a login works at, checked against the user's own access.
 * With one location (or none) nothing is picked - that one is used. With
 * several, the login screen's pick is required, unless the user is tagged to
 * just one, which is then used. A tagged user may only pick their own.
 * `user` null = Chief Admin support login (all locations).
 * Returns { location } (null when the client has no locations) or { error }.
 */
async function resolveLoginLocation(clientId, user, requestedId) {
  const locations = await activeLocations(clientId);
  if (locations.length === 0) return { location: null };
  const allowed = await allowedLocationIds(user);
  const usable = allowed ? locations.filter((l) => allowed.includes(l.id)) : locations;
  if (usable.length === 0) return { error: 'You are not tagged to any active location. Please contact your admin.' };
  if (usable.length === 1 && (!requestedId || locations.length === 1)) return { location: usable[0] };
  const picked = locations.find((l) => l.id === Number(requestedId));
  if (!picked) return { error: 'Select a location' };
  if (!usable.includes(picked)) {
    return { error: `This user can log in only at ${usable.map((l) => l.name).join(', ')}` };
  }
  return { location: picked };
}

/**
 * Where-clause part that limits a list (bills, samples) to the location a
 * single-location user works at. All-location users see every location.
 */
function locationWhere(req) {
  return req.user?.locationFilter ? { locationId: req.user.locationFilter } : {};
}

/**
 * Lab-side sample lists for a single-location user. Before collection a sample
 * belongs to the location it was billed at; once collected it belongs to the
 * location that processes it (its Barcode Received and lab screens).
 *   stage 'collection' | 'processing' | 'both'
 */
function sampleLocationWhere(req, stage = 'both') {
  const L = req.user?.locationFilter;
  if (!L) return {};
  const processingHere = { [Op.or]: [{ processingLocationId: L }, { processingLocationId: null, locationId: L }] };
  if (stage === 'collection') return { locationId: L };
  if (stage === 'processing') return processingHere;
  return {
    [Op.or]: [
      { status: 'PENDING_COLLECTION', locationId: L },
      { [Op.and]: [{ status: { [Op.ne]: 'PENDING_COLLECTION' } }, processingHere] },
    ],
  };
}

/**
 * The center this session works at: a tagged user's location, or the
 * location an all-locations user logged in at (null = no location picked).
 * Sample Send / Sample Receiving work for this center only.
 */
function workLocationId(req) {
  return req.user?.locationFilter || req.user?.locationId || null;
}

/** Samples processed at location L (older ones without a processing location: where collected). */
function processedAt(L) {
  return { [Op.or]: [{ processingLocationId: L }, { processingLocationId: null, locationId: L }] };
}

/** testId -> the location that processes it, for tests billed at collectLocationId. */
async function processingLocationsFor(clientId, testIds, collectLocationId, transaction) {
  const rows = testIds.length
    ? await ClientTestProcessingLocation.findAll({ where: { clientId, testId: testIds }, transaction })
    : [];
  const byTest = new Map(rows.map((r) => [r.testId, r.locationId]));
  return (testId) => byTest.get(Number(testId)) || collectLocationId || null;
}

/**
 * Whether collected samples must be scanned in (Barcode Received) before
 * results: the lab's own setting, or always once tests are routed to
 * processing locations (the sample travels between locations).
 */
async function barcodeReceiveRequired(clientId) {
  const client = await Client.findByPk(clientId, { attributes: ['requireBarcodeReceive'] });
  if (client?.requireBarcodeReceive) return true;
  return (await ClientTestProcessingLocation.count({ where: { clientId } })) > 0;
}

/** The location new bills go to: this session's, else the client's Main one. */
async function sessionLocationId(req) {
  if (req.user?.locationId) return req.user.locationId;
  const main = await ClientLocation.findOne({ where: { clientId: req.user.clientId, isMain: true }, attributes: ['id'] });
  return main?.id || null;
}

/**
 * Swaps each ClientTestPrice row's price for the location's own price where
 * it has one. Main (or no location) keeps the client's prices as they are.
 */
async function applyLocationPrices(rows, locationId) {
  if (!locationId || rows.length === 0) return rows;
  const location = await ClientLocation.findByPk(locationId, { attributes: ['id', 'isMain'] });
  if (!location || location.isMain) return rows;
  const own = await ClientLocationTestPrice.findAll({ where: { locationId, testId: rows.map((r) => r.testId) } });
  const priceByTestId = new Map(own.map((p) => [p.testId, p.price]));
  for (const row of rows) {
    if (priceByTestId.has(row.testId)) row.setDataValue('price', priceByTestId.get(row.testId));
  }
  return rows;
}

/** Location details for the session's client object (header, prices screen). */
async function locationInfo(clientId, location) {
  const count = (await activeLocations(clientId)).length;
  return { locationId: location?.id || null, locationName: location?.name || null, multiLocation: count > 1 };
}

/** Bills/samples made before the client had locations move to its Main location. */
async function backfillMainLocation(clientId, mainId) {
  for (const table of ['bill', 'sample']) {
    await sequelize.query(`UPDATE ${table} SET "locationId" = :mainId WHERE "clientId" = :clientId AND "locationId" IS NULL`, {
      replacements: { mainId, clientId },
    });
  }
}

module.exports = {
  workLocationId, processedAt,
  allowedLocationIds,
  activeLocations, resolveLoginLocation, locationWhere, sampleLocationWhere, processingLocationsFor, barcodeReceiveRequired, sessionLocationId, applyLocationPrices, backfillMainLocation, locationInfo,
};
