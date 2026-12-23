#include "uci.h"

#include "../chess/moves.h"
#include "search.h"
#include "tablebase.h"

#include <algorithm>
#include <atomic>
#include <chrono>
#include <iostream>
#include <memory>
#include <sstream>
#include <thread>

namespace {

class UciSession {
public:
    UciSession(nnue::Network* initial, const std::string& path) : networkPath(path) {
        if (initial) network = std::make_unique<nnue::Network>(*initial);
        search = std::make_unique<Search>(activeNetwork(), 64);
        loadTablebases("<auto>");
    }

    ~UciSession() { stopSearch(); }

    void run() {
        std::string line;
        while (std::getline(std::cin, line)) {
            std::istringstream ss(line);
            std::string command;
            if (!(ss >> command)) continue;

            if (command == "uci") {
                identify();
            } else if (command == "isready") {
                std::cout << "readyok" << std::endl;
            } else if (command == "ucinewgame") {
                stopSearch();
                search->newGame();
                board = Board();
            } else if (command == "setoption") {
                stopSearch();
                setOption(ss);
            } else if (command == "position") {
                stopSearch();
                setPosition(ss);
            } else if (command == "go") {
                stopSearch();
                go(ss);
            } else if (command == "stop") {
                stopSearch();
            } else if (command == "quit") {
                break;
            } else if (command == "d") {
                board.print();
                std::cout << "FEN: " << board.toFEN() << std::endl;
            } else if (command == "eval") {
                stopSearch();
                std::cout << "info string " << (activeNetwork() ? "network" : "classical")
                          << " eval " << search->evaluate(board) << " cp (side to move)"
                          << std::endl;
            } else {
                std::cout << "info string unknown command: " << command << std::endl;
            }
        }
        // End of input: let a bounded search finish so piped commands work
        if (worker.joinable()) {
            if (unbounded) search->stop();
            stopRequested = stopRequested || unbounded;
            worker.join();
        }
    }

private:
    Board board;
    std::unique_ptr<nnue::Network> network;
    std::string networkPath;
    bool useNetwork = true;
    std::unique_ptr<Search> search;
    std::thread worker;
    std::atomic<bool> stopRequested{false};
    bool unbounded = false;
    int moveOverhead = 30;

    const nnue::Network* activeNetwork() const { return useNetwork ? network.get() : nullptr; }

    void identify() {
        std::cout << "id name Chessy 1.6\n"
                  << "id author the Chessy developers\n"
                  << "option name Hash type spin default 64 min 1 max 4096\n"
                  << "option name Clear Hash type button\n"
                  << "option name UseNNUE type check default true\n"
                  << "option name EvalFile type string default "
                  << (networkPath.empty() ? "<empty>" : networkPath) << "\n"
                  << "option name Move Overhead type spin default 30 min 0 max 5000\n"
                  << "option name SyzygyPath type string default <auto>\n"
                  << "uciok" << std::endl;
        std::cout << "info string evaluation: "
                  << (activeNetwork() ? "network " + networkPath : std::string("classical"))
                  << std::endl;
    }

    void stopSearch() {
        if (!worker.joinable()) return;
        stopRequested = true;
        search->stop();
        worker.join();
    }

    // Syzygy tables: the folder given, or by default a "tablebases" folder next to where the engine is run from
    void loadTablebases(const std::string& path) {
        int largest = 0;
        if (path.empty() || path == "<auto>") {
            for (const char* folder : {"tablebases", "../tablebases", "../../tablebases"}) {
                largest = tablebase::init(folder);
                if (largest) break;
            }
        } else {
            largest = tablebase::init(path);
        }
        if (largest) std::cout << "info string tablebases for up to " << largest << " pieces" << std::endl;
        else if (!path.empty() && path != "<auto>") std::cout << "info string no tablebases found in " << path << std::endl;
    }

