"""Tests for the two-mode photo accuracy benchmark harness and local public-dataset importer."""
from __future__ import annotations

import csv
from pathlib import Path

import cv2
import numpy as np

from benchmark.import_public_dataset import import_public_dataset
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
        xs_up = [200, 480] if windows_per_floor >= 2 else [340]
        for wx in xs_up:
            cv2.rectangle(img, (wx, 145), (wx + 110, 235), (42, 52, 62), -1)
            cv2.rectangle(img, (wx, 145), (wx + 110, 235), (20, 20, 25), 2)

    cv2.rectangle(img, (200, 360), (310, 450), (42, 52, 62), -1)
    cv2.rectangle(img, (200, 360), (310, 450), (20, 20, 25), 2)
    if with_door:
        cv2.rectangle(img, (485, 425), (550, 545), (55, 42, 35), -1)
        cv2.rectangle(img, (485, 425), (550, 545), (20, 18, 16), 2)

    if with_tilt:
        src = np.array([[fx0, fy0], [fx1, fy0], [fx1, fy1], [fx0, fy1]], dtype=np.float32)
        dst = np.array([[fx0 + 48, fy0 + 18], [fx1 - 48, fy0 + 18], [fx1 + 6, fy1], [fx0 - 6, fy1]], dtype=np.float32)
        img = cv2.warpPerspective(img, cv2.getPerspectiveTransform(src, dst), (w, h), borderValue=(235, 228, 215))

    ext = ".jpg" if path.suffix.lower() in (".jpg", ".jpeg") else ".png"
    cv2.imencode(ext, img)[1].tofile(str(path))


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


def test_benchmark_counts_mode_separates_groups_and_omits_metric_errors(tmp_path: Path, capsys):
    photos_dir = tmp_path / "photos"
    photos_dir.mkdir()
    _draw_synthetic_house(photos_dir / "cmp_sample.jpg", floors=2, windows_per_floor=2, with_door=True)
    _draw_synthetic_house(photos_dir / "own_house.png", floors=2, windows_per_floor=2, with_door=True)

    with (tmp_path / "ground_truth.csv").open("w", encoding="utf-8", newline="") as fh:
        w = csv.writer(fh)
        w.writerow(["photo_file", "true_width_m", "true_height_m", "floors", "windows", "doors", "notes"])
        # Empty width/height/floors, empty doors empty-check -> public dataset
        w.writerow(["cmp_sample.jpg", "", "", "", "3", "", "public_dataset"])
        # Own house with floors and doors
        w.writerow(["own_house.png", "10.0", "8.9", "2", "3", "1", "personal sunny"])

    out = run_benchmark(benchmark_dir=tmp_path, eval_mode="counts")
    assert out["status"] == "ok"
    assert out["eval_mode"] == "counts"
    assert out["photos_evaluated"] == 2
    assert set(out["groups"].keys()) == {"public_dataset", "own_houses"}
    assert out["groups"]["public_dataset"]["count"] == 1
    assert out["groups"]["public_dataset"]["door_precision_pct"] is None
    assert out["groups"]["own_houses"]["count"] == 1
    assert out["groups"]["own_houses"]["door_precision_pct"] is not None

    with out["report_path"].open("r", encoding="utf-8", newline="") as fh:
        csv_rows = list(csv.DictReader(fh))
    assert len(csv_rows) == 2
    assert "width_ape_pct" not in csv_rows[0]
    assert "height_ape_pct" not in csv_rows[0]

    stdout = capsys.readouterr().out
    assert "[Public Dataset]" in stdout
    assert "[Own Measured Houses]" in stdout
    assert "Width MAPE" not in stdout
    assert "Height MAPE" not in stdout


def test_benchmark_metric_mode_skips_rows_without_metric_dimensions(tmp_path: Path, capsys):
    photos_dir = tmp_path / "photos"
    photos_dir.mkdir()
    _draw_synthetic_house(photos_dir / "public_only.jpg", floors=2, windows_per_floor=2, with_door=True)
    _draw_synthetic_house(photos_dir / "measured_house.png", floors=2, windows_per_floor=2, with_door=True)

    with (tmp_path / "ground_truth.csv").open("w", encoding="utf-8", newline="") as fh:
        w = csv.writer(fh)
        w.writerow(["photo_file", "true_width_m", "true_height_m", "floors", "windows", "doors", "notes"])
        w.writerow(["public_only.jpg", "", "", "", "3", "1", "public_dataset"])
        w.writerow(["measured_house.png", "10.0", "8.9", "2", "3", "1", "measured house"])

    out = run_benchmark(benchmark_dir=tmp_path, eval_mode="metric")
    assert out["status"] == "ok"
    assert out["photos_evaluated"] == 1
    assert out["skipped_rows"] == 1
    assert list(out["groups"].keys()) == ["own_houses"]

    stdout = capsys.readouterr().out
    assert "Skipped 1 row(s) missing true_width_m / true_height_m" in stdout
    assert "[Own Measured Houses]" in stdout
    assert "[Public Dataset]" not in stdout


