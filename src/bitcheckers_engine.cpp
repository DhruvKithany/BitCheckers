// BitCheckers: 32-Square Bitboard Search Engine for English Draughts
// Implements:
//   - 32-bit bitboard representation (bp, rp, kings as uint32_t)
//   - Full English Draughts rules: mandatory captures, recursive multi-jump chains, king promotion
//   - Iterative Deepening + Negamax + Principal Variation Search (PVS) + Capture Quiescence
//   - 64-bit Zobrist Hashing + 1M-entry Transposition Table (Exact/Lower/Upper)
//   - Killer Move Heuristic + History Heuristic + Capture-First Move Ordering

#include <algorithm>
#include <array>
#include <bit>
#include <cassert>
#include <chrono>
#include <cstdint>
#include <cstring>
#include <iomanip>
#include <iostream>
#include <string>
#include <vector>

namespace bitcheckers {

constexpr int INF = 1000000;
constexpr int WIN_SCORE = 100000;
constexpr int MAX_PLY = 64;

constexpr int sq_row(int sq) { return sq / 4; }
constexpr int sq_col(int sq) { return (sq % 4) * 2 + (((sq / 4) % 2 == 0) ? 1 : 0); }
constexpr int rc_to_sq(int r, int c) {
    if (r < 0 || r >= 8 || c < 0 || c >= 8 || ((r + c) & 1) == 0) return -1;
    return r * 4 + (c / 2);
}

// Directions: 0=NW(-1,-1), 1=NE(-1,+1), 2=SW(+1,-1), 3=SE(+1,+1)
struct StepTable {
    int8_t step[32][4]{};
    int8_t jump_mid[32][4]{};
    int8_t jump_dst[32][4]{};
};

constexpr StepTable build_tables() {
    StepTable t{};
    constexpr int dr[4] = {-1, -1, 1, 1};
    constexpr int dc[4] = {-1, 1, -1, 1};
    for (int sq = 0; sq < 32; ++sq) {
        int r = sq_row(sq);
        int c = sq_col(sq);
        for (int d = 0; d < 4; ++d) {
            t.step[sq][d] = static_cast<int8_t>(rc_to_sq(r + dr[d], c + dc[d]));
            int mid = rc_to_sq(r + dr[d], c + dc[d]);
            int dst = rc_to_sq(r + 2 * dr[d], c + 2 * dc[d]);
            t.jump_mid[sq][d] = static_cast<int8_t>(mid);
            t.jump_dst[sq][d] = static_cast<int8_t>(dst);
        }
    }
    return t;
}

constexpr StepTable TABLES = build_tables();

// Positional weights on 32 dark squares (center & back-row control)
constexpr std::array<int, 32> POS_WEIGHTS = {
    4, 4, 4, 4,
    2, 6, 6, 3,
    3, 8, 8, 2,
    2, 10, 10, 3,
    3, 10, 10, 2,
    2, 8, 8, 3,
    3, 6, 6, 2,
    4, 4, 4, 4
};

struct Move {
    uint8_t src = 0;
    uint8_t dst = 0;
    uint32_t captured_mask = 0; // bitmask of captured opponent pieces
    uint8_t path_len = 0;       // 0 for quiet move, >=1 for jumps
    uint8_t path[12]{};         // intermediate/final squares for UI/display
    bool promotes = false;

    // 17-bit move key: (src << 8) | dst | (capture flag at bit 16).
    uint32_t key16() const {
        return (static_cast<uint32_t>(src) << 8) | dst | (captured_mask ? 0x10000u : 0u);
    }
};

struct MoveList {
    Move data[64]{};
    int count = 0;

    void clear() { count = 0; }
    void push_back(const Move& m) {
        assert(count < 64 && "MoveList capacity (64) exceeded");
        if (count < 64) data[count++] = m;
    }
    bool empty() const { return count == 0; }
    size_t size() const { return static_cast<size_t>(count); }
    Move& operator[](size_t i) { return data[i]; }
    const Move& operator[](size_t i) const { return data[i]; }
    const Move* begin() const { return data; }
    const Move* end() const { return data + count; }
};

// 64-bit Zobrist keys: [0]=Black Man, [1]=Black King, [2]=Red Man, [3]=Red King
struct Zobrist {
    uint64_t piece[4][32]{};
    uint64_t side_to_move{};

