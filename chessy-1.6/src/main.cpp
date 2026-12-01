#include <algorithm>
#include <chrono>
#include <cstdlib>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <memory>
#include <random>
#include <sstream>
#include <string>
#include <system_error>
#include <vector>

#include "chess/board.h"
#include "chess/moves.h"
#include "engine/search.h"
#include "engine/uci.h"
#include "neural/nnue.h"
#include "training/benchmark.h"
#include "training/datagen.h"
#include "training/nnue_trainer.h"
#include "training/trainer_config.h"

#ifdef _WIN32  // to find the program's own folder
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#endif

namespace fs = std::filesystem;

namespace {

// --- Minimal JSON scalar extraction (flat keys, no external dependency) ---
// Good enough for training_config.json; keys are unique in that file.
class JsonConfig {
public:
    explicit JsonConfig(const std::string& path) {
        std::ifstream file(path);
        if (file) {
            std::stringstream ss;
            ss << file.rdbuf();
            text = ss.str();
            valid = !text.empty();
        }
    }

    bool isValid() const { return valid; }

    double number(const std::string& key, double fallback) const {
        std::string tok = rawToken(key);
        if (tok.empty()) return fallback;
        try { return std::stod(tok); } catch (...) { return fallback; }
    }

    std::string str(const std::string& key, const std::string& fallback) const {
        size_t pos = findValue(key);
        if (pos == std::string::npos) return fallback;
        // Expect a quoted string
        size_t q1 = text.find('"', pos);
        if (q1 == std::string::npos) return fallback;
        size_t q2 = text.find('"', q1 + 1);
        if (q2 == std::string::npos) return fallback;
        return text.substr(q1 + 1, q2 - q1 - 1);
    }

private:
    std::string text;
    bool valid = false;

    size_t findValue(const std::string& key) const {
        std::string quoted = "\"" + key + "\"";
        size_t pos = text.find(quoted);
        if (pos == std::string::npos) return std::string::npos;
        pos = text.find(':', pos + quoted.size());
        if (pos == std::string::npos) return std::string::npos;
        return pos + 1;
    }

