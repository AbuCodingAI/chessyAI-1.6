#pragma once

#include "trainer_config.h"

#include <cstddef>

struct TrainingResult {
    bool success = false;
    size_t positions = 0;
    int epochsRun = 0;
    int bestEpoch = 0;
    float trainingLoss = 0.0f;    // at the best epoch
    float validationLoss = 0.0f;  // best
};

// Trains the network on config.dataPath with mini-batch Adam on config.threads
// threads and writes the quantized weights with the lowest validation loss to
// config.modelOutputPath. Stops after `timeLimitSeconds` (0 = no limit).
TrainingResult trainNetwork(const TrainingConfig& config, double timeLimitSeconds);
