# Apartment Maintenance System

[![Tests](https://github.com/stephanesorho/PAptMaintenance/actions/workflows/tests.yml/badge.svg)](https://github.com/stephanesorho/PAptMaintenance/actions/workflows/tests.yml)

Keeps track of repairs in an apartment building: who asked, how urgent it is, and whether it’s done.

[Live app](https://apartment-maintenance-ezvj.onrender.com/) · [Portfolio](https://stephanesorho.github.io/projects.html#apartment)

> [!IMPORTANT]
> **Sign in to try everything.** Anyone can browse the live app, but adding, editing and deleting need the manager account. Click **Sign in** at the top right and use:
>
> | Email | Password |
> | --- | --- |
> | `building.manager@example.com` | `Repairs2026!` |
>
> The live app holds sample data only, and it goes back to the original samples once a week.

![Home page with tenant and request counts](docs/screenshots/home.png)

## Screenshots

| Tenants | Requests |
| --- | --- |
| ![Tenants list](docs/screenshots/tenants.png) | ![Requests list](docs/screenshots/requests.png) |

| Create a request | Edit a request and see its history | On a phone |
| --- | --- | --- |
| ![Create request form](docs/screenshots/create-request.png) | ![Edit request form](docs/screenshots/edit-request.png) | ![Requests on a phone](docs/screenshots/requests-mobile.png) |

## What it does

- **Tenants:** create, list, edit and delete tenants (name, unit number, phone, email), 10 per page, and search all of them by name or unit number. Deleting a tenant asks for confirmation first, then offers Undo for 5 seconds.
- **Requests:** a tenant can have one open repair request at a time, with a title, a priority (low, medium, high), a status (Pending, In-Progress, Completed) and the contractor in charge. Requests can be filtered by status and priority, sorted, created, edited and deleted; when creating one, the tenant is found by typing a name or a unit number and picking a suggestion.
- **History:** each request keeps a dated record of when it was opened and of every change to its status, priority or title, and shows how many days it took to complete.
- **Manager sign-in:** anyone can look around; adding, editing and deleting need the manager account (see the sign-in details at the top).
- **At a glance:** the home page shows the number of tenants, open requests and high-priority requests.

## Data model

![Relational diagram: each request belongs to one tenant, and a tenant has at most one request](docs/data-model.svg)

The same data was designed three ways:

- **Relational:** two tables, `tenant` and `request`, linked by `request.user_id` (a foreign key to `tenant.user_id`, unique so a tenant has at most one request). The first version of the app used this design with SQLite: [P1AptMaintenance_nodeExpressSqliteEJS](https://github.com/stephanesorho/P1AptMaintenance_nodeExpressSqliteEJS).
- **Document (MongoDB):** the app stores each tenant as one document, with their request inside it:

  ```json
  {
    "user_id": 1,
    "name": "Diane-marie Meads",
    "apt_number": 247,
    "phone": "(312) 555-0101",
    "email": "dmeads0@jiathis.com",
    "request": { "request_id": 1, "title": "Clogged drain" },
    "maintenance": {
      "priority": "high",
      "status": "In-Progress",
      "history": [
        { "at": "2026-11-29T09:00:00Z", "event": "opened", "to": "high" },
        { "at": "2026-11-30T09:30:00Z", "event": "status", "from": "Pending", "to": "In-Progress" }
      ]
    }
  }
  ```

- **In-memory (Redis):** request titles are kept in one Redis hash, `request`, with one field per request (`request:<request_id>` → title), so the requests list can show them quickly.

## Stack

Node.js · Express · EJS · Bootstrap · MongoDB · Redis

## Project structure

| Path | Contents |
| --- | --- |
| `app.js`, `bin/www` | Express app and server |
| `routes/index.js` | Pages and form handlers |
| `routes/auth.js` | Manager sign-in |
| `test/app.test.js` | Tests: starts the app on a throwaway database and goes through every page |
| `db/db_MongoRedis.js` | MongoDB and Redis queries |
| `views/` | EJS pages |
| `aptMaintenance.json` | Sample data, loaded into an empty database on first start |
| `P2AptMaintenance/` | Earlier MongoDB-only version, with five example queries |

## Run locally

```bash
npm install
npm start        # http://localhost:3000
npm test         # starts the app on a throwaway database and checks every page
```

Environment variables:

- `MONGO_URL`: MongoDB connection string (default `mongodb://localhost:27017`)
- `REDIS_URL`: Redis connection string. Without it, an in-memory store is used instead.
- `MANAGER_EMAIL`, `MANAGER_PASSWORD`: the manager account. Without them, the account at the top of this page is used.
- `RESET_DAYS`: how often the sample data is put back, in days (default 7; `0` turns it off).
- `SESSION_SECRET`: signs the sign-in cookie. Without it, a new one is made at each start, which signs the manager out.
