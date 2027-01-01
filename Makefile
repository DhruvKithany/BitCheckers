CXX := g++
CXXFLAGS := -O3 -std=c++20 -Wall -Wextra

ifeq ($(OS),Windows_NT)
  EXE := bitcheckers.exe
  LDFLAGS := -static
  PYTHON := python
  RUN_EXE := ./$(EXE)
else
  EXE := bitcheckers
  LDFLAGS :=
  PYTHON := python3
  RUN_EXE := ./$(EXE)
endif

.PHONY: all test bench perft clean

all: $(EXE)

$(EXE): src/bitcheckers_engine.cpp
	$(CXX) $(CXXFLAGS) $(LDFLAGS) src/bitcheckers_engine.cpp -o $(EXE)

test: $(EXE)
	$(PYTHON) tests/test_checkers.py

bench: $(EXE)
	$(RUN_EXE) --bench

perft: $(EXE)
	$(RUN_EXE) --perft 7

clean:
	$(PYTHON) -c "import os; [os.remove(p) for p in ('bitcheckers', 'bitcheckers.exe') if os.path.exists(p)]"
