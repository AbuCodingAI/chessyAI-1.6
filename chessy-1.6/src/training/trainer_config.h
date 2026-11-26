#pragma once

#include <string>

struct TrainingConfig {
    // --- Data generation: Stockfish plays itself from chosen positions ---
    int numGames = 20000;          // games to generate this run (0 = reuse data file)
    int stockfishNodes = 5000;     // search budget per position
    int threads = 0;               // 0 = all hardware threads
    std::string dataPath = "./data/positions.bin";  // appended to
    int seed = 0;                  // 0 = random

    // Self-play: when a network is given here, Chessy plays itself with it and
    // labels positions with its own search. Stockfish is not used.
    std::string selfPlayNetwork = "";
    int selfPlayNodes = 5000;      // search budget per position

    // Where games start (relative weights)
    float openingWeight = 0.60f;   // random opening moves
    float imbalanceWeight = 0.20f; // opening with a piece removed or swapped
    float endgameWeight = 0.20f;   // random legal endgames
    // Positions you want practised: one FEN per line. Used for `positionsShare`
    // of the games when the file is set.
    std::string positionsFile = "";
    float positionsShare = 0.25f;

    // Blunder injection: the side to move plays a bad move. The position it is
    // played from is not recorded; the following `punishPlies` are, with
    // Stockfish answering with its best moves.
    float blunderRate = 0.04f;     // chance per move
    int punishPlies = 8;

    // --- Network training ---
    int epochs = 100;
    int batchSize = 8192;
    float learningRate = 0.001f;
    // Continue from an existing network instead of random weights
    std::string initialNetworkPath = "";
    // Target = (1 - resultWeight) * Stockfish score + resultWeight * game result
    float resultWeight = 0.3f;
    int validationPercent = 5;
    int patienceEpochs = 15;
    std::string modelOutputPath = "./models/chessy-1.6.nnue";

    // Benchmark games against the hand-written evaluation after training
    int benchmarkGames = 200;      // 0 = skip
    int benchmarkNodes = 20000;

    // 0 = no limit. Data generation stops after 70% of the budget.
    float maxTrainingHours = 0.0f;
};
