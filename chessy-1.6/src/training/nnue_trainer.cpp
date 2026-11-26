#include "nnue_trainer.h"

#include "../neural/nnue.h"
#include "datagen.h"

#include <algorithm>
#include <atomic>
#include <chrono>
#include <cmath>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <limits>
#include <memory>
#include <numeric>
#include <random>
#include <thread>
#include <vector>

namespace fs = std::filesystem;

namespace {

using nnue::BUCKETS;
using nnue::HIDDEN;
using nnue::INPUTS;

// All parameters live in one flat array (so Adam is a single loop)
constexpr size_t FT_WEIGHTS = 0;
constexpr size_t FT_BIAS = FT_WEIGHTS + static_cast<size_t>(INPUTS) * HIDDEN;
constexpr size_t OUT_WEIGHTS = FT_BIAS + HIDDEN;
constexpr size_t OUT_BIAS = OUT_WEIGHTS + static_cast<size_t>(BUCKETS) * 2 * HIDDEN;
constexpr size_t PARAMETERS = OUT_BIAS + BUCKETS;

// Keeps quantized weights, and the int16 accumulator, from overflowing
constexpr float WEIGHT_LIMIT = 127.0f / nnue::QB;

constexpr size_t CHUNK = 256;  // positions handed to a thread at a time

float sigmoid(float x) { return 1.0f / (1.0f + std::exp(-x)); }

struct Sample {
    int features[2][32];  // [side to move | opponent]
    int count = 0;
    int bucket = 0;
    float target = 0.5f;  // expected result for the side to move
};

// `mirror` flips the board left to right, which leaves a position's value all
// but unchanged and so doubles the variety of the data.
bool decode(const PackedPosition& p, float resultWeight, bool mirror, Sample& s) {
    const Color stm = static_cast<Color>(p.sideToMove & 1);
    Bitboard occ = p.occupancy;
    s.count = popcount(occ);
    if (s.count < 2 || s.count > 32) return false;

    for (int i = 0; occ; i++) {
        int sq = popLsb(occ);
        int code = (p.pieces[i / 2] >> (4 * (i % 2))) & 15;
        int type = code & 7;
        if (type < 1 || type > 6) return false;
        Color color = (code & 8) ? Color::BLACK : Color::WHITE;
        if (mirror) sq ^= 7;
        s.features[0][i] = nnue::featureIndex(stm, color, static_cast<PieceType>(type), sq);
        s.features[1][i] = nnue::featureIndex(~stm, color, static_cast<PieceType>(type), sq);
    }
    s.bucket = nnue::outputBucket(s.count);

    float score = stm == Color::WHITE ? p.score : -p.score;
    s.target = sigmoid(score / nnue::SCALE);
    if (p.result <= static_cast<uint8_t>(GameResult::WHITE_WINS)) {
        float result = p.result * 0.5f;
        if (stm == Color::BLACK) result = 1.0f - result;
        s.target = (1.0f - resultWeight) * s.target + resultWeight * result;
    }
    return true;
}

// Squared error of one position; adds its gradient to `grad` if non-null
float processSample(const Sample& s, const float* params, float* grad, uint8_t* touched) {
    alignas(64) float acc[2][HIDDEN];
    alignas(64) float hidden[2][HIDDEN];

    for (int side = 0; side < 2; side++) {
        std::memcpy(acc[side], params + FT_BIAS, sizeof(acc[side]));
        for (int i = 0; i < s.count; i++) {
            const float* column = params + FT_WEIGHTS + static_cast<size_t>(s.features[side][i]) * HIDDEN;
            for (int h = 0; h < HIDDEN; h++) acc[side][h] += column[h];
        }
        for (int h = 0; h < HIDDEN; h++)
            hidden[side][h] = std::min(std::max(acc[side][h], 0.0f), 1.0f);
    }

    const float* outWeights = params + OUT_WEIGHTS + static_cast<size_t>(s.bucket) * 2 * HIDDEN;
    float output = params[OUT_BIAS + s.bucket];
    // Eight partial sums let the compiler vectorize the reduction
    float partial[8] = {0};
    const float* flat = &hidden[0][0];
    for (int i = 0; i < 2 * HIDDEN; i += 8)
        for (int k = 0; k < 8; k++) partial[k] += flat[i + k] * outWeights[i + k];
    for (float v : partial) output += v;

    const float prediction = sigmoid(output);
    const float error = prediction - s.target;
    if (!grad) return error * error;

    const float outputGrad = 2.0f * error * prediction * (1.0f - prediction);
    float* outGrad = grad + OUT_WEIGHTS + static_cast<size_t>(s.bucket) * 2 * HIDDEN;
    for (int i = 0; i < 2 * HIDDEN; i++) outGrad[i] += outputGrad * flat[i];
    grad[OUT_BIAS + s.bucket] += outputGrad;

    for (int side = 0; side < 2; side++) {
        alignas(64) float delta[HIDDEN];
        const float* w = outWeights + side * HIDDEN;
        for (int h = 0; h < HIDDEN; h++) {
            bool active = acc[side][h] > 0.0f && acc[side][h] < 1.0f;
            delta[h] = active ? outputGrad * w[h] : 0.0f;
        }
        float* biasGrad = grad + FT_BIAS;
        for (int h = 0; h < HIDDEN; h++) biasGrad[h] += delta[h];
        for (int i = 0; i < s.count; i++) {
            int feature = s.features[side][i];
            touched[feature] = 1;
            float* column = grad + FT_WEIGHTS + static_cast<size_t>(feature) * HIDDEN;
            for (int h = 0; h < HIDDEN; h++) column[h] += delta[h];
        }
    }
    return error * error;
}

struct Worker {
    std::vector<float> grad = std::vector<float>(PARAMETERS, 0.0f);
    std::vector<uint8_t> touched = std::vector<uint8_t>(INPUTS, 0);
    double loss = 0.0;
};

// Runs body(workerIndex, begin, end) over [0, total) on all workers
template <typename Body>
void parallelFor(int threads, size_t total, Body body) {
    std::atomic<size_t> next{0};
    auto run = [&](int id) {
        while (true) {
            size_t begin = next.fetch_add(CHUNK);
            if (begin >= total) break;
            body(id, begin, std::min(begin + CHUNK, total));
        }
    };
    std::vector<std::thread> pool;
    for (int i = 1; i < threads; i++) pool.emplace_back(run, i);
    run(0);
    for (std::thread& t : pool) t.join();
}

// Starting weights taken from a saved network
bool loadQuantized(std::vector<float>& params, const std::string& path) {
    auto net = std::make_unique<nnue::Network>();
    if (!net->load(path)) return false;
    for (int f = 0; f < INPUTS; f++)
        for (int h = 0; h < HIDDEN; h++)
            params[FT_WEIGHTS + static_cast<size_t>(f) * HIDDEN + h] =
                static_cast<float>(net->featureWeights[f][h]) / nnue::QA;
    for (int h = 0; h < HIDDEN; h++)
        params[FT_BIAS + h] = static_cast<float>(net->featureBias[h]) / nnue::QA;
    for (int b = 0; b < BUCKETS; b++) {
        for (int i = 0; i < 2 * HIDDEN; i++)
            params[OUT_WEIGHTS + static_cast<size_t>(b) * 2 * HIDDEN + i] =
                static_cast<float>(net->outputWeights[b][i]) / nnue::QB;
        params[OUT_BIAS + b] =
            static_cast<float>(net->outputBias[b]) / (nnue::QA * nnue::QB);
    }
    return true;
}

bool saveQuantized(const std::vector<float>& params, const std::string& path) {
    auto net = std::make_unique<nnue::Network>();
    auto q = [](float v, int scale) { return static_cast<int16_t>(std::lround(v * scale)); };

    for (int f = 0; f < INPUTS; f++)
        for (int h = 0; h < HIDDEN; h++)
            net->featureWeights[f][h] =
                q(params[FT_WEIGHTS + static_cast<size_t>(f) * HIDDEN + h], nnue::QA);
    for (int h = 0; h < HIDDEN; h++) net->featureBias[h] = q(params[FT_BIAS + h], nnue::QA);
    for (int b = 0; b < BUCKETS; b++) {
        for (int i = 0; i < 2 * HIDDEN; i++)
            net->outputWeights[b][i] =
                q(params[OUT_WEIGHTS + static_cast<size_t>(b) * 2 * HIDDEN + i], nnue::QB);
        net->outputBias[b] =
            static_cast<int32_t>(std::lround(params[OUT_BIAS + b] * nnue::QA * nnue::QB));
    }

    fs::path target(path);
    std::error_code ec;
    if (target.has_parent_path()) fs::create_directories(target.parent_path(), ec);
    // Write beside the target first so an interrupted run cannot truncate it
    const std::string temporary = path + ".tmp";
    if (!net->save(temporary)) return false;
    fs::rename(temporary, target, ec);
    return !ec;
}

}  // namespace

