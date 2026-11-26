#pragma once

#include "../neural/nnue.h"

#include <string>

// Runs the Universal Chess Interface on stdin/stdout until "quit" or EOF.
// `network` may be null; `networkPath` is what was loaded (for reporting).
void runUci(nnue::Network* network, const std::string& networkPath);