    Zobrist() {
        uint64_t state = 0x9E3779B97F4A7C15ULL;
        auto next64 = [&state]() {
            state += 0x9E3779B97F4A7C15ULL;
            uint64_t z = state;
            z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ULL;
            z = (z ^ (z >> 27)) * 0x94D049BB133111EBULL;
            return z ^ (z >> 31);
        };
        for (int p = 0; p < 4; ++p)
            for (int sq = 0; sq < 32; ++sq)
                piece[p][sq] = next64();
        side_to_move = next64();
    }
};

static const Zobrist ZOBRIST;

enum TTFlag : uint8_t { TT_NONE = 0, TT_EXACT = 1, TT_LOWER = 2, TT_UPPER = 3 };

struct TTEntry {
    uint64_t key = 0;
    int32_t score = 0;
    uint32_t best_key = 0;
    uint8_t depth = 0;
    uint8_t flag = TT_NONE;
};

struct Board {
    uint32_t bp = 0;     // Black pieces (bits 0..31)
    uint32_t rp = 0;     // Red pieces (bits 0..31)
    uint32_t kings = 0;  // King mask
    int side = 0;        // 0 = Black (moves UP toward row 0), 1 = Red (moves DOWN toward row 7)
    uint64_t hash = 0;

    static Board initial() {
        Board b;
        b.rp = 0x00000FFFu;       // bits 0..11 (rows 0..2)
        b.bp = 0xFFF00000u;       // bits 20..31 (rows 5..7)
        b.kings = 0;
        b.side = 0;
        b.recompute_hash();
        return b;
    }

    void recompute_hash() {
        hash = 0;
        for (int sq = 0; sq < 32; ++sq) {
            uint32_t m = 1u << sq;
            if (bp & m) hash ^= ZOBRIST.piece[(kings & m) ? 1 : 0][sq];
            else if (rp & m) hash ^= ZOBRIST.piece[(kings & m) ? 3 : 2][sq];
        }
        if (side == 1) hash ^= ZOBRIST.side_to_move;
    }

    struct UndoState {
        uint32_t bp, rp, kings;
        int side;
        uint64_t hash;
    };

    UndoState apply(const Move& mv) {
        UndoState u{bp, rp, kings, side, hash};
        uint32_t src_m = 1u << mv.src;
        uint32_t dst_m = 1u << mv.dst;
        bool was_king = (kings & src_m) != 0;
        bool becomes_king = was_king || mv.promotes;

        const int my_base = side * 2;
        const int opp_base = (side ^ 1) * 2;
        hash ^= ZOBRIST.piece[my_base + (was_king ? 1 : 0)][mv.src];
        hash ^= ZOBRIST.piece[my_base + (becomes_king ? 1 : 0)][mv.dst];
        uint32_t cm = mv.captured_mask;
        while (cm) {
            int csq = std::countr_zero(cm);
            cm &= (cm - 1);
            bool cking = (kings & (1u << csq)) != 0;
            hash ^= ZOBRIST.piece[opp_base + (cking ? 1 : 0)][csq];
        }
        hash ^= ZOBRIST.side_to_move;

        if (side == 0) {
            bp = (bp & ~src_m) | dst_m;
            rp &= ~mv.captured_mask;
        } else {
            rp = (rp & ~src_m) | dst_m;
            bp &= ~mv.captured_mask;
        }
        kings &= ~(src_m | mv.captured_mask);
        if (becomes_king) kings |= dst_m;

        side ^= 1;
        return u;
    }

    void undo(const UndoState& u) {
        bp = u.bp;
        rp = u.rp;
        kings = u.kings;
        side = u.side;
        hash = u.hash;
    }

