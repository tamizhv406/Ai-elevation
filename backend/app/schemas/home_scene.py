"""Canonical versioned HomeScene JSON schema (R2.2).

Separates verified structural entities (foundation, slabs, columns, beams,
walls, openings, staircases, balconies, porches, roof, parapets) from
exterior elevation decoration, and preserves measurement provenance without
ever promoting inferred values into designer-confirmed measurements.
"""
from __future__ import annotations

import copy
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.schemas.geometry import DimensionUnit, Facade, OpeningSubtype, VerificationStatus

HOMESCENE_SCHEMA_VERSION = "1.0"
MeasurementSource = Literal["USER_ENTERED", "AI_INFERRED", "IMAGE_DERIVED", "DESIGNER_CONFIRMED"]


class _HSModel(BaseModel):
    model_config = ConfigDict(extra="allow")


class MeasuredValue(_HSModel):
    value: float | None = None
    unit: DimensionUnit = "m"
    source: MeasurementSource = "AI_INFERRED"
    confidence: float | None = Field(default=None, ge=0.0, le=1.0)
    verification_status: VerificationStatus | Literal["unverified"] = "inferred"
    note: str | None = None


class HomeSceneProjectMeta(_HSModel):
    project_id: str | None = None
    project_name: str = ""
    structure_version_id: str | None = None
    version_number: int | None = None
    status: str = "draft"
    building_type: str = "residential"
    generated_at: str | None = None


class HomeSceneBuildingMeta(_HSModel):
    floor_count: int = Field(ge=1, le=60)
    constructed_floor_count: int = Field(ge=1, le=60)
    width: MeasuredValue
    depth: MeasuredValue
    total_height: MeasuredValue
    site_width: MeasuredValue | None = None
    site_depth: MeasuredValue | None = None
    wall_thickness: MeasuredValue
    footprint_area_m2: float = Field(ge=0.0)
    scale_calibrated: bool = False
    preliminary: bool = False
    has_3d_model: bool = True
    validation_status: VerificationStatus = "needs_review"


class HomeSceneFootprint(_HSModel):
    outer_polygon: list[tuple[float, float]] = Field(min_length=3)
    holes: list[list[tuple[float, float]]] = Field(default_factory=list)
    is_rectangular: bool = True
    verification_status: VerificationStatus = "inferred"
    source: MeasurementSource = "AI_INFERRED"


class HomeSceneFoundation(_HSModel):
    id: str = "foundation_0"
    plinth_height: MeasuredValue
    footing_depth_m: float = Field(default=0.3, ge=0.0, le=5.0)
    material_code: str = "concrete_exposed"


class HomeSceneSlab(_HSModel):
    id: str
    floor_id: str
    floor_index: int = Field(ge=0)
    elevation_m: float
    thickness_m: float = Field(default=0.15, gt=0.04, le=1.0)
    polygon: list[tuple[float, float]] = Field(min_length=3)
    holes: list[list[tuple[float, float]]] = Field(default_factory=list)
    material_code: str = "concrete_exposed"


class HomeSceneFloor(_HSModel):
    id: str
    index: int = Field(ge=0)
    label: str = ""
    elevation_m: float = Field(ge=0.0)
    height: MeasuredValue
    slab_id: str | None = None
    footprint_polygon: list[tuple[float, float]] = Field(default_factory=list)
    visible: bool = True
    plan_verified: bool = True
    verification_status: VerificationStatus = "inferred"
    source_input_id: str | None = None


class HomeSceneWall(_HSModel):
    id: str
    floor_id: str
    floor_index: int = Field(ge=0)
    kind: Literal["exterior", "interior", "projection"] = "exterior"
    start: tuple[float, float]
    end: tuple[float, float]
    length_m: float = Field(gt=0.0)
    thickness: MeasuredValue
    height: MeasuredValue
    source: MeasurementSource = "AI_INFERRED"
    confidence: float | None = Field(default=None, ge=0.0, le=1.0)
    verification_status: VerificationStatus = "inferred"
    material_code: str = "paint_warm_white"


