FROM node:20-alpine

WORKDIR /app
COPY . /app

# Offline, zero-dependency verification entrypoint.
# Defaults WORKSPACE_DIR to /app/workspace.
CMD ["node", "verifier/run_all.js"]
