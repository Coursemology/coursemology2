# Coursemology Authentication Provider

We are now using [Keycloak](https://www.keycloak.org/) as our Identity and Access Management (IAM) solution.

## Installation Guide

### Getting Started

These commands should be run with the working directory `coursemology2/authentication` (the same directory this README file is in)

1. Make sure you have docker and also docker-compose installed.

2. Run the following command

   ```
   docker build -t coursemology_auth .
   ```

3. Run the following commands to initialize the `.env` and `keycloak.conf` files over here

   ```
   cp env .env
   cp keycloak.conf.example keycloak.conf
   ```

   As in production, Keycloak's server options (database user, hostname, port, the first admin) are in `keycloak.conf`, and only the database URL comes from `.env`. If `keycloak.conf` is missing, Docker creates an empty directory in its place and Keycloak fails to start: delete the directory and copy the file.

   Keycloak 26 migrates a database created by an earlier version on its first start, and the migration can't be undone. To keep a Keycloak 24 database for other branches, copy it first, for example `createdb -T coursemology_keycloak coursemology_keycloak_24` while Keycloak is stopped.

4. Create an empty coursemology_keycloak database in postgresql by running the following command

   ```
   psql -c "CREATE DATABASE coursemology_keycloak;" -d postgres
   ```

5. From a terminal, enter the following command to start Keycloak:

   ```
   docker compose up
   ```

   If the above does not work (happened sometimes), you can instead opt to run the following command:

   ```
   docker-compose up
   ```

6. The authentication pages can be accessed via `http://localhost:8443/admin`

## Further Guide

The local setup requires the authentication provider container to connect to the postgres service running on the host machine. On Windows and Mac, this is already set up by Docker Desktop, which lets the container do this by accessing the `host.docker.internal` hostname. On Linux devices, this can be set up by either:
- installing [Docker Desktop for Linux](https://docs.docker.com/desktop/setup/install/linux/); **or**
- changing the `KC_NETWORK_MODE` environment variable to `host`, and adding the following to the docker-compose service declaration:

  ```yaml
  
  services:
    coursemology_auth:
      container_name: coursemology_authentication
        ...
        extra_hosts:
        - 'host.docker.internal:127.0.0.1'

  ```

### The realm import

`import/coursemology_realm.json` holds two realms. `coursemology` mirrors production's realm, without the external services (Cikgo, Codaveri, Koditsu), and `coursemology_test` is what the specs use. Both are built from the same production realm, so specs sign in through the same flows as development. The test realm differs only in its name, its app URL (`http://localhost:3200`), its database (`coursemology_test`), in reloading a cached user whose username or email changed in the database, since specs reuse user IDs, and in keeping cached users for a second instead of a minute. Keycloak imports them only into a database that doesn't have them yet; realms that already exist are left alone. To pick up a changed realm file, rebuild the image (the Dockerfile copies the file into it), then start over with an empty database:

```
docker compose down
docker build -t coursemology_auth .
psql -d postgres -c "DROP DATABASE coursemology_keycloak;" -c "CREATE DATABASE coursemology_keycloak;"
docker compose up
```

### The backend client's secret

For certain operations within Coursemology (such as adding/editing instances), the client_secret defined in the Rails credentials must match the settings inside Keycloak. The realm import carries no real secret (`coursemology-backend`'s is a masked placeholder), so after a new setup, copy the secret across with the following instructions:

1. Sign-in to the Keycloak admin authentication page

> Username: `admin` (defined in `bootstrap-admin-username` inside ./keycloak.conf)
>
> Password: `password` (defined in `bootstrap-admin-password` inside ./keycloak.conf)

2. Navigate to [the Coursemology realm](http://localhost:8443/admin/master/console/#/coursemology), or by choosing `coursemology` in the top-left dropdown box

3. Navigate to Clients, then click on the Client ID named `coursemology-backend`

4. Navigate to Credentials and you will see the Client Secret. Regenerate it if necessary.

Following the instructions in the [Rails credentials config](../config/credentials/README.md), copy-paste the client secret in the appropriate section:
```yaml
...
keycloak:
  ...
  backend:
    client_id: <value from Keycloak configuration>
    client_secret: <value from Keycloak configuration>
...
```

5. Finally, your Keycloak setup for Coursemology is finished and you are safe to proceed to the next step inside the Coursemology setup guide.