class HomeSceneOpening(_HSModel):
    id: str
    floor_id: str
    floor_index: int = Field(ge=0)
    wall_id: str | None = None
    facade: Facade
    type: Literal["door", "window", "garage", "ventilator", "opening"]
    subtype: OpeningSubtype | None = None
    x_m: float = Field(ge=0.0)
    width: MeasuredValue
    sill_m: float = Field(ge=0.0)
    height: MeasuredValue
    height_known: bool = True
    swing_direction: str | None = None
    source: MeasurementSource = "AI_INFERRED"
    confidence: float | None = Field(default=None, ge=0.0, le=1.0)
    verification_status: VerificationStatus = "inferred"


class HomeSceneColumn(_HSModel):
    id: str
    floor_id: str
    floor_index: int = Field(ge=0)
    facade: Facade = "front"
    x_m: float = Field(ge=0.0)
    offset_m: float = Field(default=0.0, ge=0.0)
    width_m: float = Field(gt=0.05)
    depth_m: float = Field(gt=0.05)
    height_m: float = Field(gt=0.3)
    style: Literal["square", "rectangular", "round"] = "square"
    align_floors: bool = False
    source: MeasurementSource = "AI_INFERRED"
    verification_status: VerificationStatus = "inferred"


class HomeSceneBeam(_HSModel):
    id: str
    floor_id: str
    floor_index: int = Field(ge=0)
    kind: Literal["perimeter_tie", "transfer", "porch_lintel"] = "perimeter_tie"
    start: tuple[float, float]
    end: tuple[float, float]
    elevation_m: float
    width_m: float = Field(default=0.23, gt=0.05)
    depth_m: float = Field(default=0.28, gt=0.05)
    material_code: str = "concrete_exposed"


class HomeSceneStaircase(_HSModel):
    id: str = "staircase_0"
    position: str
    shape: Literal["straight", "l_shaped", "u_shaped"] = "straight"
    width_m: float = Field(gt=0.5)
    depth_m: float = Field(gt=0.8)
    x_m: float | None = None
    z_m: float | None = None
    external: bool = False
    has_headroom: bool = True
    source: MeasurementSource = "AI_INFERRED"
    verification_status: VerificationStatus = "inferred"


class HomeSceneBalcony(_HSModel):
    id: str
    floor_id: str
    floor_index: int = Field(ge=1)
    facade: Facade
    x_m: float = Field(ge=0.0)
    width_m: float = Field(gt=0.3)
    depth_m: float = Field(gt=0.2)
    kind: Literal["projected", "recessed"] = "projected"
    has_supports: bool = False
    source: MeasurementSource = "AI_INFERRED"
    verification_status: VerificationStatus = "inferred"


class HomeScenePorch(_HSModel):
    id: str
    facade: Facade = "front"
    x_m: float = Field(ge=0.0)
    width_m: float = Field(gt=0.5)
    depth_m: float = Field(gt=0.4)
    height_m: float | None = None
    roof_type: Literal["flat", "sloped"] = "flat"
    pillar_count: int = Field(default=2, ge=0)
    has_steps: bool = True
    source: MeasurementSource = "AI_INFERRED"
    verification_status: VerificationStatus = "inferred"


class HomeSceneParapet(_HSModel):
    id: str
    facade: Facade | Literal["perimeter"] = "perimeter"
    height_m: float = Field(ge=0.0, le=2.5)
    thickness_m: float = Field(default=0.15, gt=0.05, le=0.6)
    material_code: str = "paint_warm_white"


class HomeSceneRoof(_HSModel):
    id: str = "roof_0"
    type: Literal["flat", "gable", "hip", "shed"] = "flat"
    pitch_deg: float = Field(default=25.0, ge=0.0, le=60.0)
    overhang_m: float = Field(default=0.3, ge=0.0, le=2.0)
    parapet_height_m: float = Field(default=1.0, ge=0.0, le=2.5)
    elevation_m: float = Field(ge=0.0)
    material_code: str = "roof_slate_grey"


class HomeSceneMaterialRef(_HSModel):
    code: str
    role: str
    color_hex: str | None = None


class HomeSceneGroups(_HSModel):
    structural_ids: list[str] = Field(default_factory=list)
    opening_ids: list[str] = Field(default_factory=list)
    decoration_ids: list[str] = Field(default_factory=list)


class HomeSceneR21Analysis(_HSModel):
    segmentation_source: str | None = None
    wall_iou: float | None = None
    wall_precision: float | None = None
    wall_recall: float | None = None
    orientation_deg: int = 0
    confidence_summary: dict[str, Any] = Field(default_factory=dict)
    polygon_counts: dict[str, int] = Field(default_factory=dict)
    warnings: list[str] = Field(default_factory=list)


