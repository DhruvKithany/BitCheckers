# BitCheckers — 32-Square Bitboard PVS Engine

A Chinook-style C++20 bitboard engine and interactive browser lab for English Draughts (8×8 Checkers), packing all 32 playable dark squares into `uint32_t` bitmasks (`bp`, `rp`, `kings`). Evaluation is strictly deterministic and handcrafted (material, positional weights, and advancement bonus; no ML weights).

**Live Arena & Benchmark Suite:** https://dhruvkithany.github.io/BitCheckers/

## Architecture
- `src/bitcheckers_engine.cpp` — Portable C++20 (`<bit>`: `std::countr_zero`, `std::popcount`) `uint32_t` bitboard engine with full English Draughts rules (mandatory captures, recursive multi-jump chains, king promotion), Iterative Deepening Negamax + PVS (with Alpha-Beta baseline), capture Quiescence Search, 64-bit Zobrist hashing, 1M-entry Transposition Table, quiet-only Killer/History move ordering with gravity decay, and `--perft` verifier.
- `tests/test_checkers.py` — Unit tests verifying mandatory single/double-jump captures, back-rank king promotion, Perft D1–D7 leaf counts, automated C++/JS parity against `bitcheckers.exe --bench`, and depth-8 throughput.
- `visualizer/` — Interactive board-room browser lab (`index.html`, `state.js`, `engine/checkers.js`, `engine/worker.js`, `ui/render.js`) with mandatory-jump highlighting, integrated eval bar, 8×4 bitboard inspector, and live browser Benchmark + Perft verification suite.

## Measured Native Benchmarks (`g++ -O3 -std=c++20 -static`, 1 warmup + median of 7 runs)
*Intel Core i9-12900H, Windows 11, GCC 13.2.0. Hybrid P/E-core scheduling causes substantial unpinned NPS variance (1.64M–9.73M/s observed on unpinned 0.6–41 ms benchmarks).*
- **Opening (Depth 8):** `41,647` nodes in **`9.851 ms`** (**4.23M nodes/sec**) — AB baseline: `37,826` nodes (`+10.1%` PVS)
- **Midgame (Depth 9):** `68,690` nodes in **`18.715 ms`** (**3.67M nodes/sec**) — AB baseline: `73,218` nodes (`−6.2%` PVS)
- **Endgame (Depth 12):** `8,940` nodes in **`1.985 ms`** (**4.50M nodes/sec**) — AB baseline: `8,664` nodes (`+3.2%` PVS)
- **Aggregate:** **3.90M nodes/sec** (`119,277` PVS nodes vs `119,708` AB nodes, `−0.4%`, in **30.552 ms**)
- **Perft (Starting Position, D1–D7):** `7, 49, 302, 1469, 7361, 36768, 179740`

*Note: Browser JavaScript Web Worker throughput depends on the client JS runtime and is measured independently in the UI's Benchmark tab.*

## Build & Run
```bash
g++ -O3 -std=c++20 -static src/bitcheckers_engine.cpp -o bitcheckers.exe
python tests/test_checkers.py
./bitcheckers.exe --bench
./bitcheckers.exe --perft 7
```
