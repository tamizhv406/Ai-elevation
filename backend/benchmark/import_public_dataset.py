"""Offline importer for locally downloaded public facade datasets (e.g. CMP Facade Database).

Reads local image + XML or indexed PNG label-map annotations prepared manually by the user,
counts ground-truth windows and doors (when present), leaves metric `true_width_m`,
`true_height_m`, and `floors` empty (since CMP does not include metric scale or floor counts),
copies matched photos into `benchmark/photos/` (gitignored), and writes/appends rows in
`benchmark/ground_truth.csv` with `notes="public_dataset"`.

Never downloads files over the internet and never guesses unlabelled fields.
"""
from __future__ import annotations

import argparse
import csv
import shutil
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

import cv2
import numpy as np

IMAGE_EXTS = (".jpg", ".jpeg", ".png")
CSV_HEADERS = ["photo_file", "true_width_m", "true_height_m", "floors", "windows", "doors", "notes"]

# Standard CMP Facade Database 12-class mapping (Tylecek & Sara, GCPR 2013):
# Original XML/PNG uses 1-indexed IDs (1..12); some preprocessed mirrors shift to 0-indexed (0..11).
CMP_1_BASED_WINDOW = 6
CMP_1_BASED_DOOR = 7
CMP_0_BASED_WINDOW = 5
CMP_0_BASED_DOOR = 6


def _parse_cmp_xml(xml_path: Path, *, include_doors: bool = True) -> tuple[int, int | None]:
    """Count `window` and `door` objects from a CMP-style facade XML annotation file.

    Handles both single-root `<annotation>` XML and real CMP Facade multi-root
    `<object>...</object>` fragments where no outer root element is present.
    """
    raw = xml_path.read_text(encoding="utf-8", errors="replace").strip()
    try:
        root = ET.fromstring(raw)
    except ET.ParseError:
        body = raw
        if body.startswith("<?xml"):
            _, _, body = body.partition("?>")
        root = ET.fromstring(f"<annotation>\n{body}\n</annotation>")
    windows = 0
    doors = 0
    saw_door_field = False

    for obj in root.findall(".//object") if root.tag != "object" else [root]:
        label_name = ""
        for tag in ("labelname", "name", "class"):
            el = obj.find(tag)
            if el is not None and el.text:
                label_name = el.text.strip().lower()
                break
        if not label_name:
            lbl = obj.find("label")
            if lbl is not None and lbl.text:
                txt = lbl.text.strip()
                # label_names.txt in CMP-base uses 3=window, 4=door
                if txt == "3":
                    label_name = "window"
                elif txt == "4":
                    label_name = "door"
        if label_name == "window":
            windows += 1
        elif label_name == "door":
            saw_door_field = True
            doors += 1

    # In CMP Facade XML, `door` is an explicit annotation class across the dataset;
    # 0 doors in a building with only windows is valid unless caller explicitly disables doors.
    door_val: int | None = doors if (include_doors or saw_door_field) else None
    return windows, door_val


def _count_connected_instances(mask_bool: np.ndarray, *, min_area: int = 24) -> int:
    if not np.any(mask_bool):
        return 0
    num_labels, _, stats, _ = cv2.connectedComponentsWithStats(mask_bool.astype(np.uint8), connectivity=8)
    count = 0
    for idx in range(1, num_labels):
        if int(stats[idx, cv2.CC_STAT_AREA]) >= min_area:
            count += 1
    return count


def _parse_cmp_label_png(
    label_png: Path,
    *,
    index_base: str = "auto",
    include_doors: bool = True,
) -> tuple[int, int | None]:
    """Count `window` and `door` connected components from an indexed CMP label PNG."""
    raw = cv2.imdecode(np.fromfile(str(label_png), dtype=np.uint8), cv2.IMREAD_UNCHANGED)
    if raw is None:
        raise ValueError(f"Unable to read label PNG: {label_png}")
    if raw.ndim == 3:
        # Take first channel if accidentally expanded to RGB with identical gray/index values
        raw = raw[:, :, 0]

    unique_vals = set(int(v) for v in np.unique(raw))
    if index_base == "0":
        win_id, door_id = CMP_0_BASED_WINDOW, CMP_0_BASED_DOOR
    elif index_base == "1":
        win_id, door_id = CMP_1_BASED_WINDOW, CMP_1_BASED_DOOR
    else:
        # Auto-detect 1-based vs 0-based CMP indexing:
        # Original CMP PNG uses 1=background..12=deco (so 0 is absent, 12 may appear);
        # 0-based shifted PNG uses 0=background..11=deco.
        if 0 in unique_vals and 12 not in unique_vals:
            win_id, door_id = CMP_0_BASED_WINDOW, CMP_0_BASED_DOOR
        else:
            win_id, door_id = CMP_1_BASED_WINDOW, CMP_1_BASED_DOOR

    windows = _count_connected_instances(raw == win_id)
    doors: int | None = _count_connected_instances(raw == door_id) if include_doors else None
    return windows, doors