    void gen_jumps_from(int orig_src, int cur_sq, bool is_king, uint32_t cap_so_far,
                        uint32_t opp_mask, uint32_t occ_without_orig,
                        uint8_t* path_buf, int depth, MoveList& out) const {
        bool extended = false;
        const int d_start = (is_king || side == 0) ? 0 : 2;
        const int d_end = (is_king || side == 1) ? 4 : 2;

        for (int d = d_start; d < d_end; ++d) {
            int mid = TABLES.jump_mid[cur_sq][d];
            int dst = TABLES.jump_dst[cur_sq][d];
            if (mid < 0 || dst < 0) continue;

            uint32_t mid_m = 1u << mid;
            uint32_t dst_m = 1u << dst;
            if ((opp_mask & mid_m) && !(cap_so_far & mid_m) && !(occ_without_orig & dst_m)) {
                extended = true;
                path_buf[depth] = static_cast<uint8_t>(dst);

                // English Draughts rule: man reaching back rank promotes and stops jumping
                bool promo = !is_king && ((side == 0 && dst < 4) || (side == 1 && dst >= 28));
                if (promo || depth + 1 >= 12) {
                    Move mv;
                    mv.src = static_cast<uint8_t>(orig_src);
                    mv.dst = static_cast<uint8_t>(dst);
                    mv.captured_mask = cap_so_far | mid_m;
                    mv.path_len = static_cast<uint8_t>(depth + 1);
                    std::memcpy(mv.path, path_buf, mv.path_len);
                    mv.promotes = promo;
                    out.push_back(mv);
                } else {
                    gen_jumps_from(orig_src, dst, is_king, cap_so_far | mid_m,
                                   opp_mask, occ_without_orig, path_buf, depth + 1, out);
                }
            }
        }

        if (!extended && depth > 0) {
            Move mv;
            mv.src = static_cast<uint8_t>(orig_src);
            mv.dst = path_buf[depth - 1];
            mv.captured_mask = cap_so_far;
            mv.path_len = static_cast<uint8_t>(depth);
            std::memcpy(mv.path, path_buf, depth);
            mv.promotes = false;
            out.push_back(mv);
        }
    }

    void gen_moves(MoveList& out, bool captures_only = false) const {
        out.clear();
        const uint32_t mine = (side == 0) ? bp : rp;
        const uint32_t opp = (side == 0) ? rp : bp;
        const uint32_t occ = bp | rp;

        // 1. Mandatory capture check
        uint32_t m = mine;
        uint8_t path_buf[12]{};
        while (m) {
            int sq = std::countr_zero(m);
            m &= (m - 1);
            bool is_king = (kings & (1u << sq)) != 0;
            uint32_t occ_wo = occ & ~(1u << sq);
            gen_jumps_from(sq, sq, is_king, 0, opp, occ_wo, path_buf, 0, out);
        }

        if (!out.empty() || captures_only) return;

        // 2. Quiet slides
        m = mine;
        while (m) {
            int sq = std::countr_zero(m);
            m &= (m - 1);
            bool is_king = (kings & (1u << sq)) != 0;
            const int d_start = (is_king || side == 0) ? 0 : 2;
            const int d_end = (is_king || side == 1) ? 4 : 2;

            for (int d = d_start; d < d_end; ++d) {
                int dst = TABLES.step[sq][d];
                if (dst >= 0 && !(occ & (1u << dst))) {
                    Move mv;
                    mv.src = static_cast<uint8_t>(sq);
                    mv.dst = static_cast<uint8_t>(dst);
                    mv.promotes = !is_king && ((side == 0 && dst < 4) || (side == 1 && dst >= 28));
                    out.push_back(mv);
                }
            }
        }
    }

    int evaluate() const {
        const uint32_t b_men = bp & ~kings;
        const uint32_t b_kng = bp & kings;
        const uint32_t r_men = rp & ~kings;
        const uint32_t r_kng = rp & kings;

        int b_score = std::popcount(b_men) * 100 + std::popcount(b_kng) * 165;
        int r_score = std::popcount(r_men) * 100 + std::popcount(r_kng) * 165;

        uint32_t m = bp;
        while (m) {
            int sq = std::countr_zero(m);
            m &= (m - 1);
            b_score += POS_WEIGHTS[sq];
            if (!(kings & (1u << sq))) b_score += (7 - sq_row(sq)) * 3; // advancement
        }

        m = rp;
        while (m) {
            int sq = std::countr_zero(m);
            m &= (m - 1);
            r_score += POS_WEIGHTS[sq];
            if (!(kings & (1u << sq))) r_score += sq_row(sq) * 3; // advancement
        }

        int diff = (side == 0) ? (b_score - r_score) : (r_score - b_score);
        return diff;
    }
};

struct SearchStats {
    uint64_t nodes = 0;
    uint64_t qnodes = 0;
    uint64_t tt_probes = 0;
    uint64_t tt_hits = 0;       // depth-sufficient TT hits (cutoffs/bounds)
    uint64_t tt_order_hits = 0; // TT hits providing move-ordering key (any depth)
    uint64_t tt_cutoffs = 0;    // immediate returns from TT bound/exact
    uint64_t beta_cutoffs = 0;  // search beta fail-highs (excludes TT cutoffs)
    uint64_t pvs_researches = 0;
    int max_depth_reached = 0;
    double elapsed_ms = 0.0;
};

class Engine {
public:
    static constexpr size_t TT_SIZE = 1 << 20; // 1M entries (~24 MB)
    std::vector<TTEntry> tt;
    size_t tt_occupied = 0;
    uint32_t killers[MAX_PLY][2]{};
    int history[2][32][32]{};
    SearchStats stats;