    std::string rawToken(const std::string& key) const {
        size_t pos = findValue(key);
        if (pos == std::string::npos) return "";
        while (pos < text.size() && (text[pos] == ' ' || text[pos] == '\t' ||
                                     text[pos] == '\n' || text[pos] == '\r')) pos++;
        size_t end = pos;
        while (end < text.size() && text[end] != ',' && text[end] != '}' &&
               text[end] != '\n') end++;
        return text.substr(pos, end - pos);
    }
};

bool fileExists(const std::string& path) {
    std::ifstream f(path);
    return f.good();
}

std::string resolveStockfishPath(const JsonConfig& config) {
    // 1. Environment variable (set by render.yaml / user)
    if (const char* env = std::getenv("STOCKFISH_PATH")) {
        if (fileExists(env)) return env;
    }
    // 2. Config file
    std::string configured = config.str("stockfishPath", "");
    if (!configured.empty() && fileExists(configured)) return configured;
    // 3. Common locations
    const char* candidates[] = {
#ifdef _WIN32
        "stockfish/stockfish-windows-x86-64-avx2.exe",
        "stockfish/stockfish.exe",
#else
        "./stockfish/stockfish",
        "./stockfish/stockfish-ubuntu-x86-64-avx2",
        "/usr/games/stockfish",
        "/usr/local/bin/stockfish",
        "/usr/bin/stockfish",
#endif
    };
    for (const char* c : candidates) {
        if (!fileExists(c)) continue;
#ifdef _WIN32
        // CreateProcess is unreliable with relative forward-slash paths
        return fs::absolute(c).make_preferred().string();
#else
        return c;
#endif
    }
    return "";
}

TrainingConfig loadTrainingConfig(const JsonConfig& json, const std::string& path) {
    TrainingConfig c;  // struct defaults

    if (!json.isValid()) {
        std::cout << "No " << path << " found - using built-in defaults" << std::endl;
        return c;
    }
    std::cout << "Loaded configuration from " << path << std::endl;

    auto integer = [&json](const char* key, int& value) {
        value = static_cast<int>(json.number(key, value));
    };
    auto real = [&json](const char* key, float& value) {
        value = static_cast<float>(json.number(key, value));
    };

    integer("numGames", c.numGames);
    integer("stockfishNodes", c.stockfishNodes);
    integer("threads", c.threads);
    integer("seed", c.seed);
    c.selfPlayNetwork = json.str("selfPlayNetwork", c.selfPlayNetwork);
    integer("selfPlayNodes", c.selfPlayNodes);
    c.initialNetworkPath = json.str("initialNetworkPath", c.initialNetworkPath);
    c.dataPath = json.str("dataPath", c.dataPath);
    real("openingWeight", c.openingWeight);
    real("imbalanceWeight", c.imbalanceWeight);
    real("endgameWeight", c.endgameWeight);
    c.positionsFile = json.str("positionsFile", c.positionsFile);
    real("positionsShare", c.positionsShare);
    real("blunderRate", c.blunderRate);
    integer("punishPlies", c.punishPlies);
    integer("epochs", c.epochs);
    integer("batchSize", c.batchSize);
    real("learningRate", c.learningRate);
    real("resultWeight", c.resultWeight);
    integer("validationPercent", c.validationPercent);
    integer("patienceEpochs", c.patienceEpochs);
    c.modelOutputPath = json.str("modelOutputPath", c.modelOutputPath);
    integer("benchmarkGames", c.benchmarkGames);
    integer("benchmarkNodes", c.benchmarkNodes);
    real("maxTrainingHours", c.maxTrainingHours);
    return c;
}

// Looks for the trained network: $CHESSY_NET, then models/ under the current
// directory, then models/ near the executable (so chess GUIs find it).
std::unique_ptr<nnue::Network> loadDefaultNetwork(const char* argv0, std::string& pathOut) {
    const std::string name = "models/chessy-1.6.nnue";
    std::vector<fs::path> candidates;
    if (const char* env = std::getenv("CHESSY_NET")) candidates.emplace_back(env);
    candidates.emplace_back(name);

    std::error_code ec;
#ifdef _WIN32
    wchar_t own[MAX_PATH] = {};
    GetModuleFileNameW(nullptr, own, MAX_PATH);
    fs::path exe = own;
#else
    fs::path exe = fs::canonical("/proc/self/exe", ec);
#endif
    if (ec || exe.empty()) exe = fs::absolute(argv0, ec);
    fs::path dir = exe.parent_path();
    for (int up = 0; up < 3 && !dir.empty(); up++) {
        candidates.push_back(dir / name);
        dir = dir.parent_path();
    }

    auto network = std::make_unique<nnue::Network>();
    for (const fs::path& candidate : candidates) {
        if (network->load(candidate.string())) {
            pathOut = candidate.string();
            return network;
        }
    }
    return nullptr;
}

void printUsage() {
    std::cout << "Chessy 1.6 - C++ Neural Chess Engine\n\n"
              << "Usage:\n"
              << "  chessy-1.6                         UCI mode (for chess GUIs)\n"
              << "  chessy-1.6 --play [black]          Play in the terminal\n"
              << "  chessy-1.6 --train [config.json]   Generate data, train, benchmark\n"
              << "  chessy-1.6 --generate-data [config.json]\n"
              << "                                     Only add training positions\n"
              << "  chessy-1.6 --bench [depth]         Search speed test\n"
              << "  chessy-1.6 --perft [depth] [fen]   Count move generator leaf nodes\n"
              << "  chessy-1.6 --test                  Verify the move generator\n"
              << "  chessy-1.6 --help                  Show this help message\n";
}

void runPerft(int depth, const std::string& fen) {
    Board board;
    if (!board.fromFEN(fen)) {
        std::cout << "Invalid FEN" << std::endl;
        return;
    }
    std::cout << "Perft from: " << fen << std::endl;
    for (int d = 1; d <= depth; d++) {
        auto start = std::chrono::steady_clock::now();
        uint64_t nodes = movegen::perft(board, d);
        auto ms = std::chrono::duration_cast<std::chrono::milliseconds>(
            std::chrono::steady_clock::now() - start).count();
        std::cout << "perft(" << d << ") = " << nodes << "  (" << ms << " ms)" << std::endl;
    }
}

// Random games checking that incrementally maintained state (hash, network
// accumulator, undo) matches state computed from scratch.
int testIncrementalState() {
    std::mt19937_64 rng(12345);
    auto network = std::make_unique<nnue::Network>();
    int16_t* weights = &network->featureWeights[0][0];
    for (int i = 0; i < nnue::INPUTS * nnue::HIDDEN; i++)
        weights[i] = static_cast<int16_t>(static_cast<int>(rng() % 101) - 50);
    for (int16_t& bias : network->featureBias) bias = static_cast<int16_t>(rng() % 50);

    long checks = 0;
    for (int game = 0; game < 300; game++) {
        Board board = game % 3 == 0 ? randomEndgame(rng) : randomOpening(rng);
        nnue::Accumulator running, fresh;
        network->refresh(board, running);
        std::vector<std::string> fens;

        for (int ply = 0; ply < 200; ply++) {
            MoveList moves = movegen::legal(board);
            if (moves.empty()) break;
            fens.push_back(board.toFEN());
            board.makeMove(moves[static_cast<int>(rng() % moves.size())]);

            nnue::Accumulator next;
            network->update(running, next, board.lastDirtyPieces());
            running = next;
            network->refresh(board, fresh);
            Board rebuilt;
            checks++;
            if (std::memcmp(running.values, fresh.values, sizeof(fresh.values)) != 0 ||
                !rebuilt.fromFEN(board.toFEN()) || rebuilt.getHash() != board.getHash()) {
                std::cout << "FAIL incremental state at " << board.toFEN() << std::endl;
                return 1;
            }
        }
        while (!fens.empty()) {
            board.unmakeMove();
            if (board.toFEN() != fens.back()) {
                std::cout << "FAIL unmake, expected " << fens.back() << std::endl;
                return 1;
            }
            fens.pop_back();
        }
    }
    std::cout << "ok   incremental hash, network and undo (" << checks << " positions)"
              << std::endl;
    return 0;
}

// Published node counts for the standard verification positions
int runTests() {
    struct Case { const char* fen; int depth; uint64_t nodes; };
    const Case cases[] = {
        {"rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1", 5, 4865609},
        {"r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1", 4, 4085603},
        {"8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1", 5, 674624},
        {"r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1", 4, 422333},
        {"rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8", 4, 2103487},
        {"r4rk1/1pp1qppp/p1np1n2/2b1p1B1/2B1P1b1/P1NP1N2/1PP1QPPP/R4RK1 w - - 0 10", 4, 3894594},
    };
    int failures = 0;
    for (const Case& c : cases) {
        Board board;
        board.fromFEN(c.fen);
        const uint64_t hash = board.getHash();
        uint64_t nodes = movegen::perft(board, c.depth);
        bool ok = nodes == c.nodes && board.getHash() == hash;
        failures += !ok;
        std::cout << (ok ? "ok   " : "FAIL ") << "depth " << c.depth << "  " << nodes
                  << " (expected " << c.nodes << ")  " << c.fen << std::endl;
    }
    failures += testIncrementalState();
    std::cout << (failures ? "TESTS FAILED" : "All tests passed") << std::endl;
    return failures ? 1 : 0;
}

void runBench(const nnue::Network* network, int depth) {
    const char* positions[] = {
        "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
        "r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1",
        "r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4",
        "r2q1rk1/pp2bppp/2n1pn2/3p4/3P1B2/2PBPN2/PP1N1PPP/R2Q1RK1 b - - 0 10",
        "8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1",
        "6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1",
    };
    auto search = std::make_unique<Search>(network, 64);
    uint64_t nodes = 0;
    auto start = std::chrono::steady_clock::now();
    for (const char* fen : positions) {
        Board board;
        board.fromFEN(fen);
        search->newGame();
        SearchResult r = search->think(board, SearchLimits::fixedDepth(depth));
        nodes += r.nodes;
        std::cout << movegen::toUci(r.bestMove) << "  score " << r.score << "  nodes "
                  << r.nodes << "  " << fen << std::endl;
    }
    auto ms = std::chrono::duration_cast<std::chrono::milliseconds>(
        std::chrono::steady_clock::now() - start).count();
    std::cout << "Evaluation: " << (network ? "network" : "classical") << "\nNodes: " << nodes
              << "\nTime: " << ms << " ms\nNodes/second: " << nodes * 1000 / std::max<long>(1, ms)
              << std::endl;
}

void playInteractive(const nnue::Network* network, bool humanWhite) {
    std::cout << "=== Chessy 1.6 Interactive Mode ===" << std::endl;
    if (!network) std::cout << "(no trained network found - using classical evaluation)" << std::endl;

    Board board;
    auto search = std::make_unique<Search>(network, 64);

    while (true) {
        board.print();

        if (!movegen::hasLegalMove(board)) {
            if (board.inCheck()) {
                std::cout << "Checkmate! "
                          << (board.getTurn() == Color::WHITE ? "Black" : "White")
                          << " wins." << std::endl;
            } else {
                std::cout << "Stalemate!" << std::endl;
            }
            break;
        }
        if (board.getHalfmoveClock() >= 100 || board.isRepetition(0) ||
            board.isInsufficientMaterial()) {
            std::cout << "Draw." << std::endl;
            break;
        }

        if ((board.getTurn() == Color::WHITE) == humanWhite) {
            std::cout << "Enter your move (e.g. e2e4, e7e8q to promote): ";
            std::string text;
            if (!(std::cin >> text) || text == "quit" || text == "exit") break;

            Move move;
            // A promotion without a piece letter means a queen
            if (movegen::parseUci(board, text, move) ||
                movegen::parseUci(board, text + "q", move)) {
                board.makeMove(move);
            } else {
                std::cout << "Illegal move!" << std::endl;
            }
        } else {
            std::cout << "Chessy 1.6 is thinking..." << std::endl;
            SearchResult result = search->think(board, SearchLimits::fixedTime(3000));
            std::cout << "Chessy 1.6 plays: " << movegen::toUci(result.bestMove) << std::endl;
            board.makeMove(result.bestMove);
        }
    }
}

int trainModel(const std::string& configPath) {
    std::cout << "=== Chessy 1.6 Training ===" << std::endl;

    JsonConfig json(configPath);
    TrainingConfig config = loadTrainingConfig(json, configPath);
    const double budget = config.maxTrainingHours * 3600.0;
    const auto start = std::chrono::steady_clock::now();
    auto elapsed = [start] {
        return std::chrono::duration<double>(std::chrono::steady_clock::now() - start).count();
    };

    if (config.numGames > 0) {
        std::cout << "\n[1/3] Generating training data..." << std::endl;
        std::string stockfish;
        if (config.selfPlayNetwork.empty()) {
            stockfish = resolveStockfishPath(json);
            if (stockfish.empty()) {
                std::cout << "ERROR: Stockfish not found (set STOCKFISH_PATH). To train on "
                             "existing data only, set numGames to 0." << std::endl;
                return 1;
            }
            std::cout << "Stockfish: " << stockfish << std::endl;
        }
        if (generateData(config, stockfish, budget * 0.7) == 0) return 1;
    } else {
        std::cout << "\n[1/3] Using existing data in " << config.dataPath << std::endl;
    }

    std::cout << "\n[2/3] Training the network..." << std::endl;
    TrainingResult result =
        trainNetwork(config, budget > 0 ? std::max(60.0, budget * 0.95 - elapsed()) : 0.0);
    if (!result.success) return 1;

    if (config.benchmarkGames > 0) {
        std::cout << "\n[3/3] Benchmark: network vs classical evaluation ("
                  << config.benchmarkNodes << " nodes per move)..." << std::endl;
        auto network = std::make_unique<nnue::Network>();
        if (!network->load(config.modelOutputPath)) return 1;
        BenchmarkResult b = benchmarkNetwork(*network, config.benchmarkGames,
                                             config.benchmarkNodes, config.threads);
        std::cout << "Result: +" << b.wins << " =" << b.draws << " -" << b.losses << "  ("
                  << b.score() * 100 << "%, " << b.eloDifference() << " Elo vs classical)"
                  << std::endl;
    }

    std::cout << "\n=== Training Complete ===" << std::endl;
    std::cout << "Positions: " << result.positions << std::endl;
    std::cout << "Best epoch: " << result.bestEpoch << " of " << result.epochsRun << std::endl;
    std::cout << "Training Loss: " << result.trainingLoss << std::endl;
    std::cout << "Validation Loss: " << result.validationLoss << std::endl;
    std::cout << "Network: " << config.modelOutputPath << std::endl;
    return 0;
}

}  // namespace

