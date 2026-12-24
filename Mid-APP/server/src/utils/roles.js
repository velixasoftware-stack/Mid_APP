// Client-side roles (assigned to ClientUser accounts, scoped to one client).
const ROLES = {
  ADMIN: 'ADMIN',
  FRONT_OFFICE: 'FRONT_OFFICE',
  LAB_USER: 'LAB_USER',
  MANAGER: 'MANAGER',
  MASTER_MANAGER: 'MASTER_MANAGER',
  // A lab's own sales person - picked as Sales Person on Ref Doctors and Payors.
  MARKETING: 'MARKETING',
};

const ALL_ROLES = Object.values(ROLES);

// Chief-Admin-side roles (assigned to ChiefAdmin accounts - SaaS operator staff).
// ADMIN reuses the same Role row/name as the client-side ADMIN role; it is a
// distinct grant in practice because ChiefAdmin and ClientUser are separate
// account types checked by separate middleware, never interchangeable.
const CHIEF_ADMIN_ROLES = {
  ADMIN: 'ADMIN',
  MARKETING: 'MARKETING',
  MARKETING_LEAD: 'MARKETING_LEAD',
};

const ALL_CHIEF_ADMIN_ROLES = Object.values(CHIEF_ADMIN_ROLES);

// The sales roles: each user sees only the clients assigned to them (as
// salesPerson). Which Chief Admin screens each sales role gets is set by
// ADMIN (Chief Admin > Sales Role Screens); the Dashboard (their clients) is always on.
const SALES_ROLES = [CHIEF_ADMIN_ROLES.MARKETING, CHIEF_ADMIN_ROLES.MARKETING_LEAD];
// Every Chief Admin screen ADMIN may give a sales role. Only two stay
// ADMIN-only, as handing them out would let a sales user make themselves
// ADMIN: Team management (creating users / changing roles) and Sales Role
// Screens itself. Client-specific screens still cover only the user's own clients.
const SALES_SCREEN_KEYS = [
  'create-client', 'masters', 'patient-titles', 'test-removal', 'removed-parameters',
  'data-reset', 'team-view', 'team-passwords', 'tickets', 'integrations', 'sales-dashboard',
  'role-screen-defaults', 'announcements',
];
// Used until ADMIN saves a choice for the role - what MARKETING always had.
const BUILTIN_SALES_ROLE_SCREENS = {
  MARKETING: ['create-client', 'tickets', 'team-passwords', 'sales-dashboard'],
  MARKETING_LEAD: ['create-client', 'tickets', 'team-passwords', 'sales-dashboard', 'team-view'],
};

// Every screen a client-side role can be granted access to, and which of the
// client-side roles have their screen access configurable at all (ADMIN
// always sees everything, by design - it's the role doing the configuring).
// 'order-settings' is not a menu item: it lets a role change the Orders screen's settings (cancel/refund, discounts, GST, barcode receive).
const ALL_SCREEN_KEYS = ['masters', 'payors', 'tickets', 'billing', 'orders', 'lab', 'reports', 'report-branding', 'payor-invoices', 'test-parameters', 'pending-tests', 'doctor-commission', 'barcode-receive', 'sample-send', 'order-settings',
  // Test-group workflow step screens (see utils/workflow.js).
  'wf-collection', 'wf-accession', 'wf-grossing', 'wf-result-entry', 'wf-quality-review', 'wf-doctor-approval',
  // Orders > Edit: each action its own permission (ticked per role in Roles & Screens).
  'order-edit', 'order-add-tests', 'order-edit-patient', 'order-due-collection', 'order-refund', 'order-post-discount',
  // See every user's collections on the Dashboard and in money reports (else only one's own bills).
  'finance-all',
  // Radiology module screens.
  'rad-setup', 'rad-prep', 'rad-acquisition', 'rad-reporting', 'rad-approval', 'rad-queue', 'rad-display', 'rad-patients', 'rad-revoke',
  'analyzer-setup', // Analyser Setup (lab's own analyzer interface) - Analyser Interface module only
  // Microbiology (culture workflow) screens.
  'mb-worklist', 'mb-result', 'mb-verify', 'mb-authenticate', 'mb-setup',
  'hp-worklist', 'hp-accession', 'hp-processing', 'hp-report', 'hp-verify', 'hp-authenticate'];
const CONFIGURABLE_ROLES = [ROLES.FRONT_OFFICE, ROLES.LAB_USER, ROLES.MANAGER, ROLES.MASTER_MANAGER, ROLES.MARKETING];

// Built-in fallback used the moment a role has no RoleScreenDefault row yet
// (e.g. right after this feature ships, before Chief Admin has saved anything).
// Mirrors the screens each role could already reach before this became configurable.
const BUILTIN_ROLE_SCREEN_DEFAULTS = {
  FRONT_OFFICE: ['billing', 'orders', 'pending-tests', 'order-edit', 'order-add-tests', 'order-edit-patient', 'order-due-collection'],
  LAB_USER: ['lab', 'pending-tests', 'barcode-receive', 'sample-send', 'wf-collection', 'wf-accession', 'wf-grossing', 'wf-result-entry'],
  MANAGER: ['finance-all', 'order-edit', 'order-add-tests', 'order-edit-patient', 'order-due-collection', 'order-refund', 'order-post-discount', 'wf-quality-review', 'wf-doctor-approval', 'reports', 'tickets', 'report-branding', 'payor-invoices', 'test-parameters', 'orders', 'pending-tests', 'doctor-commission', 'order-settings'],
  MASTER_MANAGER: ['masters', 'payors'],
  MARKETING: [], // Dashboard only until the lab Admin gives it screens
};

module.exports = {
  ROLES, ALL_ROLES, CHIEF_ADMIN_ROLES, ALL_CHIEF_ADMIN_ROLES,
  ALL_SCREEN_KEYS, CONFIGURABLE_ROLES, BUILTIN_ROLE_SCREEN_DEFAULTS,
  SALES_ROLES, SALES_SCREEN_KEYS, BUILTIN_SALES_ROLE_SCREENS,
};
