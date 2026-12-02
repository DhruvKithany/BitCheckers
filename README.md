# BitCheckers — 32-Square Bitboard PVS Engine

A Chinook-style C++20 bitboard engine and interactive browser arena for English Draughts (8×8 Checkers), packing all 32 playable dark squares into `uint32_t` bitmasks (`bp`, `rp`, `kings`).

## Architecture
- `src/bitcheckers_engine.cpp` — C++20 `uint32_t` bitboard engine with full English Draughts rules (mandatory captures, recursive multi-jump chains, king promotion), Iterative Deepening Negamax + Principal Variation Search (PVS), capture Quiescence Search, 64-bit Zobrist hashing, 1M-entry Transposition Table, and Killer/History move ordering.
- `tests/test_checkers.py` — Unit tests verifying mandatory single/double-jump captures, back-rank king promotion, and depth-8 throughput.
- `visualizer/index.html` — Interactive 8×8 browser arena with mandatory-jump highlighting and live bitboard/search telemetry.

## Measured Benchmarks (g++ -O3)
- **Opening (Depth 8):** `41,151` nodes in **`9.670 ms`** (**4.26M nodes/sec**)
- **Midgame (Depth 9):** `69,771` nodes in **`17.588 ms`** (**3.97M nodes/sec**)
- **Endgame (Depth 12):** `9,143` nodes in **`1.756 ms`** (**5.21M nodes/sec**)
- **Aggregate:** **4.14M nodes/sec**, `15,745` TT hits, `40,227` beta cutoffs in **29.0 ms**

## Build & Run
```bash
g++ -O3 -std=c++20 -static src/bitcheckers_engine.cpp -o bitcheckers.exe
python tests/test_checkers.py
./bitcheckers.exe --bench
```
