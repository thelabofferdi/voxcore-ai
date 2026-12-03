FROM python:3.12-slim
ENV PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1
# Tesseract (OCR) with French + English models
RUN apt-get update && apt-get install -y --no-install-recommends tesseract-ocr tesseract-ocr-fra tesseract-ocr-eng libheif1 && rm -rf /var/lib/apt/lists/*
WORKDIR /srv
COPY requirements.txt .
RUN pip install -r requirements.txt
COPY app app
COPY sample_docs sample_docs
RUN useradd -m voxcore && mkdir /data && chown -R voxcore /srv /data
USER voxcore
ENV VOXCORE_DATA_DIR=/data
VOLUME /data
# One container, one process: FastAPI serves REST + WebSockets; ingestion runs in its worker threads
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
