# Chessy 1.6 standalone training image (build from within chessy-1.6/)
FROM ubuntu:22.04

RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential \
    cmake \
    python3 \
    stockfish \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY . .

RUN rm -rf build bin && mkdir -p build && cd build && \
    cmake .. -DCMAKE_BUILD_TYPE=Release && \
    make -j"$(nproc)" && \
    mkdir -p ../bin && \
    cp bin/chessy-1.6 ../bin/chessy-1.6

RUN ./bin/chessy-1.6 --perft 4 | grep -q "perft(4) = 197281" || \
    (echo "PERFT FAILED - move generation broken" && exit 1)

ENV STOCKFISH_PATH=/usr/games/stockfish
ENV PYTHONUNBUFFERED=1

EXPOSE 10000

CMD ["python3", "train_cloud.py"]