    std::chrono::steady_clock::time_point deadline;
    bool time_up = false;
    bool use_pvs = true;

    Engine() : tt(TT_SIZE) {}

    void clear() {
        std::fill(tt.begin(), tt.end(), TTEntry{});
        tt_occupied = 0;
        std::memset(killers, 0, sizeof(killers));
        std::memset(history, 0, sizeof(history));
    }

    int score_move(const Board& b, const Move& mv, uint32_t tt_key, int ply) const {
        if (mv.key16() == tt_key) return 10000000;
        int s = 0;
        if (mv.captured_mask) s += 5000000 + std::popcount(mv.captured_mask) * 100000;
        if (mv.promotes) s += 2000000;
        if (mv.key16() == killers[ply][0]) s += 1000000;
        else if (mv.key16() == killers[ply][1]) s += 900000;
        s += history[b.side][mv.src][mv.dst] + POS_WEIGHTS[mv.dst] * 10;
        return s;
    }

    int quiescence(Board& b, int alpha, int beta, int ply) {
        if ((stats.nodes & 4095) == 0 && std::chrono::steady_clock::now() >= deadline) {
            time_up = true;
            return 0;
        }
        ++stats.nodes;
        ++stats.qnodes;

        int stand_pat = b.evaluate();
        if (stand_pat >= beta) return beta;
        if (alpha < stand_pat) alpha = stand_pat;
        if (ply >= MAX_PLY - 1) return stand_pat;

        MoveList caps;
        b.gen_moves(caps, true);
        if (caps.empty()) return alpha;

        for (const auto& mv : caps) {
            auto u = b.apply(mv);
            int score = -quiescence(b, -beta, -alpha, ply + 1);
            b.undo(u);
            if (time_up) return 0;
            if (score >= beta) return beta;
            if (score > alpha) alpha = score;
        }
        return alpha;
    }