TrainingResult trainNetwork(const TrainingConfig& config, double timeLimitSeconds) {
    TrainingResult result;
    const auto start = std::chrono::steady_clock::now();
    auto elapsed = [start] {
        return std::chrono::duration<double>(std::chrono::steady_clock::now() - start).count();
    };

    std::ifstream file(config.dataPath, std::ios::binary | std::ios::ate);
    if (!file) {
        std::cerr << "ERROR: no training data at " << config.dataPath << std::endl;
        return result;
    }
    const size_t total = static_cast<size_t>(file.tellg()) / sizeof(PackedPosition);
    if (total < 1000) {
        std::cerr << "ERROR: only " << total << " positions in " << config.dataPath
                  << " (need at least 1000)" << std::endl;
        return result;
    }
    std::vector<PackedPosition> data(total);
    file.seekg(0);
    file.read(reinterpret_cast<char*>(data.data()), total * sizeof(PackedPosition));
    if (!file) {
        std::cerr << "ERROR: failed reading " << config.dataPath << std::endl;
        return result;
    }
    result.positions = total;

    // The validation set is the tail of the file: whole games the network
    // never trains on. A random split would leak near-identical positions.
    const int percent = std::max(1, std::min(config.validationPercent, 50));
    const size_t validationCount = total * percent / 100;
    const size_t trainCount = total - validationCount;

    const int threads = config.threads > 0
                            ? config.threads
                            : std::max(1u, std::thread::hardware_concurrency());
    const size_t batchSize = std::max<size_t>(
        CHUNK, std::min<size_t>(config.batchSize, std::max<size_t>(CHUNK, trainCount / 20)));

    std::cout << "Training on " << trainCount << " positions, validating on " << validationCount
              << " (" << threads << " threads, batch " << batchSize << ")" << std::endl;

    std::mt19937_64 rng(config.seed ? config.seed : std::random_device{}());
    std::vector<float> params(PARAMETERS, 0.0f);
    {
        std::uniform_real_distribution<float> feature(-0.1f, 0.1f), output(-0.05f, 0.05f);
        for (size_t i = FT_WEIGHTS; i < FT_BIAS; i++) params[i] = feature(rng);
        for (size_t i = FT_BIAS; i < OUT_WEIGHTS; i++) params[i] = 0.1f;
        for (size_t i = OUT_WEIGHTS; i < OUT_BIAS; i++) params[i] = output(rng);
    }
    if (!config.initialNetworkPath.empty()) {
        if (!loadQuantized(params, config.initialNetworkPath)) {
            std::cerr << "ERROR: cannot load " << config.initialNetworkPath << std::endl;
            return result;
        }
        std::cout << "Continuing from " << config.initialNetworkPath << std::endl;
    }
    std::vector<float> grad(PARAMETERS), m(PARAMETERS, 0.0f), v(PARAMETERS, 0.0f);
    std::vector<Worker> workers(threads);

    std::vector<uint32_t> order(trainCount);
    std::iota(order.begin(), order.end(), 0u);

    constexpr float BETA1 = 0.9f, BETA2 = 0.999f, EPSILON = 1e-8f;
    double beta1Power = 1.0, beta2Power = 1.0;
    float best = std::numeric_limits<float>::max();
    int sinceBest = 0;
    const double pi = 3.14159265358979323846;

    for (int epoch = 1; epoch <= config.epochs; epoch++) {
        const double epochStart = elapsed();
        std::shuffle(order.begin(), order.end(), rng);

        // Cosine decay down to 5% of the initial rate
        const double progress = config.epochs > 1
                                    ? static_cast<double>(epoch - 1) / (config.epochs - 1) : 0.0;
        const float rate = static_cast<float>(
            config.learningRate * (0.05 + 0.95 * 0.5 * (1.0 + std::cos(pi * progress))));

        double trainLoss = 0.0;
        for (size_t batchStart = 0; batchStart < trainCount; batchStart += batchSize) {
            const size_t count = std::min(batchSize, trainCount - batchStart);

            parallelFor(threads, count, [&](int id, size_t begin, size_t end) {
                Worker& w = workers[id];
                Sample sample;
                for (size_t i = begin; i < end; i++) {
                    // A pseudo-random half of the positions, different each epoch
                    const uint32_t n = order[batchStart + i];
                    const bool mirror = ((n * 2654435761u + epoch * 40503u) >> 15) & 1;
                    if (!decode(data[n], config.resultWeight, mirror, sample)) continue;
                    w.loss += processSample(sample, params.data(), w.grad.data(), w.touched.data());
                }
            });

            // Combine the per-thread gradients
            std::fill(grad.begin(), grad.end(), 0.0f);
            for (Worker& w : workers) {
                trainLoss += w.loss;
                w.loss = 0.0;
                for (int f = 0; f < INPUTS; f++) {
                    if (!w.touched[f]) continue;
                    w.touched[f] = 0;
                    size_t offset = FT_WEIGHTS + static_cast<size_t>(f) * HIDDEN;
                    for (int h = 0; h < HIDDEN; h++) {
                        grad[offset + h] += w.grad[offset + h];
                        w.grad[offset + h] = 0.0f;
                    }
                }
                for (size_t i = FT_BIAS; i < PARAMETERS; i++) {
                    grad[i] += w.grad[i];
                    w.grad[i] = 0.0f;
                }
            }

            // Adam
            beta1Power *= BETA1;
            beta2Power *= BETA2;
            const float step = static_cast<float>(
                rate * std::sqrt(1.0 - beta2Power) / (1.0 - beta1Power));
            const float scale = 1.0f / count;
            for (size_t i = 0; i < PARAMETERS; i++) {
                const float g = grad[i] * scale;
                m[i] = BETA1 * m[i] + (1.0f - BETA1) * g;
                v[i] = BETA2 * v[i] + (1.0f - BETA2) * g * g;
                params[i] -= step * m[i] / (std::sqrt(v[i]) + EPSILON);
            }
            for (size_t i = 0; i < OUT_BIAS; i++)
                params[i] = std::min(std::max(params[i], -WEIGHT_LIMIT), WEIGHT_LIMIT);
        }
        trainLoss /= trainCount;

        parallelFor(threads, validationCount, [&](int id, size_t begin, size_t end) {
            Sample sample;
            for (size_t i = begin; i < end; i++) {
                if (!decode(data[trainCount + i], config.resultWeight, false, sample)) continue;
                workers[id].loss += processSample(sample, params.data(), nullptr, nullptr);
            }
        });
        double validationLoss = 0.0;
        for (Worker& w : workers) {
            validationLoss += w.loss;
            w.loss = 0.0;
        }
        validationLoss /= std::max<size_t>(1, validationCount);
        result.epochsRun = epoch;

        const bool improved = validationLoss < best;
        std::cout << "Epoch " << epoch << "/" << config.epochs << " - train " << trainLoss
                  << ", validation " << validationLoss << " (" << elapsed() - epochStart << " s)"
                  << (improved ? " *" : "") << std::endl;

        if (improved) {
            best = static_cast<float>(validationLoss);
            sinceBest = 0;
            result.bestEpoch = epoch;
            result.trainingLoss = static_cast<float>(trainLoss);
            result.validationLoss = best;
            if (!saveQuantized(params, config.modelOutputPath)) {
                std::cerr << "ERROR: cannot write " << config.modelOutputPath << std::endl;
                return result;
            }
            result.success = true;
        } else if (++sinceBest >= config.patienceEpochs) {
            std::cout << "Stopping early: no improvement for " << sinceBest << " epochs"
                      << std::endl;
            break;
        }

        const double lastEpoch = elapsed() - epochStart;
        if (timeLimitSeconds > 0 && elapsed() + lastEpoch > timeLimitSeconds) {
            std::cout << "Stopping: time limit reached" << std::endl;
            break;
        }
    }

    if (result.success)
        std::cout << "Saved best network (epoch " << result.bestEpoch << ", validation "
                  << result.validationLoss << ") to " << config.modelOutputPath << std::endl;
    return result;
}
