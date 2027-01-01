# BitCheckers

A deterministic English Draughts (8x8 checkers) engine in portable C++20,
with an exact hand-written JavaScript port running in a Web Worker browser lab.
All 32 playable dark squares are packed into three `uint32_t` bitmasks.
Evaluation is handcrafted. There are no ML weights anywhere in this repo.

**Live lab:** https://dhruvkithany.github.io/BitCheckers/

![BitCheckers board](docs/assets/bitcheckers_preview.png)

*Reading the board: last move 11-15 is highlighted with a dashed arrow; Black on 18 has a bone inset border indicating mandatory capture 18x11.*

[![CI](https://github.com/DhruvKithany/BitCheckers/actions/workflows/ci.yml/badge.svg)](https://github.com/DhruvKithany/BitCheckers/actions/workflows/ci.yml)

## Highlights

- 32-square bitboards: 12 bytes of piece and king masks, 24 byte `Board` struct
- Iterative deepening negamax with principal variation search, capture quiescence, and a toggleable alpha-beta baseline for honest ablation
- 1,048,576 entry transposition table keyed by incremental 64-bit SplitMix64 Zobrist hashing
- Exact C++/JS parity: identical node counts, scores, and TT counters across the native binary and the browser Worker, checked by tests
- Perft verified move generation, depths 1 to 7, in both runtimes
- Zero dependencies: standard library C++20 (`<bit>`), vanilla ES modules, no CDN scripts, no npm, no bundler, no WASM

## Rules and search

English Draughts on the 32 dark squares. Captures are mandatory, but
there is no maximum capture rule: any complete jump chain is legal.
A man that reaches the back rank promotes and the jump ends immediately.
Kings move one square in any diagonal direction; there are no flying kings.

Move generation is table driven: `constexpr` step and jump tables plus
bit-scan piece iteration (`std::countr_zero`) over the `uint32_t` masks.
It is not branchless parallel shift generation.

Search is iterative deepening negamax. The first move gets a full window;
siblings get a zero window and are re-searched only if they fail high
inside the window, which is principal variation search (PVS). Captures
extend into quiescence search. Move ordering is TT best move, captures,
promotions, quiet-only killers, then history with gravity decay
(`MAX_HISTORY = 16,384`). Evaluation is material (man 100, king 165),
positional weights, and a small advancement bonus for men.

The browser engine (`visualizer/engine/checkers.js`) is a hand-written
JavaScript port, not WebAssembly or generated code. It stays in exact
parity with C++ through shared SplitMix64 Zobrist tables, identical move
ordering keys, and the automated parity test.

PVS is not a uniform win on this suite: it searched 6.2% fewer nodes in
the midgame case, but more nodes in the opening (+10.1%) and endgame
(+3.2%) cases, for a net difference of -0.4% (119,277 vs 119,708 nodes)
after the quiet-only ordering guard improved the alpha-beta baseline.

## Benchmarks

Native C++20 suite measured with `g++ -O3 -std=c++20 -static` on an
Intel Core i9-12900H, Windows 11, GCC 13.2.0 (1 warmup run plus median
of 7 timed runs, cold 1M-entry TT per run).

| Case | Depth | PVS nodes | AB nodes | Delta | Time | Nodes/sec |
|---|---:|---:|---:|---:|---:|---:|
| Opening | D8 | 41,647 | 37,826 | +10.1% | 9.851 ms | 4.23M/sec |
| Midgame | D9 | 68,690 | 73,218 | -6.2% | 18.715 ms | 3.67M/sec |
| Endgame | D12 | 8,940 | 8,664 | +3.2% | 1.985 ms | 4.50M/sec |
| **Aggregate** | D8-D12 | **119,277** | **119,708** | **-0.4%** | **30.552 ms** | **3.90M/sec** |

Unpinned hybrid P/E-core scheduling swings these short (0.6-41 ms)
benchmarks from 1.64M to 9.73M nodes/sec on the same binary. Treat the
throughput figures as a local native reference rather than a fixed number.

**JavaScript runtime note:** On the same machine in the pre-guard baseline,
the hand-written JS engine ran at about 649k nodes/sec aggregate under
Node v24. Actual browser Web Worker throughput depends on the client
hardware and JS engine, and can be measured live in the Bench tab.

### Perft (starting position, Black to move)

Counts are identical in C++20 and JavaScript (`rrrrrrrrrrrr........bbbbbbbbbbbb`).

| Depth | D1 | D2 | D3 | D4 | D5 | D6 | D7 |
|---|---:|---:|---:|---:|---:|---:|---:|
| Nodes | 7 | 49 | 302 | 1,469 | 7,361 | 36,768 | 179,740 |

## Build and test

Requires a C++20 compiler (GCC, Clang, or MSVC) and Python 3. Node.js is
optional and enables the automated C++/JS parity test; without it that
one test skips.

```sh
make            # build bitcheckers (or bitcheckers.exe on Windows)
make test       # 10 tests: rules, perft D1-D7, PVS/AB parity, C++/JS parity
make bench      # PVS vs alpha-beta on opening, midgame, endgame
make perft      # perft D1-D7 leaf count verification
```

Direct compiler commands without `make`:

```sh
# Linux / macOS
g++ -O3 -std=c++20 -Wall -Wextra src/bitcheckers_engine.cpp -o bitcheckers
python3 tests/test_checkers.py
./bitcheckers --bench
./bitcheckers --perft 7

# Windows (MinGW-w64)
g++ -O3 -std=c++20 -static -Wall -Wextra src/bitcheckers_engine.cpp -o bitcheckers.exe
python tests/test_checkers.py
./bitcheckers.exe --bench
./bitcheckers.exe --perft 7
```

## Browser lab

No build step and no dependencies. Serve the `visualizer` folder with any
static server, for example:

```sh
python -m http.server --directory visualizer 8000
# or on Linux / macOS:
python3 -m http.server --directory visualizer 8000
```

Then open `http://localhost:8000`. Opening `visualizer/index.html` directly
as a `file://` URL may fail because ES modules and Web Workers require HTTP.

## Repository layout

```text
.github/workflows/ci.yml      # Build and run the 10-test suite on push/PR
.github/workflows/pages.yml   # Publish visualizer/ to gh-pages
.gitignore                    # Ignore binaries, caches, and editor files
docs/assets/                  # Verified board preview image for this README
LICENSE                       # MIT license
Makefile                      # Cross-platform build, test, bench, perft, clean
README.md                     # Project documentation
src/bitcheckers_engine.cpp    # Portable C++20 bitboard engine and CLI
tests/test_checkers.py        # Rules, perft D1-D7, and C++/JS parity tests
visualizer/index.html         # Single-file UI layout, CSS, and controller
visualizer/state.js           # State snapshots, presets, and PDN/FEN validation
visualizer/engine/checkers.js # Hand-written JS port matching C++20 exactly
visualizer/engine/worker.js   # Web Worker search, benchmark, and perft loop
visualizer/ui/render.js       # Board, eval bar, PV chips, bits inspector, tables
```

## Limitations

- No draw, repetition, or 40-move detection; repeated king positions can cycle.
- Direct-mapped always-replace transposition table with no aging or depth protection.
- Quiescence search does not probe the TT and searches captures in generation order.
- No endgame tablebases, aspiration windows, late move reductions, or null move pruning.
- Move generation is table driven bit-scan, not branchless parallel shifts.
- `MoveList` uses a fixed stack buffer of 64 entries (`assert(count < 64)` in debug builds).
- `key16()` is actually 17 bits wide (bits 0..16 including the capture flag) and does not distinguish distinct multi-jump paths sharing `(src, dst)` (JS adds a 1-byte `ttBestHop` for PV reconstruction).
- Benchmarks are short and unpinned, so nodes/sec swings widely on hybrid CPUs.

*(Note: `visualizer/index.html` is ~80 KB / ~1,984 lines with inline CSS and controller code. It is intentionally kept unsplit in this zero-dependency setup; splitting can wait if the lab grows.)*

## License

MIT licensed. See [LICENSE](LICENSE).
