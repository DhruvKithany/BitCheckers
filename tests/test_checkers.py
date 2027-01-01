import json
import os
import shutil
import subprocess
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def resolve_executable():
    names = ("bitcheckers.exe", "bitcheckers") if os.name == "nt" else ("bitcheckers", "bitcheckers.exe")
    for name in names:
        candidate = os.path.join(ROOT, name)
        if os.path.exists(candidate):
            return candidate
    return os.path.join(ROOT, names[0])


EXE = resolve_executable()


def solve(board_str, side=0, depth=6, time_ms=2000, use_pvs=1):
    res = subprocess.run(
        [EXE, "--solve", board_str, str(side), str(depth), str(time_ms), str(use_pvs)],
        capture_output=True,
        text=True,
        check=True,
    )
    return json.loads(res.stdout.strip())


class TestBitCheckers(unittest.TestCase):
    def test_binary_exists(self):
        self.assertTrue(os.path.exists(EXE))

    def test_mandatory_single_capture(self):
        # Black man at sq 18 (row 4, col 5); Red man at sq 14 (row 3, col 4); sq 9 (row 2, col 3) empty
        board = ["."] * 32
        board[18] = "b"
        board[14] = "r"
        board[0] = "r"
        out = solve("".join(board), side=0, depth=4)
        self.assertEqual(out["src"], 18)
        self.assertEqual(out["dst"], 9)
        self.assertEqual(out["captured"], 1)

    def test_mandatory_double_jump(self):
        # Black man at 25 (r6,c3) jumps Red at 21 (r5,c2) -> 16 (r4,c1) -> jumps Red at 13 (r3,c2) -> 9 (r2,c3)
        board = ["."] * 32
        board[25] = "b"
        board[21] = "r"
        board[13] = "r"
        board[0] = "r"
        out = solve("".join(board), side=0, depth=4)
        self.assertEqual(out["src"], 25)
        self.assertEqual(out["dst"], 9)
        self.assertEqual(out["captured"], 2)

    def test_king_promotion_on_back_rank(self):
        # Black man at sq 5 (row 1, col 2) steps to sq 0 (row 0, col 1) -> promotes
        board = ["."] * 32
        board[5] = "b"
        board[12] = "r"
        out = solve("".join(board), side=0, depth=4)
        self.assertEqual(out["src"], 5)
        self.assertEqual(out["dst"], 0)
        self.assertTrue(out["promotes"])

    def test_king_backward_move(self):
        # Black king at sq 0 (r0,c1) can step backward to sq 4 or 5
        board = ["."] * 32
        board[0] = "B"
        board[31] = "r"
        out = solve("".join(board), side=0, depth=2)
        self.assertEqual(out["src"], 0)
        self.assertIn(out["dst"], (4, 5))

    def test_mate_in_1_stops_depth_1(self):
        # Black man at sq 18 jumps sole Red man at sq 14 -> 9 to win immediately
        board = ["."] * 32
        board[18] = "b"
        board[14] = "r"
        out = solve("".join(board), side=0, depth=6)
        self.assertEqual(out["depth"], 1)
        self.assertGreaterEqual(out["score"], 99000)

    def test_perft_known_counts(self):
        res = subprocess.run([EXE, "--perft", "7"], capture_output=True, text=True, check=True)
        data = json.loads(res.stdout)
        counts = [r["nodes"] for r in data["results"]]
        self.assertEqual(counts, [7, 49, 302, 1469, 7361, 36768, 179740])

    def test_cpp_js_parity(self):
        node = shutil.which("node")
        if not node:
            self.skipTest("Node.js not available on PATH")

        cpp_res = subprocess.run([EXE, "--bench"], capture_output=True, text=True, check=True)
        cpp_data = json.loads(cpp_res.stdout)

        js_script = r"""
import { searchFixed } from './visualizer/engine/checkers.js';

function parseBoard(str, side) {
  let bp = 0, rp = 0, kings = 0;
  for (let i = 0; i < 32 && i < str.length; i++) {
    const m = (1 << i) >>> 0;
    const ch = str[i];
    if (ch === 'b') bp = (bp | m) >>> 0;
    else if (ch === 'B') { bp = (bp | m) >>> 0; kings = (kings | m) >>> 0; }
    else if (ch === 'r') rp = (rp | m) >>> 0;
    else if (ch === 'R') { rp = (rp | m) >>> 0; kings = (kings | m) >>> 0; }
  }
  return { bp, rp, kings, side };
}

const cases = [
  { case: 'opening_d8', board: 'rrrrrrrrrrrr........bbbbbbbbbbbb', side: 0, depth: 8 },
  { case: 'midgame_d9', board: '.rr.r.r.r..b..r..b..b.b..b.b.b..', side: 0, depth: 9 },
  { case: 'endgame_d12', board: '....R.......B....r......b.......', side: 0, depth: 12 },
];

const results = cases.map(c => {
  const b = parseBoard(c.board, c.side);
  const pvs = searchFixed(b.bp, b.rp, b.kings, b.side, c.depth, { clearTT: true, usePvs: true, timeLimitMs: 0 });
  const ab = searchFixed(b.bp, b.rp, b.kings, b.side, c.depth, { clearTT: true, usePvs: false, timeLimitMs: 0 });
  return {
    case: c.case,
    depth: pvs.depth,
    nodes: pvs.nodes,
    qnodes: pvs.qnodes,
    tt_probes: pvs.ttProbes,
    tt_order_hits: pvs.ttOrderHits,
    tt_hits: pvs.ttHits,
    tt_cutoffs: pvs.ttCutoffs,
    tt_occupied: pvs.tt.occupied,
    cutoffs: pvs.cutoffs,
    pvs_researches: pvs.pvsResearches,
    score: pvs.score,
    ab_nodes: ab.nodes,
    ab_score: ab.score,
  };
});
console.log(JSON.stringify(results));
"""
        js_res = subprocess.run(
            [node, "--input-type=module", "-e", js_script],
            cwd=ROOT,
            capture_output=True,
            text=True,
            check=True,
        )
        js_rows = {r["case"]: r for r in json.loads(js_res.stdout.strip())}

        fields = (
            "depth",
            "nodes",
            "qnodes",
            "tt_probes",
            "tt_order_hits",
            "tt_hits",
            "tt_cutoffs",
            "tt_occupied",
            "cutoffs",
            "pvs_researches",
            "score",
            "ab_nodes",
            "ab_score",
        )
        for cpp_row in cpp_data["results"]:
            name = cpp_row["case"]
            self.assertIn(name, js_rows)
            js_row = js_rows[name]
            for f in fields:
                self.assertEqual(
                    js_row[f],
                    cpp_row[f],
                    f"{name} mismatch on {f}: JS={js_row[f]} vs C++={cpp_row[f]}",
                )

    def test_bench_pvs_ab_score_parity(self):
        res = subprocess.run([EXE, "--bench"], capture_output=True, text=True, check=True)
        data = json.loads(res.stdout)
        for row in data["results"]:
            self.assertEqual(row["score"], row["ab_score"])
            self.assertGreater(row["tt_probes"], 0)

    def test_opening_depth_8_speed(self):
        out = solve("rrrrrrrrrrrr........bbbbbbbbbbbb", side=0, depth=8, time_ms=3000)
        self.assertEqual(out["depth"], 8)
        self.assertGreater(out["nps"], 1000000)


if __name__ == "__main__":
    unittest.main(verbosity=2)
