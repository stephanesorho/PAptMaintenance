# Apartment Maintenance System

Keeps track of repairs in an apartment building: who asked, how urgent it is, and whether it’s done.

[Live app](https://apartment-maintenance-ezvj.onrender.com/) · [Portfolio](https://stephanesorho.github.io/projects.html#apartment)

![Home page with tenant and request counts](docs/screenshots/home.png)

## Screenshots

| Tenants | Requests |
| --- | --- |
| ![Tenants list](docs/screenshots/tenants.png) | ![Requests list](docs/screenshots/requests.png) |

| Create a request | Edit a request | On a phone |
| --- | --- | --- |
| ![Create request form](docs/screenshots/create-request.png) | ![Edit request form](docs/screenshots/edit-request.png) | ![Requests on a phone](docs/screenshots/requests-mobile.png) |

## What it does

- **Tenants:** create, list, edit and delete tenants (name, unit number, phone, email), and search them by name or unit number. Deleting a tenant asks for confirmation first, then offers Undo for 5 seconds.
- **Requests:** a tenant can have one open repair request at a time, with a title, a priority (low, medium, high), a status (Pending, In-Progress, Completed) and the contractor in charge. Requests can be created, edited and deleted; when creating one, the tenant is found by typing a name or a unit number and picking a suggestion.
- **At a glance:** the home page shows the number of tenants, open requests and high-priority requests.

## Data model

![Relational diagram: each request belongs to one tenant, and a tenant has at most one request](docs/data-model.svg)

The same data was designed three ways:

- **Relational:** two tables, `tenant` and `request`, linked by `request.user_id` (a foreign key to `tenant.user_id`, unique so a tenant has at most one request). The first version of the app used this design with SQLite: [P1AptMaintenance_nodeExpressSqliteEJS](https://github.com/stephanesorho/P1AptMaintenance_nodeExpressSqliteEJS).
- **Document (MongoDB):** the app stores each tenant as one document, with their request inside it:

  ```json
  {
    "user_id": 1,
    "name": "Gina Orp",
    "apt_number": 267,
    "phone": "(212) 555-0123",
    "email": "gorp@example.com",
    "request": { "request_id": 57, "title": "fix faucet" },
    "maintenance": { "priority": "low", "status": "Pending" }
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
| `db/db_MongoRedis.js` | MongoDB and Redis queries |
| `views/` | EJS pages |
| `aptMaintenance.json` | Sample data, loaded into an empty database on first start |
| `P2AptMaintenance/` | Earlier MongoDB-only version, with five example queries |

## Run locally

```bash
npm install
npm start        # http://localhost:3000
```

Environment variables:

- `MONGO_URL`: MongoDB connection string (default `mongodb://localhost:27017`)
- `REDIS_URL`: Redis connection string. Without it, an in-memory store is used instead.
