"""Two-mode photo accuracy benchmark runner (`metric` vs `counts`).

- `--mode metric` (default): Evaluates width/height MAPE under `with_reference` and
  `assumed_door`, plus floors and window/door detection. Skips rows missing
  positive `true_width_m` or `true_height_m`.
- `--mode counts`: Evaluates window/door detection precision & recall and floors
  exact-match % only. Allows empty `true_width_m` / `true_height_m` and never
  computes or prints width or height error.

Results for `notes == "public_dataset"` and user-measured houses (`notes != "public_dataset"`)
are always reported in separate summary tables and never mixed in averages.
"""
from __future__ import annotations

import argparse
import csv
import sys
from datetime import datetime, timezone
from pathlib import Path

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.services.analysis.photo import ScaleReference, analyze_photo  # noqa: E402

IMAGE_EXTS = {".jpg", ".jpeg", ".png"}


def _parse_pos_float(raw: str | None) -> float | None:
    text = (raw or "").strip()
    if not text:
        return None
    try:
        val = float(text)
    except ValueError:
        return None
    return val if val > 0.0 else None


def _parse_nonneg_int(raw: str | None) -> int | None:
    text = (raw or "").strip()
    if not text:
        return None
    try:
        val = int(float(text))
    except ValueError:
        return None
    return val if val >= 0 else None


def _is_public_dataset(notes: str | None) -> bool:
    return (notes or "").strip().lower() == "public_dataset"


def _safe_ape(pred: float | None, truth: float) -> float | None:
    if pred is None or truth <= 0:
        return None
    return round(abs(pred - truth) / truth * 100.0, 2)


def _count_precision_recall(pairs: list[tuple[int, int]]) -> tuple[float | None, float | None]:
    """Compute count-level precision and recall from (predicted, true) pairs."""
    if not pairs:
        return None, None
    tp = sum(min(pred, truth) for pred, truth in pairs)
    pred_total = sum(pred for pred, _ in pairs)
    true_total = sum(truth for _, truth in pairs)
    precision = (
        100.0
        if (pred_total == 0 and true_total == 0)
        else (round(tp / pred_total * 100.0, 1) if pred_total > 0 else 0.0)
    )
    recall = (
        100.0
        if (true_total == 0 and pred_total == 0)
        else (round(tp / true_total * 100.0, 1) if true_total > 0 else 0.0)
    )
    return precision, recall


def _classify_warnings(raw_warnings: list[str]) -> dict[str, bool]:
    joined = " | ".join(raw_warnings).lower()
    tilt = any(k in joined for k in ("angled", "tilt", "perspective", "foreshorten"))
    occlusion = any(k in joined for k in ("occlusion", "vegetation", "tree", "foreground gate"))
    blur = any(k in joined for k in ("blur", "sharpness"))
    return {"tilt": tilt, "occlusion": occlusion, "blur": blur, "any": bool(tilt or occlusion or blur)}


def _evaluate_photo_metric(photo_path: Path, truth: dict, *, scale_mode: str) -> dict:
    true_w = float(truth["true_width_m"])
    true_h = float(truth["true_height_m"])
    true_floors = _parse_nonneg_int(truth.get("floors"))
    true_windows = _parse_nonneg_int(truth.get("windows"))
    true_doors = _parse_nonneg_int(truth.get("doors"))

    ref = ScaleReference(kind="facade_width", value_m=true_w, source="user") if scale_mode == "with_reference" else None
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
        "dataset_group": "public_dataset" if _is_public_dataset(truth.get("notes")) else "own_houses",
        "mode": scale_mode,
        "true_width_m": round(true_w, 2),
        "pred_width_m": pred_w if pred_w is not None else "",
        "width_ape_pct": _safe_ape(pred_w, true_w),
        "true_height_m": round(true_h, 2),
        "pred_height_m": pred_h if pred_h is not None else "",
        "height_ape_pct": _safe_ape(pred_h, true_h),
        "true_floors": true_floors if true_floors is not None else "",
        "pred_floors": pred_floors,
        "floors_match": int(pred_floors == true_floors) if true_floors is not None else "",
        "true_windows": true_windows if true_windows is not None else "",
        "pred_windows": pred_windows,
        "true_doors": true_doors if true_doors is not None else "",
        "pred_doors": pred_doors,
        "scale_source": dims.get("scale_source") or "uncalibrated",
        "confidence": dims.get("confidence", findings.get("confidence_score", 0.0)),
        "error_hint_percent": dims.get("error_hint_percent", ""),
        "tilt_warning": int(wflags["tilt"]),
        "occlusion_warning": int(wflags["occlusion"]),
        "blur_warning": int(wflags["blur"]),
        "warnings": " ; ".join(dict.fromkeys(all_warnings)),
        "notes": (truth.get("notes") or "").strip(),
    }


