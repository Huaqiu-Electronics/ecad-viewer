FROM debian:bookworm AS build
ARG IMAGE_TAG=""

RUN apt-get update && \
    apt-get install -y --no-install-recommends curl python3-dev git python3-pip python3-venv ca-certificates && \
    rm -rf /var/lib/apt/lists/*

RUN curl -fsSL https://deb.nodesource.com/setup_20.x | bash - && \
    apt-get update && apt-get install -y --no-install-recommends nodejs && \
    rm -rf /var/lib/apt/lists/*

# Use the exact service-branch checkout supplied by the publishing workflow,
# not the repository default branch (which contains different workspaces).
WORKDIR /src
COPY . /src

RUN git clone --depth 1 https://github.com/Huaqiu-Electronics/ecad-viewer-docker-scripts.git /src/ecad-viewer-docker-scripts

RUN set -ex; \
    npm ci; \
    npm run build-all -w ecad-viewer-app; \
    mv packages/ecad-viewer-app/static /app; \
    mv packages/ecad-viewer-app/build /app/ecad_viewer; \
    echo "IMAGE_TAG=$IMAGE_TAG"; \
    if [ -n "$IMAGE_TAG" ]; then \
      cp /app/ecad_viewer/ecad-viewer.js "/app/ecad_viewer/ecad-viewer-$IMAGE_TAG.js"; \
      sed -i "s|ecad_viewer/ecad-viewer.js|ecad_viewer/ecad-viewer-$IMAGE_TAG.js|g" /app/index.html; \
    fi; \
    mv /src/ecad-viewer-docker-scripts /app/scripts; \
    rm -rf /app/scripts/.git

FROM debian:bookworm AS runtime
ARG USER_NAME=kicad
ARG USER_UID=1000
ARG USER_GID=$USER_UID

LABEL org.opencontainers.image.authors="https://github.com/Huaqiu-Electronics" \
      org.opencontainers.image.url="https://eda.cn" \
      org.opencontainers.image.documentation="https://docs.eda.cn/" \
      org.opencontainers.image.source="https://github.com/Huaqiu-Electronics/ecad-viewer" \
      org.opencontainers.image.vendor="Huaqiu-Electronics" \
      org.opencontainers.image.licenses="GPL-3.0-or-later" \
      org.opencontainers.image.description="ECAD Viewer Service"

RUN apt-get update && \
    apt-get install -y --no-install-recommends python3 sudo && \
    rm -rf /var/lib/apt/lists/*

COPY --from=build /app /app
RUN groupadd --gid "$USER_GID" "$USER_NAME" && \
    useradd --uid "$USER_UID" --gid "$USER_GID" -m "$USER_NAME" && \
    usermod -aG sudo "$USER_NAME" && \
    echo '%sudo ALL=(ALL) NOPASSWD:ALL' >> /etc/sudoers && \
    chmod -R 777 /app

USER $USER_NAME
ENTRYPOINT ["/app/scripts/start_all.sh"]
