# BitCheckers — 32-Square Bitboard PVS Engine

A Chinook-style C++20 bitboard engine and interactive browser lab for English Draughts (8×8 Checkers), packing all 32 playable dark squares into `uint32_t` bitmasks (`bp`, `rp`, `kings`). Evaluation is strictly deterministic and handcrafted (material, positional weights, and advancement bonus; no ML weights).

**Live Arena & Benchmark Suite:** https://dhruvkithany.github.io/BitCheckers/

## Architecture
- `src/bitcheckers_engine.cpp` — C++20 `uint32_t` bitboard engine with full English Draughts rules (mandatory captures, recursive multi-jump chains, king promotion), Iterative Deepening Negamax + PVS (with Alpha-Beta baseline), capture Quiescence Search, 64-bit Zobrist hashing, 1M-entry Transposition Table, Killer/History move ordering, and `--perft` verifier.
- `tests/test_checkers.py` — Unit tests verifying mandatory single/double-jump captures, back-rank king promotion, perft leaf counts, and depth-8 throughput.
- `visualizer/` — Interactive board-room browser lab (`index.html`, `state.js`, `engine/checkers.js`, `engine/worker.js`, `ui/render.js`) with mandatory-jump highlighting, integrated eval bar, 8×4 bitboard inspector, and live browser Benchmark + Perft verification suite.

## Measured Native Benchmarks (`g++ -O3 -std=c++20 -static`, 1 warmup + median of 7 runs)
- **Opening (Depth 8):** `41,151` nodes in **`29.949 ms`** (**1.37M nodes/sec**) — AB baseline: `39,733` nodes
- **Midgame (Depth 9):** `69,771` nodes in **`40.830 ms`** (**1.71M nodes/sec**) — AB baseline: `77,284` nodes
- **Endgame (Depth 12):** `9,143` nodes in **`2.032 ms`** (**4.50M nodes/sec**) — AB baseline: `8,858` nodes
- **Aggregate:** **1.65M nodes/sec** (`120,065` PVS nodes vs `125,875` AB nodes in **72.810 ms**)
- **Perft (Starting Position, D1–D7):** `7, 49, 302, 1469, 7361, 36768, 179740`

*Note: Browser JavaScript Web Worker throughput depends on the client JS runtime and is measured independently in the UI's Benchmark tab.*

## Build & Run
```bash
g++ -O3 -std=c++20 -static src/bitcheckers_engine.cpp -o bitcheckers.exe
python tests/test_checkers.py
./bitcheckers.exe --bench
./bitcheckers.exe --perft 7
```