def _evaluate_photo_counts(photo_path: Path, truth: dict) -> dict:
    """Evaluate window, door, floor detection and quality warnings only (no width/height error)."""
    true_floors = _parse_nonneg_int(truth.get("floors"))
    true_windows = _parse_nonneg_int(truth.get("windows"))
    true_doors = _parse_nonneg_int(truth.get("doors"))

    res = analyze_photo(photo_path, facade="front", scale_reference=None)
    findings = res.get("findings") or {}
    dims = res.get("dimensions") or findings.get("dimensions") or {}
    openings = findings.get("openings") or []

    pred_floors = int((findings.get("floor_count") or {}).get("value") or dims.get("floors") or 0)
    pred_windows = sum(1 for o in openings if o.get("type") == "window")
    pred_doors = sum(1 for o in openings if o.get("type") == "door")
    all_warnings = [*(res.get("warnings") or []), *(findings.get("quality_warnings") or [])]
    wflags = _classify_warnings(all_warnings)

    return {
        "photo_file": photo_path.name,
        "dataset_group": "public_dataset" if _is_public_dataset(truth.get("notes")) else "own_houses",
        "mode": "counts",
        "true_floors": true_floors if true_floors is not None else "",
        "pred_floors": pred_floors,
        "floors_match": int(pred_floors == true_floors) if true_floors is not None else "",
        "true_windows": true_windows if true_windows is not None else "",
        "pred_windows": pred_windows,
        "true_doors": true_doors if true_doors is not None else "",
        "pred_doors": pred_doors,
        "tilt_warning": int(wflags["tilt"]),
        "occlusion_warning": int(wflags["occlusion"]),
        "blur_warning": int(wflags["blur"]),
        "warnings": " ; ".join(dict.fromkeys(all_warnings)),
        "notes": (truth.get("notes") or "").strip(),
    }


def _aggregate_metric_rows(rows: list[dict]) -> dict:
    w_apes = [r["width_ape_pct"] for r in rows if r["width_ape_pct"] is not None]
    h_apes = [r["height_ape_pct"] for r in rows if r["height_ape_pct"] is not None]
    floor_rows = [r for r in rows if r["floors_match"] != ""]
    win_pairs = [(int(r["pred_windows"]), int(r["true_windows"])) for r in rows if r["true_windows"] != ""]
    door_pairs = [(int(r["pred_doors"]), int(r["true_doors"])) for r in rows if r["true_doors"] != ""]

    floors_pct = round(sum(int(r["floors_match"]) for r in floor_rows) / len(floor_rows) * 100.0, 1) if floor_rows else None
    win_p, win_r = _count_precision_recall(win_pairs)
    door_p, door_r = _count_precision_recall(door_pairs)
    return {
        "count": len(rows),
        "width_mape_pct": round(sum(w_apes) / len(w_apes), 2) if w_apes else None,
        "height_mape_pct": round(sum(h_apes) / len(h_apes), 2) if h_apes else None,
        "floors_exact_match_pct": floors_pct,
        "window_precision_pct": win_p,
        "window_recall_pct": win_r,
        "door_precision_pct": door_p,
        "door_recall_pct": door_r,
    }


def _aggregate_counts_rows(rows: list[dict]) -> dict:
    floor_rows = [r for r in rows if r["floors_match"] != ""]
    win_pairs = [(int(r["pred_windows"]), int(r["true_windows"])) for r in rows if r["true_windows"] != ""]
    door_pairs = [(int(r["pred_doors"]), int(r["true_doors"])) for r in rows if r["true_doors"] != ""]
    floors_pct = round(sum(int(r["floors_match"]) for r in floor_rows) / len(floor_rows) * 100.0, 1) if floor_rows else None
    win_p, win_r = _count_precision_recall(win_pairs)
    door_p, door_r = _count_precision_recall(door_pairs)
    return {
        "count": len(rows),
        "floors_exact_match_pct": floors_pct,
        "floors_labeled_count": len(floor_rows),
        "window_precision_pct": win_p,
        "window_recall_pct": win_r,
        "door_precision_pct": door_p,
        "door_recall_pct": door_r,
        "door_labeled_count": len(door_pairs),
        "warning_counts": {
            "tilt": sum(int(r["tilt_warning"]) for r in rows),
            "occlusion": sum(int(r["occlusion_warning"]) for r in rows),
            "blur": sum(int(r["blur_warning"]) for r in rows),
            "any": sum(1 for r in rows if r["tilt_warning"] or r["occlusion_warning"] or r["blur_warning"]),
        },
    }


