require('dotenv').config();
const bcrypt = require('bcryptjs');
const { sequelize, ChiefAdmin, Role, Client, ClientUser } = require('./models');
const { ALL_ROLES, ALL_CHIEF_ADMIN_ROLES, CHIEF_ADMIN_ROLES } = require('./utils/roles');
const { createInitialSubscription } = require('./controllers/client.controller');

/**
 * Local setup for Velixa VLIMS:
 *  - the built-in roles and the Chief Admin (from CHIEF_ADMIN_USERNAME / _PASSWORD)
 *  - one demo lab on subdomain "demo" (open http://demo.localhost:5200) with
 *    empty masters and one ADMIN user, so the lab side can be tried at once.
 * In real use labs are created by Chief Admin, and their users and roles on
 * the lab's own URL.
 */
async function seed() {
  await sequelize.sync();

  for (const name of new Set([...ALL_ROLES, ...ALL_CHIEF_ADMIN_ROLES])) {
    await Role.findOrCreate({ where: { name, clientId: null } });
  }
  console.log('Roles ready:', ALL_ROLES.join(', '), '/', ALL_CHIEF_ADMIN_ROLES.join(', '));

  const username = process.env.CHIEF_ADMIN_USERNAME || 'chiefadmin';
  const password = process.env.CHIEF_ADMIN_PASSWORD || 'ChangeMe@123';
  const adminRole = await Role.findOne({ where: { name: CHIEF_ADMIN_ROLES.ADMIN, clientId: null } });
  let chiefAdmin = await ChiefAdmin.findOne({ where: { username } });
  if (!chiefAdmin) {
    chiefAdmin = await ChiefAdmin.create({ username, passwordHash: await bcrypt.hash(password, 10), name: 'Chief Admin' });
    console.log(`Chief Admin created: ${username}`);
  } else {
    console.log('Chief Admin already exists, skipping.');
  }
  await chiefAdmin.setRoles([adminRole]);

  const today = new Date();
  const [client, created] = await Client.findOrCreate({
    where: { subdomain: 'demo' },
    defaults: {
      clientCode: 'CLI0001', clientName: 'Demo Diagnostics', mobile: '9999999999', email: 'demo@example.test',
      monthlyAmount: 0, paymentStatus: 'PAID',
    },
  });
  if (created) {
    const end = new Date(today.getFullYear() + 1, today.getMonth(), today.getDate());
    await createInitialSubscription(client, undefined, { from: today, to: end }, true);
    const admin = await ClientUser.create({
      clientId: client.id, username: 'admin', passwordHash: await bcrypt.hash('Admin@123', 10), name: 'Demo Admin',
    });
    await admin.setRoles([adminRole]);
    console.log('Demo lab created: http://demo.localhost:5200  (admin / Admin@123)');
  } else {
    console.log('Demo lab already exists, skipping.');
  }

  await sequelize.close();
}

seed().catch((err) => {
  console.error(err);
  process.exit(1);
});
