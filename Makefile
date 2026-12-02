CXX := g++
CXXFLAGS := -O3 -std=c++20 -static

all: bitcheckers.exe

bitcheckers.exe: src/bitcheckers_engine.cpp
	$(CXX) $(CXXFLAGS) src/bitcheckers_engine.cpp -o bitcheckers.exe

test: bitcheckers.exe
	python tests/test_checkers.py

bench: bitcheckers.exe
	./bitcheckers.exe --bench
