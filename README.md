# LeadHive API

Node, Express, Sequelize and MySQL.

## Setup

1. Create an empty database:

   ```sql
   CREATE DATABASE leadhive_db CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
   ```

2. Copy `.env.example` to `.env` and fill it in.
3. Install and set up:

   ```bash
   npm install
   npm run db:migrate
   npm run create-admin
   ```

4. Remove `NODE_LEADHIVE_ADMIN_PASSWORD` from `.env`.
5. Start with `npm run dev`, or `npm start` on a server.

## Database changes

All changes go through files in `migrations/`. Never edit one that has already run on the live database. Add a new one.

| Command | What it does |
|---|---|
| `npm run db:migrate` | Applies new migrations |
| `npm run db:status` | Shows which have run |
| `npm run db:undo` | Undoes the last one |

On the server, back up the database, then run `npm run db:migrate` once per deployment, before restarting the app.
