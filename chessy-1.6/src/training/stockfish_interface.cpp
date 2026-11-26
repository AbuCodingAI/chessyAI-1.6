#include "stockfish_interface.h"

#include <iostream>
#include <sstream>

#ifdef _WIN32
#include <windows.h>
#else
#include <fcntl.h>
#include <signal.h>
#include <sys/wait.h>
#include <unistd.h>
#endif

StockfishInterface::StockfishInterface(const std::string& stockfishPath, int nodes)
    : stockfishPath(stockfishPath), nodes(nodes) {
    if (stockfishPath.empty()) return;
#ifndef _WIN32
    signal(SIGPIPE, SIG_IGN);  // a dead engine must not kill the trainer
#endif
    if (startProcess()) {
        sendCommand("uci");
        if (waitForToken("uciok")) {
            sendCommand("setoption name Threads value 1");
            sendCommand("setoption name Hash value 16");
            sendCommand("isready");
            running = waitForToken("readyok");
        }
    }
}

StockfishInterface::~StockfishInterface() {
    stopProcess();
}

#ifdef _WIN32

bool StockfishInterface::startProcess() {
    SECURITY_ATTRIBUTES sa{};
    sa.nLength = sizeof(sa);
    sa.bInheritHandle = TRUE;

    HANDLE stdinRead = nullptr, stdinWrite = nullptr;
    HANDLE stdoutRead = nullptr, stdoutWrite = nullptr;

    if (!CreatePipe(&stdinRead, &stdinWrite, &sa, 0)) return false;
    if (!CreatePipe(&stdoutRead, &stdoutWrite, &sa, 0)) {
        CloseHandle(stdinRead); CloseHandle(stdinWrite);
        return false;
    }
    SetHandleInformation(stdinWrite, HANDLE_FLAG_INHERIT, 0);
    SetHandleInformation(stdoutRead, HANDLE_FLAG_INHERIT, 0);

    STARTUPINFOA si{};
    si.cb = sizeof(si);
    si.dwFlags = STARTF_USESTDHANDLES;
    si.hStdInput = stdinRead;
    si.hStdOutput = stdoutWrite;
    si.hStdError = stdoutWrite;

    PROCESS_INFORMATION pi{};
    std::string cmd = stockfishPath;
    if (!CreateProcessA(nullptr, cmd.data(), nullptr, nullptr, TRUE,
                        CREATE_NO_WINDOW, nullptr, nullptr, &si, &pi)) {
        CloseHandle(stdinRead); CloseHandle(stdinWrite);
        CloseHandle(stdoutRead); CloseHandle(stdoutWrite);
        return false;
    }

    CloseHandle(stdinRead);
    CloseHandle(stdoutWrite);
    CloseHandle(pi.hThread);

    childProcess = pi.hProcess;
    childStdinWrite = stdinWrite;
    childStdoutRead = stdoutRead;
    return true;
}

void StockfishInterface::stopProcess() {
    if (childProcess) {
        sendCommand("quit");
        WaitForSingleObject(childProcess, 2000);
        TerminateProcess(childProcess, 0);
        CloseHandle(childProcess);
        childProcess = nullptr;
    }
    if (childStdinWrite) { CloseHandle(childStdinWrite); childStdinWrite = nullptr; }
    if (childStdoutRead) { CloseHandle(childStdoutRead); childStdoutRead = nullptr; }
    running = false;
}

void StockfishInterface::sendCommand(const std::string& command) {
    if (!childStdinWrite) return;
    std::string line = command + "\n";
    DWORD written = 0;
    WriteFile(childStdinWrite, line.c_str(), (DWORD)line.size(), &written, nullptr);
}

bool StockfishInterface::readLine(std::string& line) {
    line.clear();
    if (!childStdoutRead) return false;
    char ch;
    DWORD bytesRead = 0;
    while (ReadFile(childStdoutRead, &ch, 1, &bytesRead, nullptr) && bytesRead == 1) {
        if (ch == '\n') return true;
        if (ch != '\r') line += ch;
    }
    return !line.empty();
}

#else  // POSIX

