cmake_minimum_required(VERSION 3.16)
project(Chessy-1.6 C CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

if(NOT CMAKE_BUILD_TYPE AND NOT CMAKE_CONFIGURATION_TYPES)
    set(CMAKE_BUILD_TYPE Release CACHE STRING "Build type" FORCE)
endif()

# The network evaluation relies on vector instructions for speed. Turn this off
# only for CPUs older than about 2013.
option(CHESSY_AVX2 "Compile for AVX2-capable x86-64 CPUs" ON)

# No external dependencies: the neural network, its trainer and the JSON config
# parser are all built in.
include_directories(${CMAKE_CURRENT_SOURCE_DIR}/src ${CMAKE_CURRENT_SOURCE_DIR}/third_party/fathom)

set(SOURCES
    src/main.cpp
    src/chess/bitboard.cpp
    src/chess/board.cpp
    src/chess/moves.cpp
    src/engine/evaluator.cpp
    src/engine/search.cpp
    src/engine/tablebase.cpp
    src/engine/transposition.cpp
    third_party/fathom/tbprobe.c
    src/engine/uci.cpp
    src/neural/nnue.cpp
    src/training/benchmark.cpp
    src/training/datagen.cpp
    src/training/nnue_trainer.cpp
    src/training/stockfish_interface.cpp
)

add_executable(chessy-1.6 ${SOURCES})

find_package(Threads REQUIRED)
target_link_libraries(chessy-1.6 PRIVATE Threads::Threads)

if(MSVC)
    target_compile_options(chessy-1.6 PRIVATE /W4 /O2 /fp:fast)
    if(CHESSY_AVX2)
        target_compile_options(chessy-1.6 PRIVATE /arch:AVX2)
    endif()
else()
    target_compile_options(chessy-1.6 PRIVATE -Wall -Wextra -O3 -fno-math-errno -fno-trapping-math)
    if(CHESSY_AVX2 AND CMAKE_SYSTEM_PROCESSOR MATCHES "x86_64|AMD64")
        target_compile_options(chessy-1.6 PRIVATE -march=x86-64-v3)
    endif()
endif()

set_target_properties(chessy-1.6 PROPERTIES
    RUNTIME_OUTPUT_DIRECTORY "${CMAKE_BINARY_DIR}/bin"
)
