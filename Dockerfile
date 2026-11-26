# Chessy 1.6 Cloud Training - Render Deployment
FROM ubuntu:22.04

WORKDIR /app

# Build toolchain + Stockfish. The engine has no external library
# dependencies (no Eigen/Boost/nlohmann needed) and the Python wrapper
# uses only the standard library.
RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential \
    cmake \
    python3 \
    stockfish \
    && rm -rf /var/lib/apt/lists/*

# Copy project files
COPY . .

# Build the C++ project (clean build; local build dirs may be from MSVC)
WORKDIR /app/chessy-1.6
RUN rm -rf build bin && mkdir -p build && cd build && \
    cmake .. -DCMAKE_BUILD_TYPE=Release && \
    make -j"$(nproc)" && \
    mkdir -p ../bin && \
    cp bin/chessy-1.6 ../bin/chessy-1.6 && \
    test -x ../bin/chessy-1.6 || (echo "BUILD FAILED - Binary not found" && exit 1)

# Sanity check: move generation must be correct before we ship
RUN ./bin/chessy-1.6 --perft 4 | grep -q "perft(4) = 197281" || \
    (echo "PERFT FAILED - move generation broken" && exit 1)

ENV STOCKFISH_PATH=/usr/games/stockfish
ENV PYTHONUNBUFFERED=1

# Health/status server binds $PORT (Render sets it; default 10000)
EXPOSE 10000

CMD ["python3", "/app/chessy-1.6/train_cloud.py"]
