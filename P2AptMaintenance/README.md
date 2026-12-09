# Apartment Maintenance System: earlier MongoDB version

This folder keeps the earlier version of the app, which used MongoDB only. The current app, with Redis, is in the repository root.

## Stack

Node.js · Express · EJS · Bootstrap · MongoDB

| Path | Contents |
| --- | --- |
| `routes/index.js` | Pages and form handlers |
| `db/dbConnector_Mongo.js` | MongoDB queries |
| `views/` | EJS pages |
| `queries/` | Five example MongoDB queries |

## Run the app

```bash
npm install
npm start
```

## Run the example queries

1. Import the sample data into a local MongoDB:

   ```bash
   mongoimport -h localhost:27017 -d aptMaintenance -c tenants --file aptMaintenance.json
   ```

2. Install the MongoDB driver if needed (`npm install mongodb`), then run a query:

   ```bash
   node queries/query1.js
   ```

| File | What it does |
| --- | --- |
| `query1.js` | Counts the repairs in progress |
| `query2.js` | Lists the five contractors with the lowest labor cost |
| `query3.js` | Totals the labor cost of each available contractor |
| `query4.js` | Changes the request title of one tenant |
| `query5.js` | Finds the most common request title |
