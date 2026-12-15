"""Real-house photo accuracy benchmark runner (Mode A: with_reference, Mode B: assumed_door)."""
from __future__ import annotations

import csv
import sys
from datetime import datetime, timezone
from pathlib import Path

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.services.analysis.photo import ScaleReference, analyze_photo  # noqa: E402

IMAGE_EXTS = {".jpg", ".jpeg", ".png"}


def _safe_ape(pred: float | None, truth: float) -> float | None:
    if pred is None or truth <= 0:
        return None
    return round(abs(pred - truth) / truth * 100.0, 2)


def _count_precision_recall(pairs: list[tuple[int, int]]) -> tuple[float, float]:
    """Compute count-level precision and recall from (predicted, true) pairs."""
    tp = sum(min(pred, truth) for pred, truth in pairs)
    pred_total = sum(pred for pred, _ in pairs)
    true_total = sum(truth for _, truth in pairs)
    precision = 100.0 if (pred_total == 0 and true_total == 0) else (round(tp / pred_total * 100.0, 1) if pred_total > 0 else 0.0)
    recall = 100.0 if (true_total == 0 and pred_total == 0) else (round(tp / true_total * 100.0, 1) if true_total > 0 else 0.0)
    return precision, recall


def _classify_warnings(raw_warnings: list[str]) -> dict[str, bool]:
    joined = " | ".join(raw_warnings).lower()
    tilt = any(k in joined for k in ("angled", "tilt", "perspective", "foreshorten"))
    occlusion = any(k in joined for k in ("occlusion", "vegetation", "tree", "foreground gate"))
    blur = any(k in joined for k in ("blur", "sharpness"))
    return {"tilt": tilt, "occlusion": occlusion, "blur": blur, "any": bool(tilt or occlusion or blur)}


def _evaluate_photo_mode(
    photo_path: Path,
    truth: dict,
    *,
    mode: str,
) -> dict:
    """Run analyze_photo under `with_reference` or `assumed_door` and compute per-photo metrics."""
    true_w = float(truth["true_width_m"])
    true_h = float(truth["true_height_m"])
    true_floors = int(truth["floors"])
    true_windows = int(truth["windows"])
    true_doors = int(truth["doors"])

    ref = ScaleReference(kind="facade_width", value_m=true_w, source="user") if mode == "with_reference" else None
    res = analyze_photo(photo_path, facade="front", scale_reference=ref)
    findings = res.get("findings") or {}
    dims = res.get("dimensions") or findings.get("dimensions") or {}
    openings = findings.get("openings") or []

    pred_w = dims.get("width_m")
    pred_h = dims.get("height_m")
    pred_floors = int((findings.get("floor_count") or {}).get("value") or dims.get("floors") or 0)
    pred_windows = sum(1 for o in openings if o.get("type") == "window")
    pred_doors = sum(1 for o in openings if o.get("type") == "door")
    all_warnings = [*(res.get("warnings") or []), *(findings.get("quality_warnings") or [])]
    wflags = _classify_warnings(all_warnings)

    return {
        "photo_file": photo_path.name,
        "mode": mode,
        "true_width_m": round(true_w, 2),
        "pred_width_m": pred_w if pred_w is not None else "",
        "width_ape_pct": _safe_ape(pred_w, true_w),
        "true_height_m": round(true_h, 2),
        "pred_height_m": pred_h if pred_h is not None else "",
        "height_ape_pct": _safe_ape(pred_h, true_h),
        "true_floors": true_floors,
        "pred_floors": pred_floors,
        "floors_match": int(pred_floors == true_floors),
        "true_windows": true_windows,
        "pred_windows": pred_windows,
        "true_doors": true_doors,
        "pred_doors": pred_doors,
        "scale_source": dims.get("scale_source") or "uncalibrated",
        "confidence": dims.get("confidence", findings.get("confidence_score", 0.0)),
        "error_hint_percent": dims.get("error_hint_percent", ""),
        "tilt_warning": int(wflags["tilt"]),
        "occlusion_warning": int(wflags["occlusion"]),
        "blur_warning": int(wflags["blur"]),
        "warnings": " ; ".join(dict.fromkeys(all_warnings)),
        "notes": truth.get("notes", ""),
    }


def _aggregate_mode(rows: list[dict]) -> dict:
    w_apes = [r["width_ape_pct"] for r in rows if r["width_ape_pct"] is not None]
    h_apes = [r["height_ape_pct"] for r in rows if r["height_ape_pct"] is not None]
    n = len(rows)
    floors_pct = round(sum(r["floors_match"] for r in rows) / max(1, n) * 100.0, 1)
    win_p, win_r = _count_precision_recall([(int(r["pred_windows"]), int(r["true_windows"])) for r in rows])
    door_p, door_r = _count_precision_recall([(int(r["pred_doors"]), int(r["true_doors"])) for r in rows])
    return {
        "count": n,
        "width_mape_pct": round(sum(w_apes) / len(w_apes), 2) if w_apes else None,
        "height_mape_pct": round(sum(h_apes) / len(h_apes), 2) if h_apes else None,
        "floors_exact_match_pct": floors_pct,
        "window_precision_pct": win_p,
        "window_recall_pct": win_r,
        "door_precision_pct": door_p,
        "door_recall_pct": door_r,
    }