def _fmt_pr(p: float | None, r: float | None) -> str:
    if p is None or r is None:
        return "n/a"
    return f"{p:.0f}%/{r:.0f}%"


def _print_metric_table(title: str, group_rows: list[dict]) -> dict:
    modes_summary = {
        "with_reference": _aggregate_metric_rows([r for r in group_rows if r["mode"] == "with_reference"]),
        "assumed_door": _aggregate_metric_rows([r for r in group_rows if r["mode"] == "assumed_door"]),
    }
    photo_count = modes_summary["with_reference"]["count"]
    print(f"\n[{title}] ({photo_count} photo(s))")
    print("=" * 92)
    print(f"{'Mode':<16} {'Width MAPE':>11} {'Height MAPE':>12} {'Floors Exact':>13} {'Win P/R':>13} {'Door P/R':>13}")
    print("-" * 92)
    for m_name in ("with_reference", "assumed_door"):
        ms = modes_summary[m_name]
        w_txt = f"{ms['width_mape_pct']:.2f}%" if ms["width_mape_pct"] is not None else "n/a"
        h_txt = f"{ms['height_mape_pct']:.2f}%" if ms["height_mape_pct"] is not None else "n/a"
        f_txt = f"{ms['floors_exact_match_pct']:.1f}%" if ms["floors_exact_match_pct"] is not None else "n/a"
        wp_txt = _fmt_pr(ms["window_precision_pct"], ms["window_recall_pct"])
        dp_txt = _fmt_pr(ms["door_precision_pct"], ms["door_recall_pct"])
        print(f"{m_name:<16} {w_txt:>11} {h_txt:>12} {f_txt:>13} {wp_txt:>13} {dp_txt:>13}")
    print("-" * 92)
    return modes_summary


def _print_counts_table(title: str, group_rows: list[dict]) -> dict:
    summary = _aggregate_counts_rows(group_rows)
    n = summary["count"]
    f_txt = f"{summary['floors_exact_match_pct']:.1f}% ({summary['floors_labeled_count']})" if summary["floors_exact_match_pct"] is not None else "n/a"
    wp_txt = _fmt_pr(summary["window_precision_pct"], summary["window_recall_pct"])
    dp_txt = _fmt_pr(summary["door_precision_pct"], summary["door_recall_pct"])
    wc = summary["warning_counts"]
    print(f"\n[{title}] ({n} photo(s))")
    print("=" * 78)
    print(f"{'Photos':<10} {'Win P/R':>14} {'Door P/R':>14} {'Floors Exact':>16} {'Warnings (T/O/B)':>20}")
    print("-" * 78)
    w_txt = f"{wc['tilt']}/{wc['occlusion']}/{wc['blur']} (any {wc['any']})"
    print(f"{n:<10} {wp_txt:>14} {dp_txt:>14} {f_txt:>16} {w_txt:>20}")
    print("-" * 78)
    return summary