    int negamax(Board& b, int depth, int alpha, int beta, int ply) {
        if ((stats.nodes & 4095) == 0 && std::chrono::steady_clock::now() >= deadline) {
            time_up = true;
            return 0;
        }

        if (b.bp == 0 || b.rp == 0) {
            ++stats.nodes;
            uint32_t mine = (b.side == 0) ? b.bp : b.rp;
            return mine ? (WIN_SCORE - ply) : -(WIN_SCORE - ply);
        }

        if (depth <= 0) {
            return quiescence(b, alpha, beta, ply);
        }
        if (ply >= MAX_PLY - 1) {
            return b.evaluate();
        }
        ++stats.nodes;

        const uint64_t key = b.hash;
        TTEntry& tte = tt[key & (TT_SIZE - 1)];
        uint32_t tt_key = 0;
        ++stats.tt_probes;
        if (tte.key == key && tte.flag != TT_NONE) {
            tt_key = tte.best_key;
            ++stats.tt_order_hits;
            if (tte.depth >= depth) {
                ++stats.tt_hits;
                int s = tte.score;
                if (s > WIN_SCORE - 1000) s -= ply;
                else if (s < -(WIN_SCORE - 1000)) s += ply;

                if (tte.flag == TT_EXACT) {
                    ++stats.tt_cutoffs;
                    return s;
                }
                if (tte.flag == TT_LOWER) alpha = std::max(alpha, s);
                else if (tte.flag == TT_UPPER) beta = std::min(beta, s);
                if (alpha >= beta) {
                    ++stats.tt_cutoffs;
                    return s;
                }
            }
        }

        MoveList moves;
        b.gen_moves(moves, false);
        if (moves.empty()) return -(WIN_SCORE - ply);

        // Single forced move extension (don't waste depth on forced recaptures)
        int next_depth = (moves.size() == 1 && moves[0].captured_mask) ? depth : (depth - 1);

        int scores[64]{};
        for (size_t i = 0; i < moves.size(); ++i) {
            scores[i] = score_move(b, moves[i], tt_key, ply);
        }

        int orig_alpha = alpha;
        int best_score = -INF;
        Move best_mv = moves[0];

        for (size_t i = 0; i < moves.size(); ++i) {
            size_t best_idx = i;
            for (size_t j = i + 1; j < moves.size(); ++j) {
                if (scores[j] > scores[best_idx]) best_idx = j;
            }
            if (best_idx != i) {
                std::swap(moves[i], moves[best_idx]);
                std::swap(scores[i], scores[best_idx]);
            }

            const Move& mv = moves[i];
            auto u = b.apply(mv);
            int val;
            if (!use_pvs || i == 0) {
                val = -negamax(b, next_depth, -beta, -alpha, ply + 1);
            } else {
                val = -negamax(b, next_depth, -alpha - 1, -alpha, ply + 1);
                if (!time_up && val > alpha && val < beta) {
                    ++stats.pvs_researches;
                    val = -negamax(b, next_depth, -beta, -alpha, ply + 1);
                }
            }
            b.undo(u);
            if (time_up) return 0;

            if (val > best_score) {
                best_score = val;
                best_mv = mv;
                if (val > alpha) {
                    alpha = val;
                    if (alpha >= beta) {
                        ++stats.beta_cutoffs;
                        if (!mv.captured_mask) {
                            if (ply < MAX_PLY) {
                                uint32_t mk = mv.key16();
                                if (mk != killers[ply][0]) {
                                    killers[ply][1] = killers[ply][0];
                                    killers[ply][0] = mk;
                                }
                            }
                            constexpr int MAX_HISTORY = 16384;
                            int bonus = depth * depth;
                            int& h = history[b.side][mv.src][mv.dst];
                            h += bonus - (h * bonus) / MAX_HISTORY;
                        }
                        break;
                    }
                }
            }
        }

        TTFlag flag = TT_EXACT;
        if (best_score <= orig_alpha) flag = TT_UPPER;
        else if (best_score >= beta) flag = TT_LOWER;

        int store_score = best_score;
        if (store_score > WIN_SCORE - 1000) store_score += ply;
        else if (store_score < -(WIN_SCORE - 1000)) store_score -= ply;

        if (tte.flag == TT_NONE) ++tt_occupied;
        tte.key = key;
        tte.score = store_score;
        tte.best_key = best_mv.key16();
        tte.depth = static_cast<uint8_t>(depth);
        tte.flag = flag;

        return best_score;
    }

    std::pair<Move, int> search(Board b, int max_depth, int time_limit_ms, bool pvs_mode = true) {
        stats = SearchStats{};
        time_up = false;
        use_pvs = pvs_mode;
        auto start = std::chrono::steady_clock::now();
        deadline = (time_limit_ms > 0)
            ? (start + std::chrono::milliseconds(time_limit_ms))
            : (start + std::chrono::hours(24));

        MoveList moves;
        b.gen_moves(moves, false);
        Move best_mv = moves.empty() ? Move{} : moves[0];
        int best_score = 0;

        for (int d = 1; d <= max_depth; ++d) {
            int val = negamax(b, d, -INF, INF, 0);
            if (time_up) break;
            stats.max_depth_reached = d;
            best_score = val;
            TTEntry& tte = tt[b.hash & (TT_SIZE - 1)];
            if (tte.key == b.hash && tte.flag != TT_NONE) {
                for (const auto& m : moves) {
                    if (m.key16() == tte.best_key) {
                        best_mv = m;
                        break;
                    }
                }
            }
            if (std::abs(val) >= WIN_SCORE - 100) break;
        }

        auto end = std::chrono::steady_clock::now();
        stats.elapsed_ms = std::chrono::duration<double, std::milli>(end - start).count();
        return {best_mv, best_score};
    }
};

uint64_t perft(Board& b, int depth) {
    if (depth == 0) return 1;
    MoveList moves;
    b.gen_moves(moves, false);
    if (depth == 1) return static_cast<uint64_t>(moves.size());
    uint64_t nodes = 0;
    for (size_t i = 0; i < moves.size(); ++i) {
        auto u = b.apply(moves[i]);
        nodes += perft(b, depth - 1);
        b.undo(u);
    }
    return nodes;
}

// 32-char board string: '.' empty, 'b' black man, 'B' black king, 'r' red man, 'R' red king
Board parse_board(const std::string& s, int side) {
    Board b;
    b.side = side;
    for (int i = 0; i < 32 && i < static_cast<int>(s.size()); ++i) {
        uint32_t m = 1u << i;
        if (s[i] == 'b') b.bp |= m;
        else if (s[i] == 'B') { b.bp |= m; b.kings |= m; }
        else if (s[i] == 'r') b.rp |= m;
        else if (s[i] == 'R') { b.rp |= m; b.kings |= m; }
    }
    b.recompute_hash();
    return b;
}

} // namespace bitcheckers