def run_benchmark(benchmark_dir: Path | None = None) -> dict:
    """Evaluate all photos in `benchmark_dir/ground_truth.csv`, write CSV report, and print summary."""
    bdir = Path(benchmark_dir) if benchmark_dir is not None else Path(__file__).resolve().parent
    photos_dir = bdir / "photos"
    reports_dir = bdir / "reports"
    gt_path = bdir / "ground_truth.csv"

    image_files = [p for p in photos_dir.iterdir() if p.is_file() and p.suffix.lower() in IMAGE_EXTS] if photos_dir.exists() else []
    rows_gt: list[dict] = []
    if gt_path.exists():
        with gt_path.open("r", encoding="utf-8", newline="") as fh:
            for row in csv.DictReader(fh):
                if (row.get("photo_file") or "").strip():
                    rows_gt.append(row)

    if not image_files or not rows_gt:
        print(
            "No benchmark photos or ground_truth.csv data rows found.\n"
            f"Add .jpg/.png front-facade photos to {photos_dir}\n"
            f"and record measurements in {gt_path}, then re-run run_benchmark.py."
        )
        return {"status": "empty", "photos_evaluated": 0, "report_path": None, "modes": {}, "warning_counts": {}}

    all_results: list[dict] = []
    warning_counts = {"tilt": 0, "occlusion": 0, "blur": 0, "any": 0}
    evaluated_photos = 0

    for row in rows_gt:
        fname = row["photo_file"].strip()
        p_path = photos_dir / fname
        if not p_path.exists():
            print(f"Skipping missing photo referenced in ground_truth.csv: {fname}")
            continue
        evaluated_photos += 1
        res_a = _evaluate_photo_mode(p_path, row, mode="with_reference")
        res_b = _evaluate_photo_mode(p_path, row, mode="assumed_door")
        all_results.extend([res_a, res_b])
        if res_a["tilt_warning"] or res_b["tilt_warning"]:
            warning_counts["tilt"] += 1
        if res_a["occlusion_warning"] or res_b["occlusion_warning"]:
            warning_counts["occlusion"] += 1
        if res_a["blur_warning"] or res_b["blur_warning"]:
            warning_counts["blur"] += 1
        if res_a["tilt_warning"] or res_a["occlusion_warning"] or res_a["blur_warning"]:
            warning_counts["any"] += 1

    if evaluated_photos == 0:
        print("ground_truth.csv rows did not match any files inside photos/. Add matching photos and re-run.")
        return {"status": "empty", "photos_evaluated": 0, "report_path": None, "modes": {}, "warning_counts": {}}

    reports_dir.mkdir(parents=True, exist_ok=True)
    ts = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S")
    report_path = reports_dir / f"{ts}.csv"
    fieldnames = list(all_results[0].keys())
    with report_path.open("w", encoding="utf-8", newline="") as fh:
        writer = csv.DictWriter(fh, fieldnames=fieldnames)
        writer.writeheader()
        for r in all_results:
            writer.writerow({k: ("" if v is None else v) for k, v in r.items()})

    modes_summary = {
        "with_reference": _aggregate_mode([r for r in all_results if r["mode"] == "with_reference"]),
        "assumed_door": _aggregate_mode([r for r in all_results if r["mode"] == "assumed_door"]),
    }

    print(f"\nPhoto Accuracy Benchmark Summary ({evaluated_photos} photo(s))")
    print("=" * 92)
    print(f"{'Mode':<16} {'Width MAPE':>11} {'Height MAPE':>12} {'Floors Exact':>13} {'Win P/R':>13} {'Door P/R':>13}")
    print("-" * 92)
    for m_name in ("with_reference", "assumed_door"):
        ms = modes_summary[m_name]
        w_txt = f"{ms['width_mape_pct']:.2f}%" if ms["width_mape_pct"] is not None else "n/a"
        h_txt = f"{ms['height_mape_pct']:.2f}%" if ms["height_mape_pct"] is not None else "n/a"
        f_txt = f"{ms['floors_exact_match_pct']:.1f}%"
        wp_txt = f"{ms['window_precision_pct']:.0f}%/{ms['window_recall_pct']:.0f}%"
        dp_txt = f"{ms['door_precision_pct']:.0f}%/{ms['door_recall_pct']:.0f}%"
        print(f"{m_name:<16} {w_txt:>11} {h_txt:>12} {f_txt:>13} {wp_txt:>13} {dp_txt:>13}")
    print("-" * 92)
    print(
        f"Warnings triggered -> tilt: {warning_counts['tilt']}, "
        f"occlusion: {warning_counts['occlusion']}, blur: {warning_counts['blur']}, "
        f"any: {warning_counts['any']}/{evaluated_photos}"
    )
    print(f"CSV report written: {report_path}\n")

    return {
        "status": "ok",
        "photos_evaluated": evaluated_photos,
        "report_path": report_path,
        "modes": modes_summary,
        "warning_counts": warning_counts,
    }


if __name__ == "__main__":
    summary = run_benchmark()
    sys.exit(0)
