#pragma once

#include "../chess/board.h"

#include <cstdio>
#include <string>

// Talks UCI to a Stockfish process over pipes. Each instance owns one process
// and must be used from one thread at a time.
class StockfishInterface {
public:
    // `nodes` is the search budget per position.
    StockfishInterface(const std::string& stockfishPath, int nodes);
    ~StockfishInterface();

    StockfishInterface(const StockfishInterface&) = delete;
    StockfishInterface& operator=(const StockfishInterface&) = delete;

    // Search result for one position
    struct SearchResult {
        std::string bestMove;  // UCI notation
        int scoreCp = 0;       // from side to move's point of view
        bool hasMove = false;
    };

    SearchResult search(const std::string& fen);

    // Clear the engine's hash between games
    void newGame();

    bool isRunning() const { return running; }

private:
    std::string stockfishPath;
    int nodes;
    bool running = false;

#ifdef _WIN32
    void* childProcess = nullptr;
    void* childStdinWrite = nullptr;
    void* childStdoutRead = nullptr;
#else
    int childPid = -1;
    FILE* toChild = nullptr;
    FILE* fromChild = nullptr;
#endif

    bool startProcess();
    void stopProcess();
    void sendCommand(const std::string& command);
    bool readLine(std::string& line);
    bool waitForToken(const std::string& token);
};