int main(int argc, char** argv) {
    using namespace bitcheckers;
    Engine engine;

    if (argc >= 2 && std::string(argv[1]) == "--perft") {
        int max_d = (argc >= 3) ? std::stoi(argv[2]) : 7;
        Board start = Board::initial();
        std::cout << "{\n  \"position\": \"rrrrrrrrrrrr........bbbbbbbbbbbb\",\n  \"side\": 0,\n  \"results\": [\n";
        for (int d = 1; d <= max_d; ++d) {
            auto t0 = std::chrono::steady_clock::now();
            uint64_t n = perft(start, d);
            auto t1 = std::chrono::steady_clock::now();
            double ms = std::chrono::duration<double, std::milli>(t1 - t0).count();
            double nps = (ms > 0.0) ? (n * 1000.0 / ms) : 0.0;
            std::cout << "    {\"depth\": " << d << ", \"nodes\": " << n
                      << ", \"ms\": " << std::fixed << std::setprecision(3) << ms
                      << ", \"nps\": " << std::fixed << std::setprecision(0) << nps << "}";
            if (d < max_d) std::cout << ",";
            std::cout << "\n";
        }
        std::cout << "  ]\n}\n";
        return 0;
    }

    if (argc >= 2 && std::string(argv[1]) == "--bench") {
        struct Case { std::string name; std::string board; int side; int depth; };
        std::vector<Case> cases = {
            {"opening_d8",  "rrrrrrrrrrrr........bbbbbbbbbbbb", 0, 8},
            {"midgame_d9",  ".rr.r.r.r..b..r..b..b.b..b.b.b..", 0, 9},
            {"endgame_d12", "....R.......B....r......b.......", 0, 12}
        };

        constexpr int RUNS = 7;
        uint64_t total_nodes = 0, total_tt = 0, total_cut = 0, total_ab_nodes = 0;
        double total_ms = 0.0, total_ab_ms = 0.0;
        std::cout << "{\n  \"warmup\": 1,\n  \"runs\": " << RUNS << ",\n  \"tt_capacity\": " << Engine::TT_SIZE << ",\n  \"results\": [\n";
        for (size_t i = 0; i < cases.size(); ++i) {
            Board b = parse_board(cases[i].board, cases[i].side);
            // 1 warmup pass (PVS)
            engine.clear();
            engine.search(b, cases[i].depth, 0, true);

            std::vector<double> times;
            times.reserve(RUNS);
            SearchStats last_stats{};
            size_t last_occ = 0;
            Move last_mv{};
            int last_score = 0;

            for (int r = 0; r < RUNS; ++r) {
                engine.clear();
                auto [mv, score] = engine.search(b, cases[i].depth, 0, true);
                times.push_back(engine.stats.elapsed_ms);
                last_stats = engine.stats;
                last_occ = engine.tt_occupied;
                last_mv = mv;
                last_score = score;
            }
            std::sort(times.begin(), times.end());
            double med_ms = times[RUNS / 2];
            double nps = (med_ms > 0.0) ? (last_stats.nodes * 1000.0 / med_ms) : 0.0;

            // Plain Alpha-Beta baseline (same position & depth, 1 warmup + median)
            engine.clear();
            engine.search(b, cases[i].depth, 0, false);
            std::vector<double> ab_times;
            ab_times.reserve(RUNS);
            SearchStats ab_stats{};
            int ab_score = 0;
            for (int r = 0; r < RUNS; ++r) {
                engine.clear();
                auto [ab_mv, sc] = engine.search(b, cases[i].depth, 0, false);
                ab_times.push_back(engine.stats.elapsed_ms);
                ab_stats = engine.stats;
                ab_score = sc;
                (void)ab_mv;
            }
            std::sort(ab_times.begin(), ab_times.end());
            double ab_med_ms = ab_times[RUNS / 2];

            total_nodes += last_stats.nodes;
            total_tt += last_stats.tt_hits;
            total_cut += last_stats.beta_cutoffs;
            total_ms += med_ms;
            total_ab_nodes += ab_stats.nodes;
            total_ab_ms += ab_med_ms;

            std::cout << "    {\"case\": \"" << cases[i].name
                      << "\", \"depth\": " << last_stats.max_depth_reached
                      << ", \"nodes\": " << last_stats.nodes
                      << ", \"qnodes\": " << last_stats.qnodes
                      << ", \"tt_probes\": " << last_stats.tt_probes
                      << ", \"tt_order_hits\": " << last_stats.tt_order_hits
                      << ", \"tt_hits\": " << last_stats.tt_hits
                      << ", \"tt_cutoffs\": " << last_stats.tt_cutoffs
                      << ", \"tt_occupied\": " << last_occ
                      << ", \"cutoffs\": " << last_stats.beta_cutoffs
                      << ", \"pvs_researches\": " << last_stats.pvs_researches
                      << ", \"ms\": " << std::fixed << std::setprecision(3) << med_ms
                      << ", \"nps\": " << std::fixed << std::setprecision(0) << nps
                      << ", \"score\": " << last_score
                      << ", \"ab_nodes\": " << ab_stats.nodes
                      << ", \"ab_ms\": " << std::fixed << std::setprecision(3) << ab_med_ms
                      << ", \"ab_score\": " << ab_score
                      << ", \"src\": " << static_cast<int>(last_mv.src)
                      << ", \"dst\": " << static_cast<int>(last_mv.dst) << "}";
            if (i + 1 < cases.size()) std::cout << ",";
            std::cout << "\n";
        }
        double agg_nps = (total_ms > 0.0) ? (total_nodes * 1000.0 / total_ms) : 0.0;
        std::cout << "  ],\n  \"total_nodes\": " << total_nodes
                  << ",\n  \"total_tt_hits\": " << total_tt
                  << ",\n  \"total_cutoffs\": " << total_cut
                  << ",\n  \"total_ms\": " << std::fixed << std::setprecision(3) << total_ms
                  << ",\n  \"aggregate_nps\": " << std::fixed << std::setprecision(0) << agg_nps
                  << ",\n  \"total_ab_nodes\": " << total_ab_nodes
                  << ",\n  \"total_ab_ms\": " << std::fixed << std::setprecision(3) << total_ab_ms << "\n}\n";
        return 0;
    }

    if (argc >= 4 && std::string(argv[1]) == "--solve") {
        std::string board_str = argv[2];
        int side = std::stoi(argv[3]);
        int depth = (argc >= 5) ? std::stoi(argv[4]) : 8;
        int time_ms = (argc >= 6) ? std::stoi(argv[5]) : 2000;
        bool use_pvs = (argc >= 7) ? (std::stoi(argv[6]) != 0) : true;
        Board b = parse_board(board_str, side);
        auto [mv, score] = engine.search(b, depth, time_ms, use_pvs);
        double nps = (engine.stats.elapsed_ms > 0.0) ? (engine.stats.nodes * 1000.0 / engine.stats.elapsed_ms) : 0.0;
        std::cout << "{\"src\":" << static_cast<int>(mv.src)
                  << ",\"dst\":" << static_cast<int>(mv.dst)
                  << ",\"captured\":" << std::popcount(mv.captured_mask)
                  << ",\"promotes\":" << (mv.promotes ? "true" : "false")
                  << ",\"score\":" << score
                  << ",\"depth\":" << engine.stats.max_depth_reached
                  << ",\"nodes\":" << engine.stats.nodes
                  << ",\"qnodes\":" << engine.stats.qnodes
                  << ",\"tt_probes\":" << engine.stats.tt_probes
                  << ",\"tt_hits\":" << engine.stats.tt_hits
                  << ",\"tt_cutoffs\":" << engine.stats.tt_cutoffs
                  << ",\"tt_occupied\":" << engine.tt_occupied
                  << ",\"cutoffs\":" << engine.stats.beta_cutoffs
                  << ",\"ms\":" << std::fixed << std::setprecision(3) << engine.stats.elapsed_ms
                  << ",\"nps\":" << std::fixed << std::setprecision(0) << nps << "}\n";
        return 0;
    }

    std::cout << "BitCheckers C++20 Bitboard Engine\nUsage: bitcheckers --bench | --perft [depth] | --solve <32-char> <side> [depth] [ms] [pvs]\n";
    return 0;
}
