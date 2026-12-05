# Velixa VLIMS

Multi-lab LIMS. Built from the Velixa LIMS app (`D:\playwright\app`), with three changes:

1. **Each lab has its own URL.** `care.thevelixa.in` is the lab "care", and `mani.thevelixa.in` is the lab "mani". Staff sign in with a username and password only; there is no client code.
2. **One database, separate data.** Every lab's rows carry its `clientId`. A lab sees only its own data, including its own masters (tests, parameters, groups, patient titles, prices, packages, payors). A new lab starts with empty masters.
3. **Users and roles are created inside the lab.** The lab's ADMIN does this at Admin → Users and Admin → Roles & Screens. A lab can create its own roles, such as "Phlebotomist", and choose the screens each role can open.

The Chief Admin login works at `/chief-admin/login` on any address. Chief Admin can also sign in on **any lab's URL** with their own credentials and work there as that lab's admin. This is how a new lab gets its first users and roles.

## Run locally

```
cd velixa-vlims/server
npm install
copy .env.example .env     # set DB_* (Postgres on port 5433) and JWT_SECRET
npm run seed               # roles, Chief Admin, and a "demo" lab with user admin / Admin@123
npm run dev                # API on http://localhost:4200

cd velixa-vlims/client
npm install
npm run dev                # http://localhost:5200
```

- Chief Admin: http://localhost:5200/chief-admin/login
- A lab: http://demo.localhost:5200 (or http://care.localhost:5200 once "care" exists). Browsers resolve `*.localhost` on their own.
- If subdomains are not available, open http://localhost:5200/?lab=care once. The tab remembers the lab.

## How the lab is found

- **Browser:** `client/src/utils/tenant.js` reads the subdomain from the address and sends it as the `X-Tenant` header.
- **Server:** `server/src/utils/tenant.js` reads that header, or the Host header if the header is missing, and finds the client with that `subdomain`.
- **Tokens:** a token belongs to one lab. `auth.middleware.js` refuses a care token used on the mani URL.
- **Reserved names:** `www`, `admin`, `api`, `app`, `lims` and others cannot be used as a lab subdomain. `lims` is the existing live app.

## Access control

Server routes check **screens**, not role names: `requireScreen(...)` in `middleware/role.middleware.js`.

A user's screens are:

- the effective screens of their built-in roles (FRONT_OFFICE, LAB_USER, MANAGER, MASTER_MANAGER), plus
- the screens of the lab's own roles (`role_master` rows with that lab's `clientId`).

ADMIN can open everything.

## Deploying (not set up yet)

- **DNS:** add a wildcard record `*.thevelixa.in` that points to the web host.
- **API:** set `TENANT_BASE_DOMAIN=thevelixa.in`. CORS already allows every https subdomain of it.
- **Separation:** the deploy files that pointed at the live app were removed on purpose. This project needs its own database and its own services.
