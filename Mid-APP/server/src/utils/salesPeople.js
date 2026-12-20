const { ClientUser, Role } = require('../models');

/** The lab's sales people: its active users with the MARKETING role (picked as Sales Person). */
async function listSalesPeople(clientId) {
  const users = await ClientUser.findAll({
    where: { clientId, active: true, isSystemUser: false },
    include: [{ model: Role, where: { name: 'MARKETING' }, attributes: [], through: { attributes: [] } }],
    attributes: ['id', 'name', 'username', 'mobile'],
    order: [['name', 'ASC']],
  });
  return users.map((u) => ({ id: u.id, name: u.name || u.username, username: u.username, mobile: u.mobile || null }));
}

/** Checks a Sales Person id for this lab. Returns null (none / fine) or an error message. */
async function salesPersonProblem(clientId, salesUserId) {
  if (salesUserId == null || salesUserId === '') return null;
  const ok = (await listSalesPeople(clientId)).some((u) => u.id === Number(salesUserId));
  return ok ? null : 'Choose a Sales Person from your users with the Marketing role';
}

module.exports = { listSalesPeople, salesPersonProblem };
