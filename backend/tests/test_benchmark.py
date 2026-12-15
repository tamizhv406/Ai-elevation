"""Tests for the photo accuracy benchmark harness using generated synthetic facades."""
from __future__ import annotations

import csv
from pathlib import Path

import cv2
import numpy as np

from benchmark.run_benchmark import run_benchmark


def _draw_synthetic_house(
    path: Path,
    *,
    floors: int = 2,
    windows_per_floor: int = 2,
    with_door: bool = True,
    with_tilt: bool = False,
) -> None:
    h, w = 640, 800
    img = np.full((h, w, 3), (235, 228, 215), dtype=np.uint8)
    fx0, fy0, fx1, fy1 = 130, 80, 670, 560
    cv2.rectangle(img, (fx0, fy0), (fx1, fy1), (204, 198, 188), -1)
    cv2.rectangle(img, (fx0, fy0), (fx1, fy1), (45, 45, 50), 3)

    if floors >= 2:
        # Upper floor windows
        xs_up = [200, 480] if windows_per_floor >= 2 else [340]
        for wx in xs_up:
            cv2.rectangle(img, (wx, 145), (wx + 110, 235), (42, 52, 62), -1)
            cv2.rectangle(img, (wx, 145), (wx + 110, 235), (20, 20, 25), 2)

    # Ground floor window(s) + door
    cv2.rectangle(img, (200, 360), (310, 450), (42, 52, 62), -1)
    cv2.rectangle(img, (200, 360), (310, 450), (20, 20, 25), 2)
    if with_door:
        cv2.rectangle(img, (485, 425), (550, 545), (55, 42, 35), -1)
        cv2.rectangle(img, (485, 425), (550, 545), (20, 18, 16), 2)

    if with_tilt:
        src = np.array([[fx0, fy0], [fx1, fy0], [fx1, fy1], [fx0, fy1]], dtype=np.float32)
        dst = np.array([[fx0 + 48, fy0 + 18], [fx1 - 48, fy0 + 18], [fx1 + 6, fy1], [fx0 - 6, fy1]], dtype=np.float32)
        img = cv2.warpPerspective(img, cv2.getPerspectiveTransform(src, dst), (w, h), borderValue=(235, 228, 215))

    cv2.imencode(".png", img)[1].tofile(str(path))


def test_benchmark_empty_folder_exits_cleanly(tmp_path: Path, capsys):
    (tmp_path / "photos").mkdir()
    (tmp_path / "reports").mkdir()
    (tmp_path / "ground_truth.csv").write_text(
        "photo_file,true_width_m,true_height_m,floors,windows,doors,notes\n",
        encoding="utf-8",
    )
    out = run_benchmark(benchmark_dir=tmp_path)
    assert out["status"] == "empty"
    assert out["photos_evaluated"] == 0
    assert out["report_path"] is None
    stdout = capsys.readouterr().out
    assert "No benchmark photos" in stdout


def test_benchmark_runs_both_modes_and_writes_csv_on_synthetic_facades(tmp_path: Path, capsys):
    photos_dir = tmp_path / "photos"
    photos_dir.mkdir()
    _draw_synthetic_house(photos_dir / "villa_a.png", floors=2, windows_per_floor=2, with_door=True, with_tilt=False)
    _draw_synthetic_house(photos_dir / "villa_b.png", floors=2, windows_per_floor=2, with_door=True, with_tilt=True)

    with (tmp_path / "ground_truth.csv").open("w", encoding="utf-8", newline="") as fh:
        w = csv.writer(fh)
        w.writerow(["photo_file", "true_width_m", "true_height_m", "floors", "windows", "doors", "notes"])
        w.writerow(["villa_a.png", "10.0", "8.9", "2", "3", "1", "synthetic frontal"])
        w.writerow(["villa_b.png", "10.0", "8.9", "2", "3", "1", "synthetic tilted"])

    out = run_benchmark(benchmark_dir=tmp_path)
    assert out["status"] == "ok"
    assert out["photos_evaluated"] == 2
    report_path = out["report_path"]
    assert report_path is not None and report_path.exists()

    with report_path.open("r", encoding="utf-8", newline="") as fh:
        rows = list(csv.DictReader(fh))
    assert len(rows) == 4  # 2 photos * 2 modes
    assert {r["mode"] for r in rows} == {"with_reference", "assumed_door"}
    assert out["modes"]["with_reference"]["width_mape_pct"] == 0.0
    assert out["modes"]["assumed_door"]["count"] == 2
    assert out["warning_counts"]["tilt"] >= 1

    stdout = capsys.readouterr().out
    assert "Photo Accuracy Benchmark Summary" in stdout
    assert "with_reference" in stdout
    assert "assumed_door" in stdout