int main(int argc, char* argv[]) {
    attacks::init();

    const std::string command = argc > 1 ? argv[1] : "uci";

    if (command == "--help") {
        printUsage();
        return 0;
    }
    if (command == "--test") return runTests();
    if (command == "--perft") {
        runPerft(argc > 2 ? std::atoi(argv[2]) : 5, argc > 3 ? argv[3] : Board::START_FEN);
        return 0;
    }
    if (command == "--train") {
        return trainModel(argc > 2 ? argv[2] : "training_config.json");
    }
    if (command == "--generate-data") {
        const std::string path = argc > 2 ? argv[2] : "training_config.json";
        JsonConfig json(path);
        TrainingConfig config = loadTrainingConfig(json, path);
        std::string stockfish =
            config.selfPlayNetwork.empty() ? resolveStockfishPath(json) : "";
        if (config.selfPlayNetwork.empty() && stockfish.empty()) {
            std::cout << "ERROR: Stockfish not found (set STOCKFISH_PATH)" << std::endl;
            return 1;
        }
        return generateData(config, stockfish, config.maxTrainingHours * 3600.0) > 0 ? 0 : 1;
    }

    std::string networkPath;
    auto network = loadDefaultNetwork(argv[0], networkPath);

    if (command == "uci" || command == "--uci") {
        runUci(network.get(), networkPath);
    } else if (command == "--play") {
        playInteractive(network.get(), !(argc > 2 && std::string(argv[2]) == "black"));
    } else if (command == "--bench") {
        runBench(network.get(), argc > 2 ? std::atoi(argv[2]) : 12);
    } else {
        std::cout << "Unknown command: " << command << std::endl;
        printUsage();
        return 1;
    }
    return 0;
}