    void setOption(std::istringstream& ss) {
        std::string token, name, value;
        ss >> token;  // "name"
        while (ss >> token && token != "value") name += (name.empty() ? "" : " ") + token;
        std::getline(ss >> std::ws, value);

        try {
            if (name == "Hash") {
                search->setHashSize(std::max(1, std::min(4096, std::stoi(value))));
            } else if (name == "Clear Hash") {
                search->newGame();
            } else if (name == "UseNNUE") {
                useNetwork = value == "true";
                search->setNetwork(activeNetwork());
                search->newGame();
            } else if (name == "EvalFile") {
                auto loaded = std::make_unique<nnue::Network>();
                if (loaded->load(value)) {
                    network = std::move(loaded);
                    networkPath = value;
                    search->setNetwork(activeNetwork());
                    search->newGame();
                } else {
                    std::cout << "info string cannot load network " << value << std::endl;
                }
            } else if (name == "SyzygyPath") {
                loadTablebases(value);
            } else if (name == "Move Overhead") {
                moveOverhead = std::max(0, std::min(5000, std::stoi(value)));
            } else {
                std::cout << "info string unknown option: " << name << std::endl;
            }
        } catch (const std::exception&) {
            std::cout << "info string invalid value for " << name << std::endl;
        }
    }

    void setPosition(std::istringstream& ss) {
        std::string token;
        ss >> token;
        if (token == "startpos") {
            board = Board();
            ss >> token;  // possibly "moves"
        } else if (token == "fen") {
            std::string fen;
            while (ss >> token && token != "moves") fen += token + " ";
            if (!board.fromFEN(fen)) {
                std::cout << "info string invalid FEN" << std::endl;
                return;
            }
        } else {
            return;
        }
        if (token != "moves") return;
        while (ss >> token) {
            Move move;
            if (!movegen::parseUci(board, token, move)) {
                std::cout << "info string illegal move " << token << std::endl;
                return;
            }
            board.makeMove(move);
        }
    }

    void go(std::istringstream& ss) {
        int64_t time[2] = {-1, -1}, inc[2] = {0, 0}, moveTime = -1;
        int movesToGo = 0;
        SearchLimits limits;
        bool infinite = false;

        std::string token;
        while (ss >> token) {
            if (token == "wtime") ss >> time[0];
            else if (token == "btime") ss >> time[1];
            else if (token == "winc") ss >> inc[0];
            else if (token == "binc") ss >> inc[1];
            else if (token == "movestogo") ss >> movesToGo;
            else if (token == "movetime") ss >> moveTime;
            else if (token == "depth") ss >> limits.depth;
            else if (token == "nodes") ss >> limits.nodes;
            else if (token == "infinite") infinite = true;
            else if (token == "perft") {
                int depth = 1;
                ss >> depth;
                std::cout << "perft(" << depth << ") = " << movegen::perft(board, depth)
                          << std::endl;
                return;
            }
        }

        const int us = idx(board.getTurn());
        if (!infinite) {
            if (moveTime >= 0) {
                limits.hardTimeMs = std::max<int64_t>(1, moveTime - moveOverhead);
            } else if (time[us] >= 0 || time[us ^ 1] >= 0) {
                SearchLimits clock = SearchLimits::fromClock(
                    std::max<int64_t>(0, time[us]), inc[us], movesToGo, moveOverhead);
                limits.softTimeMs = clock.softTimeMs;
                limits.hardTimeMs = clock.hardTimeMs;
            }
        }

        unbounded = infinite || (!limits.hardTimeMs && !limits.nodes &&
                                 limits.depth >= MAX_PLY - 1);
        stopRequested = false;
        search->clearStop();
        Board copy = board;
        const bool waitForStop = unbounded;
        worker = std::thread([this, copy, limits, waitForStop]() mutable {
            SearchResult result = search->think(copy, limits, true);
            // "go infinite" must not answer before "stop"
            while (waitForStop && !stopRequested)
                std::this_thread::sleep_for(std::chrono::milliseconds(2));
            std::cout << "bestmove " << movegen::toUci(result.bestMove) << std::endl;
        });
    }
};

}  // namespace

void runUci(nnue::Network* network, const std::string& networkPath) {
    UciSession session(network, networkPath);
    session.run();
}