class HomeScene(_HSModel):
    schema_version: str = HOMESCENE_SCHEMA_VERSION
    units: Literal["m"] = "m"
    project: HomeSceneProjectMeta = Field(default_factory=HomeSceneProjectMeta)
    building: HomeSceneBuildingMeta
    footprint: HomeSceneFootprint
    foundation: HomeSceneFoundation
    floors: list[HomeSceneFloor] = Field(min_length=1, max_length=60)
    walls: list[HomeSceneWall] = Field(default_factory=list)
    openings: list[HomeSceneOpening] = Field(default_factory=list)
    columns: list[HomeSceneColumn] = Field(default_factory=list)
    beams: list[HomeSceneBeam] = Field(default_factory=list)
    slabs: list[HomeSceneSlab] = Field(default_factory=list)
    staircases: list[HomeSceneStaircase] = Field(default_factory=list)
    balconies: list[HomeSceneBalcony] = Field(default_factory=list)
    porches: list[HomeScenePorch] = Field(default_factory=list)
    roof: HomeSceneRoof
    parapets: list[HomeSceneParapet] = Field(default_factory=list)
    materials: list[HomeSceneMaterialRef] = Field(default_factory=list)
    groups: HomeSceneGroups = Field(default_factory=HomeSceneGroups)
    elevation_design: dict[str, Any] | None = None
    r21_analysis: HomeSceneR21Analysis | None = None

    @model_validator(mode="after")
    def _validate_integrity(self) -> "HomeScene":
        if self.units != "m":
            raise ValueError("HomeScene canonical units must be metres ('m')")
        if self.building.width.value is not None and not (2.0 <= self.building.width.value <= 200.0):
            raise ValueError("building.width must be between 2 and 200 m")
        if self.building.depth.value is not None and not (2.0 <= self.building.depth.value <= 200.0):
            raise ValueError("building.depth must be between 2 and 200 m")
        floor_ids = {fl.id for fl in self.floors}
        if len(floor_ids) != len(self.floors):
            raise ValueError("floor IDs must be unique")
        all_obj_ids = (
            [self.foundation.id]
            + [fl.id for fl in self.floors]
            + [s.id for s in self.slabs]
            + [w.id for w in self.walls]
            + [o.id for o in self.openings]
            + [c.id for c in self.columns]
            + [b.id for b in self.beams]
            + [st.id for st in self.staircases]
            + [bl.id for bl in self.balconies]
            + [p.id for p in self.porches]
            + [self.roof.id]
            + [pr.id for pr in self.parapets]
        )
        if len(all_obj_ids) != len(set(all_obj_ids)):
            raise ValueError("HomeScene object IDs must be globally unique across components")
        for w in self.walls:
            if w.floor_id not in floor_ids:
                raise ValueError(f"wall {w.id} references unknown floor_id {w.floor_id}")
        for o in self.openings:
            if o.floor_id not in floor_ids:
                raise ValueError(f"opening {o.id} references unknown floor_id {o.floor_id}")
        return self


def migrate_home_scene(payload: dict[str, Any]) -> dict[str, Any]:
    """Migrate legacy 0.x or partial HomeScene payloads forward cleanly to v1.0 without promoting unconfirmed dims."""
    data = copy.deepcopy(payload)
    ver = str(data.get("schema_version") or "0.9")
    if ver != HOMESCENE_SCHEMA_VERSION:
        data["schema_version"] = HOMESCENE_SCHEMA_VERSION
    data.setdefault("units", "m")
    data.setdefault("columns", [])
    data.setdefault("beams", [])
    data.setdefault("slabs", [])
    data.setdefault("staircases", [])
    data.setdefault("balconies", [])
    data.setdefault("porches", [])
    data.setdefault("parapets", [])
    data.setdefault("materials", [])
    data.setdefault("groups", {"structural_ids": [], "opening_ids": [], "decoration_ids": []})
    return data


def validate_home_scene(payload: dict[str, Any]) -> HomeScene:
    """Validate (and migrate if older schema version) a HomeScene JSON payload."""
    migrated = migrate_home_scene(payload)
    return HomeScene.model_validate(migrated)
