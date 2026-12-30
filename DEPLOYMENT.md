# Deployment

## Managed platform deployment

The build log shows the platform built the application successfully. Deployment stopped at runtime because `GPP_JWT_SECRET` was missing.

In the platform environment variables/settings, add:

```dotenv
NODE_ENV=production
GPP_JWT_SECRET=<a random string of at least 32 characters>
PORT=3000
```

Generate the secret on a trusted local machine or server:

```bash
openssl rand -hex 48
```

Paste the generated value as `GPP_JWT_SECRET`. Do not use the example text, a short password, or a value committed to Git. Keep it stable across deployments because changing it invalidates existing sessions.

After setting the variable, redeploy or restart the service. The platform start command should remain `npm start`; that script runs `tsx server.ts --prod` and serves the built `dist` frontend.

For persistent application data, configure a persistent volume mounted at the platform's `GPP_DATA_DIR`. If `GPP_DATA_DIR` is not set, the app uses `/app/data` in the Docker image or the project `data` directory in a buildpack runtime. A platform volume is required to retain the database, uploads, and backups across container replacement.

## Docker deployment

This deployment runs the Node/Express server and built Vite frontend in one container. The container listens on port 3000 and stores the database, uploads, and backups in the named `app_data` volume.

## Requirements

- Docker Engine with Docker Compose v2
- A host firewall or reverse proxy
- A long random `GPP_JWT_SECRET`

## First deployment

1. Create `.env` in the project directory:

```bash
cp .env.example .env
```

2. Set a long random session secret in `.env`:

```bash
openssl rand -hex 48
```

Paste the output after `GPP_JWT_SECRET=`. Keep this value stable across deployments. Changing it logs out existing sessions.

3. Set the host port if 3000 is unavailable:

```dotenv
APP_PORT=3000
```

4. Build and start:

```bash
docker compose up -d --build
```

5. Check the container and health endpoint:

```bash
docker compose ps
docker compose logs --tail=100 app
curl http://localhost:3000/api/health
```

On first browser visit, create the HR administrator. The application does not use a seeded administrator account.

## Reverse proxy

For Nginx, Caddy, Traefik, or another HTTPS reverse proxy, forward requests to `127.0.0.1:3000` (or the configured `APP_PORT`). Set `TRUST_PROXY=1` when the app is directly behind one trusted proxy. Set `CORS_ORIGINS` only if a separate browser origin must call the API.

The application has no HTTPS listener of its own. Terminate TLS at the reverse proxy or load balancer.

## Updates

```bash
docker compose pull
docker compose up -d --build
docker compose ps
```

A source update should be committed and pulled to the server before rebuilding. The named `app_data` volume is retained during rebuilds and restarts.

## Backups

Back up the Docker volume before upgrades or changes to the deployment:

```bash
docker run --rm -v appraisal-system_app_data:/data -v "$PWD:/backup" alpine \
  tar czf /backup/appraisal-data-backup.tgz -C /data .
```

Restore into the same volume only when the app is stopped:

```bash
docker compose down
docker run --rm -v appraisal-system_app_data:/data -v "$PWD:/backup" alpine \
  sh -c 'rm -rf /data/* /data/.[!.]* /data/..?* 2>/dev/null || true; tar xzf /backup/appraisal-data-backup.tgz -C /data'
docker compose up -d
```

The volume name may differ if Compose is run with another project name. Check it with `docker volume ls`.

## Production checklist

- Use a unique long `GPP_JWT_SECRET` and keep it stable.
- Set `PUBLIC_DIRECTORY=false` for a private installation.
- Set `SEED_SAMPLE_FORMS=false` for a clean multi-organisation deployment.
- Put HTTPS termination and security headers at the reverse proxy/load balancer.
- Restrict host firewall access to HTTPS and SSH.
- Back up the `app_data` volume on a schedule.
- Keep one container instance connected to the named volume. Do not run multiple copies against the same database.