def import_public_dataset(
    dataset_dir: Path,
    *,
    benchmark_dir: Path | None = None,
    copy_photos: bool = True,
    replace_existing: bool = False,
    index_base: str = "auto",
    include_doors: bool = True,
) -> dict:
    """Scan local `dataset_dir` for `<stem>.jpg` + (`<stem>.xml` or `<stem>.png` label map) and write CSV rows."""
    src_dir = Path(dataset_dir)
    if not src_dir.exists() or not src_dir.is_dir():
        raise FileNotFoundError(f"Dataset directory does not exist: {src_dir}")

    bdir = Path(benchmark_dir) if benchmark_dir is not None else Path(__file__).resolve().parent
    photos_dir = bdir / "photos"
    gt_path = bdir / "ground_truth.csv"
    photos_dir.mkdir(parents=True, exist_ok=True)

    existing_rows: dict[str, dict] = {}
    if gt_path.exists() and not replace_existing:
        with gt_path.open("r", encoding="utf-8", newline="") as fh:
            for row in csv.DictReader(fh):
                fname = (row.get("photo_file") or "").strip()
                if fname:
                    existing_rows[fname] = row

    imported_count = 0
    xml_count = 0
    png_count = 0
    skipped = 0

    for img_path in sorted(src_dir.rglob("*")):
        if not img_path.is_file() or img_path.suffix.lower() not in (".jpg", ".jpeg"):
            continue
        xml_path = img_path.with_suffix(".xml")
        png_label_path = img_path.with_suffix(".png")

        if xml_path.exists():
            windows, doors = _parse_cmp_xml(xml_path, include_doors=include_doors)
            xml_count += 1
        elif png_label_path.exists():
            windows, doors = _parse_cmp_label_png(
                png_label_path, index_base=index_base, include_doors=include_doors
            )
            png_count += 1
        else:
            skipped += 1
            continue

        dest_name = img_path.name
        if copy_photos:
            shutil.copy2(img_path, photos_dir / dest_name)

        existing_rows[dest_name] = {
            "photo_file": dest_name,
            "true_width_m": "",
            "true_height_m": "",
            "floors": "",
            "windows": str(windows),
            "doors": "" if doors is None else str(doors),
            "notes": "public_dataset",
        }
        imported_count += 1

    with gt_path.open("w", encoding="utf-8", newline="") as fh:
        writer = csv.DictWriter(fh, fieldnames=CSV_HEADERS)
        writer.writeheader()
        for row in existing_rows.values():
            writer.writerow({k: row.get(k, "") for k in CSV_HEADERS})

    print(
        f"Imported {imported_count} public dataset image(s) (xml={xml_count}, png={png_count}, "
        f"skipped={skipped}) into {gt_path}."
    )
    return {
        "imported": imported_count,
        "xml_count": xml_count,
        "png_count": png_count,
        "skipped": skipped,
        "ground_truth_csv": gt_path,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Import a locally downloaded CMP Facade folder into backend/benchmark/ground_truth.csv."
    )
    parser.add_argument(
        "--dataset-dir",
        type=Path,
        required=True,
        help="Path to the local folder containing <name>.jpg plus <name>.xml and/or <name>.png label maps.",
    )
    parser.add_argument(
        "--benchmark-dir",
        type=Path,
        default=None,
        help="Override benchmark root directory (default: backend/benchmark).",
    )
    parser.add_argument(
        "--no-copy-photos",
        action="store_true",
        help="Do not copy images into benchmark/photos/ (use if you placed them manually).",
    )
    parser.add_argument(
        "--replace",
        action="store_true",
        help="Replace ground_truth.csv instead of merging with existing rows.",
    )
    parser.add_argument(
        "--index-base",
        choices=["auto", "1", "0"],
        default="auto",
        help="Class index base for CMP PNG label maps (original CMP is 1-based; some conversions are 0-based).",
    )
    parser.add_argument(
        "--no-doors",
        action="store_true",
        help="Leave `doors` column empty even if XML/PNG contains door class IDs.",
    )
    args = parser.parse_args(argv)
    import_public_dataset(
        args.dataset_dir,
        benchmark_dir=args.benchmark_dir,
        copy_photos=not args.no_copy_photos,
        replace_existing=args.replace,
        index_base=args.index_base,
        include_doors=not args.no_doors,
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
