FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 MAMAD_FLOW_DATA=/data
WORKDIR /build
COPY pyproject.toml README.md ./
COPY mamad_flow ./mamad_flow
RUN --mount=type=secret,id=pip_ca \
    if [ -f /run/secrets/pip_ca ]; then export PIP_CERT=/run/secrets/pip_ca; fi && \
    python -m pip install --no-cache-dir . && \
    useradd --uid 10001 --create-home mamad && mkdir -p /data && chown mamad /data
USER mamad
WORKDIR /home/mamad
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=4s --retries=3 CMD ["python","-c","import urllib.request;urllib.request.urlopen('http://127.0.0.1:8787/health',timeout=2)"]
CMD ["python", "-m", "mamad_flow", "--container"]
