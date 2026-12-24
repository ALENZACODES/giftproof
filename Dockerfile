FROM node:20-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 python3-pil python3-numpy \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY . .

ENV NODE_ENV=production
ENV PORT=3000
ENV DATA_DIR=/app/data
EXPOSE 3000

# CLOTHSY_API_KEY and LIVE_PASSCODE are passed in as environment variables at run time.
# Without LIVE_PASSCODE, live try-on stays switched off and only the demo replay works.
CMD ["node", "server/app.js"]