bool StockfishInterface::startProcess() {
    int inPipe[2];   // parent -> child
    int outPipe[2];  // child -> parent

    if (pipe(inPipe) != 0) return false;
    if (pipe(outPipe) != 0) {
        close(inPipe[0]); close(inPipe[1]);
        return false;
    }
    // Keep one engine's pipes from leaking into the next one we start
    // (dup2 below clears the flag on the child's stdin/stdout).
    for (int fd : {inPipe[0], inPipe[1], outPipe[0], outPipe[1]})
        fcntl(fd, F_SETFD, FD_CLOEXEC);

    pid_t pid = fork();
    if (pid < 0) {
        close(inPipe[0]); close(inPipe[1]);
        close(outPipe[0]); close(outPipe[1]);
        return false;
    }

    if (pid == 0) {
        // Child
        dup2(inPipe[0], STDIN_FILENO);
        dup2(outPipe[1], STDOUT_FILENO);
        dup2(outPipe[1], STDERR_FILENO);
        close(inPipe[0]); close(inPipe[1]);
        close(outPipe[0]); close(outPipe[1]);
        execlp(stockfishPath.c_str(), stockfishPath.c_str(), (char*)nullptr);
        _exit(127);
    }

    close(inPipe[0]);
    close(outPipe[1]);

    childPid = pid;
    toChild = fdopen(inPipe[1], "w");
    fromChild = fdopen(outPipe[0], "r");
    if (!toChild || !fromChild) {
        stopProcess();
        return false;
    }
    return true;
}

void StockfishInterface::stopProcess() {
    if (toChild) {
        fputs("quit\n", toChild);
        fflush(toChild);
        fclose(toChild);
        toChild = nullptr;
    }
    if (fromChild) {
        fclose(fromChild);
        fromChild = nullptr;
    }
    if (childPid > 0) {
        int status = 0;
        // Give it a moment to exit, then force
        for (int i = 0; i < 20; i++) {
            if (waitpid(childPid, &status, WNOHANG) == childPid) {
                childPid = -1;
                break;
            }
            usleep(100 * 1000);
        }
        if (childPid > 0) {
            kill(childPid, SIGKILL);
            waitpid(childPid, &status, 0);
            childPid = -1;
        }
    }
    running = false;
}

void StockfishInterface::sendCommand(const std::string& command) {
    if (!toChild) return;
    fputs(command.c_str(), toChild);
    fputc('\n', toChild);
    fflush(toChild);
}

bool StockfishInterface::readLine(std::string& line) {
    line.clear();
    if (!fromChild) return false;
    char buf[4096];
    if (!fgets(buf, sizeof(buf), fromChild)) return false;
    line = buf;
    while (!line.empty() && (line.back() == '\n' || line.back() == '\r')) line.pop_back();
    return true;
}

#endif

bool StockfishInterface::waitForToken(const std::string& token) {
    std::string line;
    while (readLine(line)) {
        if (line.rfind(token, 0) == 0) return true;
    }
    return false;
}

void StockfishInterface::newGame() {
    if (!running) return;
    sendCommand("ucinewgame");
    sendCommand("isready");
    running = waitForToken("readyok");
}

StockfishInterface::SearchResult StockfishInterface::search(const std::string& fen) {
    SearchResult result;
    if (!running) return result;

    sendCommand("position fen " + fen);
    sendCommand("go nodes " + std::to_string(nodes));

    std::string line;
    int lastScore = 0;
    while (readLine(line)) {
        if (line.rfind("info", 0) == 0) {
            // Parse "... score cp X ..." or "... score mate N ...", ignoring
            // the provisional bounds reported during re-searches
            size_t pos = line.find(" score ");
            if (pos == std::string::npos || line.find("bound") != std::string::npos) continue;
            std::istringstream ss(line.substr(pos + 7));
            std::string kind;
            int value;
            if (ss >> kind >> value) {
                if (kind == "cp") {
                    lastScore = value;
                } else if (kind == "mate") {
                    lastScore = value > 0 ? 10000 - value : -10000 - value;
                }
            }
        } else if (line.rfind("bestmove", 0) == 0) {
            std::istringstream ss(line);
            std::string tag, move;
            ss >> tag >> move;
            if (move != "(none)" && move.length() >= 4) {
                result.bestMove = move;
                result.hasMove = true;
            }
            result.scoreCp = lastScore;
            return result;
        }
    }

    // Pipe broke: engine died
    running = false;
    return result;
}