def run_benchmark(benchmark_dir: Path | None = None, *, eval_mode: str = "metric") -> dict:
    """Evaluate benchmark photos under `eval_mode` (`metric` or `counts`), write CSV report, and print summary."""
    if eval_mode not in ("metric", "counts"):
        raise ValueError(f"Unsupported eval_mode: {eval_mode!r}")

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
        return {
            "status": "empty",
            "eval_mode": eval_mode,
            "photos_evaluated": 0,
            "skipped_rows": 0,
            "report_path": None,
            "modes": {},
            "groups": {},
            "warning_counts": {},
        }

    all_results: list[dict] = []
    warning_counts = {"tilt": 0, "occlusion": 0, "blur": 0, "any": 0}
    evaluated_photos = 0
    skipped_missing_photo = 0
    skipped_unmeasured = 0

    for row in rows_gt:
        fname = row["photo_file"].strip()
        p_path = photos_dir / fname
        if not p_path.exists():
            print(f"Skipping missing photo referenced in ground_truth.csv: {fname}")
            skipped_missing_photo += 1
            continue

        if eval_mode == "metric":
            true_w = _parse_pos_float(row.get("true_width_m"))
            true_h = _parse_pos_float(row.get("true_height_m"))
            if true_w is None or true_h is None:
                skipped_unmeasured += 1
                continue
            res_a = _evaluate_photo_metric(p_path, {**row, "true_width_m": true_w, "true_height_m": true_h}, scale_mode="with_reference")
            res_b = _evaluate_photo_metric(p_path, {**row, "true_width_m": true_w, "true_height_m": true_h}, scale_mode="assumed_door")
            all_results.extend([res_a, res_b])
            evaluated_photos += 1
            t_w = bool(res_a["tilt_warning"] or res_b["tilt_warning"])
            o_w = bool(res_a["occlusion_warning"] or res_b["occlusion_warning"])
            b_w = bool(res_a["blur_warning"] or res_b["blur_warning"])
        else:
            has_any_count = any(
                _parse_nonneg_int(row.get(k)) is not None for k in ("windows", "doors", "floors")
            )
            if not has_any_count:
                skipped_unmeasured += 1
                continue
            res_c = _evaluate_photo_counts(p_path, row)
            all_results.append(res_c)
            evaluated_photos += 1
            t_w = bool(res_c["tilt_warning"])
            o_w = bool(res_c["occlusion_warning"])
            b_w = bool(res_c["blur_warning"])

        if t_w:
            warning_counts["tilt"] += 1
        if o_w:
            warning_counts["occlusion"] += 1
        if b_w:
            warning_counts["blur"] += 1
        if t_w or o_w or b_w:
            warning_counts["any"] += 1

    if skipped_unmeasured > 0 and eval_mode == "metric":
        print(f"Skipped {skipped_unmeasured} row(s) missing true_width_m / true_height_m in metric mode.")

    if evaluated_photos == 0:
        print(
            "No eligible rows remained for evaluation "
            f"(mode={eval_mode}, skipped missing photos={skipped_missing_photo}, skipped unmeasured={skipped_unmeasured})."
        )
        return {
            "status": "empty",
            "eval_mode": eval_mode,
            "photos_evaluated": 0,
            "skipped_rows": skipped_unmeasured + skipped_missing_photo,
            "report_path": None,
            "modes": {},
            "groups": {},
            "warning_counts": warning_counts,
        }

    reports_dir.mkdir(parents=True, exist_ok=True)
    ts = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S")
    report_path = reports_dir / f"{ts}_{eval_mode}.csv"
    fieldnames = list(all_results[0].keys())
    with report_path.open("w", encoding="utf-8", newline="") as fh:
        writer = csv.DictWriter(fh, fieldnames=fieldnames)
        writer.writeheader()
        for r in all_results:
            writer.writerow({k: ("" if v is None else v) for k, v in r.items()})

    public_rows = [r for r in all_results if r["dataset_group"] == "public_dataset"]
    own_rows = [r for r in all_results if r["dataset_group"] == "own_houses"]
    groups_summary: dict[str, dict] = {}
    modes_summary: dict[str, dict] = {}

    if eval_mode == "metric":
        print(f"\nPhoto Accuracy Benchmark Summary — Metric Mode ({evaluated_photos} photo(s))")
        if own_rows:
            groups_summary["own_houses"] = _print_metric_table("Own Measured Houses", own_rows)
        if public_rows:
            groups_summary["public_dataset"] = _print_metric_table("Public Dataset", public_rows)
        # Preserve `modes` key for own_houses when available (or public_dataset if only public rows)
        primary_rows = own_rows if own_rows else public_rows
        modes_summary = {
            "with_reference": _aggregate_metric_rows([r for r in primary_rows if r["mode"] == "with_reference"]),
            "assumed_door": _aggregate_metric_rows([r for r in primary_rows if r["mode"] == "assumed_door"]),
        }
    else:
        print(f"\nPhoto Detection Benchmark Summary — Counts Mode ({evaluated_photos} photo(s))")
        if public_rows:
            groups_summary["public_dataset"] = _print_counts_table("Public Dataset", public_rows)
        if own_rows:
            groups_summary["own_houses"] = _print_counts_table("Own Measured Houses", own_rows)

    print(
        f"Warnings triggered -> tilt: {warning_counts['tilt']}, "
        f"occlusion: {warning_counts['occlusion']}, blur: {warning_counts['blur']}, "
        f"any: {warning_counts['any']}/{evaluated_photos}"
    )
    print(f"CSV report written: {report_path}\n")

    return {
        "status": "ok",
        "eval_mode": eval_mode,
        "photos_evaluated": evaluated_photos,
        "skipped_rows": skipped_unmeasured + skipped_missing_photo,
        "report_path": report_path,
        "modes": modes_summary,
        "groups": groups_summary,
        "warning_counts": warning_counts,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Run AI Elevation Studio photo accuracy benchmark.")
    parser.add_argument(
        "--mode",
        choices=["metric", "counts"],
        default="metric",
        help="metric: width/height MAPE + counts (requires true_width_m & true_height_m); counts: opening/floor detection only.",
    )
    parser.add_argument(
        "--benchmark-dir",
        type=Path,
        default=None,
        help="Override benchmark root directory containing photos/, ground_truth.csv, reports/.",
    )
    args = parser.parse_args(argv)
    run_benchmark(benchmark_dir=args.benchmark_dir, eval_mode=args.mode)
    return 0


if __name__ == "__main__":
    sys.exit(main())
