const { MongoClient } = require("mongodb");

const url = "mongodb://localhost:27017";

const client = new MongoClient(url);

async function updateUser() {
  try {
    const myDB = client.db("aptMaintenance");
    const users = myDB.collection("tenants");

    // Change the request title of tenant 3
    const result = await users.updateOne({ user_id: 3 }, { $set: { "request.title": "Broken AC" } });
    console.log(`Tenants updated: ${result.modifiedCount}`);
  } finally {
    await client.close();
  }
}

updateUser();