def test_import_public_dataset_reads_local_cmp_xml_and_png(tmp_path: Path):
    ds_dir = tmp_path / "cmp_local"
    ds_dir.mkdir()
    bdir = tmp_path / "benchmark"
    (bdir / "photos").mkdir(parents=True)

    # Sample 1: CMP XML annotation (2 windows, 1 door)
    _draw_synthetic_house(ds_dir / "cmp_001.jpg", floors=2, windows_per_floor=1, with_door=True)
    (ds_dir / "cmp_001.xml").write_text(
        """<annotation>
          <object><labelname>facade</labelname></object>
          <object><labelname>window</labelname></object>
          <object><labelname>window</labelname></object>
          <object><labelname>door</labelname></object>
        </annotation>""",
        encoding="utf-8",
    )

    # Sample 2: CMP 1-based indexed label PNG (6 = window x2, 7 = door x1)
    _draw_synthetic_house(ds_dir / "cmp_002.jpg", floors=1, windows_per_floor=1, with_door=True)
    label_img = np.full((120, 160), 2, dtype=np.uint8)  # 2 = facade
    label_img[10:30, 20:45] = 6  # window 1
    label_img[10:30, 90:115] = 6  # window 2
    label_img[60:110, 65:95] = 7  # door 1
    cv2.imencode(".png", label_img)[1].tofile(str(ds_dir / "cmp_002.png"))

    res = import_public_dataset(ds_dir, benchmark_dir=bdir)
    assert res["imported"] == 2
    assert res["xml_count"] == 1
    assert res["png_count"] == 1
    assert (bdir / "photos" / "cmp_001.jpg").exists()
    assert (bdir / "photos" / "cmp_002.jpg").exists()

    with res["ground_truth_csv"].open("r", encoding="utf-8", newline="") as fh:
        rows = {r["photo_file"]: r for r in csv.DictReader(fh)}
    assert rows["cmp_001.jpg"]["true_width_m"] == ""
    assert rows["cmp_001.jpg"]["true_height_m"] == ""
    assert rows["cmp_001.jpg"]["floors"] == ""
    assert rows["cmp_001.jpg"]["windows"] == "2"
    assert rows["cmp_001.jpg"]["doors"] == "1"
    assert rows["cmp_001.jpg"]["notes"] == "public_dataset"

    assert rows["cmp_002.jpg"]["windows"] == "2"
    assert rows["cmp_002.jpg"]["doors"] == "1"
    assert rows["cmp_002.jpg"]["floors"] == ""
    assert rows["cmp_002.jpg"]["notes"] == "public_dataset"


def test_import_public_dataset_handles_nested_base_and_rootless_cmp_xml(tmp_path: Path):
    """Matches the real CMP_facade_DB_base layout: `<root>/base/*.jpg` + rootless `<object>` XML fragments."""
    ds_dir = tmp_path / "cmp_extracted"
    nested = ds_dir / "base"
    nested.mkdir(parents=True)
    bdir = tmp_path / "benchmark"
    (bdir / "photos").mkdir(parents=True)

    _draw_synthetic_house(nested / "cmp_b0001.jpg", floors=2, windows_per_floor=2, with_door=True)
    (nested / "cmp_b0001.xml").write_text(
        "<object>\n<label>\n2\n</label>\n<labelname>\nfacade\n</labelname>\n</object>\n"
        "<object>\n<label>\n3\n</label>\n<labelname>\nwindow\n</labelname>\n</object>\n"
        "<object>\n<label>\n3\n</label>\n<labelname>\nwindow\n</labelname>\n</object>\n"
        "<object>\n<label>\n3\n</label>\n<labelname>\nwindow\n</labelname>\n</object>\n"
        "<object>\n<label>\n4\n</label>\n<labelname>\ndoor\n</labelname>\n</object>\n",
        encoding="utf-8",
    )
    # Companion colormap PNG should be ignored once XML matched
    cv2.imencode(".png", np.full((64, 64, 3), 85, dtype=np.uint8))[1].tofile(str(nested / "cmp_b0001.png"))

    res = import_public_dataset(ds_dir, benchmark_dir=bdir)
    assert res["imported"] == 1
    assert res["xml_count"] == 1
    assert res["png_count"] == 0
    assert (bdir / "photos" / "cmp_b0001.jpg").exists()

    with res["ground_truth_csv"].open("r", encoding="utf-8", newline="") as fh:
        rows = {r["photo_file"]: r for r in csv.DictReader(fh)}
    row = rows["cmp_b0001.jpg"]
    assert row["windows"] == "3"
    assert row["doors"] == "1"
    assert row["true_width_m"] == ""
    assert row["true_height_m"] == ""
    assert row["floors"] == ""
    assert row["notes"] == "public_dataset"
