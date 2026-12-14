"""Parametric building geometry and elevation design schemas.

Coordinate conventions (metres):
- The building footprint is a rectangle `width` (along the front facade, X) x `depth` (Z).
- Each facade has its own local X axis measured from its left edge when viewed from outside.
  front/rear facades have length = width, left/right facades have length = depth.
- Opening `sill` is the height of the opening's bottom above that floor's finished level.
"""
from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

Provenance = Literal["measured", "inferred", "user_confirmed", "model_import"]
VerificationStatus = Literal["detected", "inferred", "confirmed", "unknown", "needs_review"]
DimensionUnit = Literal["m", "cm", "mm"]
DimensionSourceType = Literal[
    "measured", "floor_plan", "user_entered", "ai_inferred", "unknown",
    "drawing", "estimated",
]
DimensionVerificationStatus = Literal["unverified", "needs_review", "confirmed"]
OpeningSubtype = Literal[
    "main_entrance_door",
    "internal_door",
    "sliding_door",
    "single_window",
    "double_window",
    "sliding_window",
    "ventilation_opening",
    "balcony_opening",
    "large_facade_opening",
]
Facade = Literal["front", "rear", "left", "right"]
FACADES: tuple[str, ...] = ("front", "rear", "left", "right")


class _M(BaseModel):
    model_config = ConfigDict(extra="forbid")


class DimensionMeta(_M):
    value: float | None = None
    unit: DimensionUnit = "m"
    entered_value: float | None = None
    source_type: DimensionSourceType = "ai_inferred"
    status: Literal["detected", "inferred", "confirmed", "unknown", "needs_review", "unverified"] = "unverified"


class WallSegment(_M):
    id: str
    floor: int = Field(default=0, ge=0)
    kind: Literal["exterior", "interior", "projection"] = "exterior"
    x1: float
    z1: float
    x2: float
    z2: float
    thickness: float = Field(default=0.23, ge=0.06, le=1.2)
    height: float | None = Field(default=None, gt=0.5, le=15)
    provenance: Provenance = "inferred"
    verification_status: VerificationStatus = "inferred"
    confidence: float | None = Field(default=None, ge=0, le=1)


class Floor(_M):
    index: int = Field(ge=0)
    height: float = Field(gt=1.8, le=12)
    label: str = ""
    elevation: float | None = Field(default=None, ge=0)
    footprint_polygon: list[tuple[float, float]] = Field(default_factory=list)
    verification_status: VerificationStatus = "inferred"
    plan_verified: bool = True
    source_input_id: str | None = None


class Roof(_M):
    type: Literal["flat", "gable", "hip", "shed"] = "flat"
    pitch_deg: float = Field(default=25, ge=0, le=60)
    overhang: float = Field(default=0.3, ge=0, le=2)
    parapet_height: float = Field(default=1.0, ge=0, le=2.5)


class Opening(_M):
    id: str
    facade: Facade
    floor: int = Field(ge=0)
    type: Literal["door", "window", "garage", "ventilator", "opening"]
    x: float = Field(ge=0)
    width: float = Field(gt=0.2, le=12)
    sill: float = Field(ge=0, le=5)
    height: float = Field(gt=0.2, le=6)
    provenance: Provenance = "inferred"
    subtype: OpeningSubtype | None = None
    wall_id: str | None = None
    height_known: bool = True
    swing_direction: str | None = None
    verification_status: VerificationStatus = "inferred"
    evidence_source: str | None = None
    confidence: float | None = Field(default=None, ge=0, le=1)


class Balcony(_M):
    id: str
    facade: Facade
    floor: int = Field(ge=1)
    x: float = Field(ge=0)
    width: float = Field(gt=0.5, le=20)
    depth: float = Field(gt=0.3, le=4)
    kind: Literal["projected", "recessed"] = "projected"
    has_supports: bool = False
    provenance: Provenance = "inferred"
    verification_status: VerificationStatus = "inferred"


class Staircase(_M):
    position: Literal["front_left", "front_right", "rear_left", "rear_right", "center", "external_side"] = "rear_left"
    shape: Literal["straight", "l_shaped", "u_shaped"] = "straight"
    width: float = Field(default=1.2, gt=0.6, le=5)
    depth: float = Field(default=3.0, gt=1, le=10)
    x: float | None = Field(default=None, ge=0)
    z: float | None = Field(default=None, ge=0)
    external: bool = False
    has_headroom: bool = True
    stairwell_opening: bool = True
    provenance: Provenance = "inferred"
    verification_status: VerificationStatus = "inferred"


class Pillar(_M):
    id: str
    facade: Facade = "front"
    floor: int = Field(default=0, ge=0)
    x: float = Field(ge=0)
    width: float = Field(default=0.35, gt=0.1, le=2)
    depth: float = Field(default=0.35, gt=0.1, le=2)
    offset: float = Field(default=0.0, ge=0, le=6)
    height: float | None = Field(default=None, gt=0.5, le=25)
    style: Literal["square", "rectangular", "round"] = "square"
    align_floors: bool = False
    provenance: Provenance = "inferred"
    verification_status: VerificationStatus = "inferred"


class Porch(_M):
    id: str
    facade: Facade = "front"
    x: float = Field(ge=0)
    width: float = Field(gt=0.8, le=30)
    depth: float = Field(default=1.8, gt=0.5, le=8)
    height: float | None = Field(default=None, gt=1.8, le=10)
    roof_type: Literal["flat", "sloped"] = "flat"
    pillar_count: int = Field(default=2, ge=0, le=8)
    has_steps: bool = True
    provenance: Provenance = "inferred"
    verification_status: VerificationStatus = "inferred"


class StructureGeometry(_M):
    units: Literal["m"] = "m"
    width: float = Field(gt=2, le=200)
    depth: float = Field(gt=2, le=200)
    plinth_height: float = Field(default=0.45, ge=0, le=2)
    wall_thickness: float = Field(default=0.23, ge=0.08, le=1.2)
    floors: list[Floor] = Field(min_length=1, max_length=60)
    roof: Roof = Field(default_factory=Roof)
    footprint_polygon: list[tuple[float, float]] = Field(default_factory=list)
    raw_footprint_polygon: list[tuple[float, float]] = Field(default_factory=list)
    courtyards: list[list[tuple[float, float]]] = Field(default_factory=list)
    walls: list[WallSegment] = Field(default_factory=list)
    openings: list[Opening] = Field(default_factory=list)
    balconies: list[Balcony] = Field(default_factory=list)
    pillars: list[Pillar] = Field(default_factory=list)
    porches: list[Porch] = Field(default_factory=list)
    staircase: Staircase | None = None
    provenance: dict[str, Provenance] = Field(default_factory=dict)  # for width/depth/floor heights etc.
    dimension_meta: dict[str, DimensionMeta] = Field(default_factory=dict)
    scale_calibrated: bool = False
    width_known: bool = True
    depth_known: bool = True
    site_width: float | None = Field(default=None, gt=1, le=500)
    site_depth: float | None = Field(default=None, gt=1, le=500)
    site_width_known: bool = False
    site_depth_known: bool = False
    blueprint_specs: dict | None = None
    has_3d_model: bool = True
    preliminary: bool = False
    validation_status: VerificationStatus = "needs_review"

    @model_validator(mode="after")
    def _check(self):
        idx = [f.index for f in self.floors]
        if idx != list(range(len(self.floors))):
            raise ValueError("floors must be indexed 0..n-1 in order")
        if self.footprint_polygon and len(self.footprint_polygon) < 3:
            raise ValueError("footprint_polygon must have at least 3 vertices")
        for f in self.floors:
            if f.footprint_polygon and len(f.footprint_polygon) < 3:
                raise ValueError(f"floor {f.index} footprint_polygon must have at least 3 vertices")
        for c in self.courtyards:
            if len(c) < 3:
                raise ValueError("courtyard polygon must have at least 3 vertices")
        ids = (
            [o.id for o in self.openings]
            + [b.id for b in self.balconies]
            + [p.id for p in self.pillars]
            + [p.id for p in self.porches]
            + [w.id for w in self.walls]
        )
        if len(ids) != len(set(ids)):
            raise ValueError("opening/balcony/pillar/porch/wall ids must be unique")
        walls_by_id = {w.id: w for w in self.walls}
        for w in self.walls:
            if w.floor >= len(self.floors):
                raise ValueError(f"wall {w.id} references floor {w.floor} which does not exist")
        for o in self.openings:
            if o.floor >= len(self.floors):
                raise ValueError(f"opening {o.id} references floor {o.floor} which does not exist")
            wall_len = self.facade_length(o.facade)
            if o.wall_id and o.wall_id in walls_by_id:
                wseg = walls_by_id[o.wall_id]
                wall_len = max(wall_len, ((wseg.x2 - wseg.x1) ** 2 + (wseg.z2 - wseg.z1) ** 2) ** 0.5)
            if o.x + o.width > wall_len + 1e-6:
                raise ValueError(f"opening {o.id} extends beyond the {o.facade} facade ({wall_len:.2f} m)")
            if o.sill + o.height > self.floors[o.floor].height + 1e-6:
                raise ValueError(f"opening {o.id} is taller than floor {o.floor}")
        for b in self.balconies:
            if b.floor >= len(self.floors):
                raise ValueError(f"balcony {b.id} references floor {b.floor} which does not exist")
            if b.x + b.width > self.facade_length(b.facade) + 1e-6:
                raise ValueError(f"balcony {b.id} extends beyond the {b.facade} facade")
        for p in self.pillars:
            if p.floor >= len(self.floors):
                raise ValueError(f"pillar {p.id} references floor {p.floor} which does not exist")
            if p.x + p.width > self.facade_length(p.facade) + 1e-6:
                raise ValueError(f"pillar {p.id} extends beyond the {p.facade} facade")
        for pr in self.porches:
            if pr.x + pr.width > self.facade_length(pr.facade) + 1e-6:
                raise ValueError(f"porch {pr.id} extends beyond the {pr.facade} facade")
        return self

    def facade_length(self, facade: str) -> float:
        return self.width if facade in ("front", "rear") else self.depth

    @property
    def wall_height(self) -> float:
        return self.plinth_height + sum(f.height for f in self.floors)

    def floor_base(self, index: int) -> float:
        return self.plinth_height + sum(f.height for f in self.floors[:index])


# ----------------------------------------------------------------------------- elevation design
ZONES = (
    "walls_primary",
    "walls_secondary",
    "accent",
    "plinth",
    "parapet",
    "window_frames",
    "glass",
    "railing",
    "roof",
    "door",
    "trim",
)

ElementType = Literal[
    "vertical_fins",
    "horizontal_louvers",
    "cladding_panel",
    "frame_box",
    "cornice",
    "canopy",
    "pergola",
    "jaali_screen",
    "pilaster",
    "band",
    "planter_box",
    "exterior_light",
    "feature_wall",
    "parapet_decor",
    "arched_portal",
    "wall_sconce",
    "cnc_screen",
    "sloped_chajja",
    "corner_pilaster",
    "green_wall",
    "nameplate_plaque",
    "compound_wall_gate",
    "parking_pergola",
    "rooftop_solar_array",
    "water_tank_screen",
    "ac_louver_screen",
    "balcony_planter_greens",
    "gate_pillar_lamp",
]


class DesignElement(_M):
    id: str
    type: ElementType
    facade: Facade
    x: float = Field(ge=0)
    width: float = Field(gt=0)
    y: float = Field(ge=0)  # bottom height above ground (m)
    height: float = Field(gt=0)
    depth: float = Field(default=0.15, gt=0, le=3)
    material: str
    color: str | None = None
    rotation_deg: float = Field(default=0.0, ge=-90, le=90)
    count: int | None = Field(default=None, ge=1, le=200)  # fins / louvers
    variant: str | None = None  # geometric sub-profile: portal, slatted, stepped, louvered, recessed, cantilevered
    requires_review: bool = False  # flagged when structural engineer sign-off is advised
    visible: bool = True
    locked: bool = False
    floor: int | None = Field(default=None, ge=0)
    spacing_m: float | None = Field(default=None, gt=0.02, le=5)
    lattice_density: float | None = Field(default=None, ge=0.2, le=3.0)
    frame_thickness: float | None = Field(default=None, ge=0.02, le=0.6)
    bracket_style: Literal["minimal", "cantilever", "gusset", "none"] | None = None
    surface_treatment: Literal["flush", "slotted", "recessed", "ribbed"] | None = None


class RoofOverride(_M):
    profile: Literal["flat", "gable", "hip", "shed"] | None = None
    pitch_deg: float | None = Field(default=None, ge=0, le=60)
    overhang_m: float | None = Field(default=None, ge=0, le=2.0)
    fascia_material: str | None = None
    roof_material: str | None = None
    soffit_material: str | None = None
    ridge_trim: bool = True


class ParapetConfig(_M):
    style: Literal["solid", "stepped", "louvered", "glass_railing", "perforated"] = "solid"
    height_m: float = Field(default=0.9, ge=0, le=2.5)
    coping_cap: bool = True
    coping_material: str | None = None
    terrace_railing_style: Literal["glass", "metal", "solid", "jaali"] | None = None
    terrace_railing_material: str | None = None


class Lighting(_M):
    facade_uplights: bool = False
    cove_lighting: bool = False
    color_temperature_k: int = Field(default=3000, ge=2200, le=6500)
    intensity: float = Field(default=1.0, ge=0, le=3)


class ElevationDesign(_M):
    schema_version: int = 1
    style: str
    design_language: str | None = None
    concept_title: str | None = None
    recipe_id: str | None = None
    recipe_name: str | None = None
    variant_seed: int = 0
    palette: dict[str, str] = Field(default_factory=dict)  # name -> hex
    zones: dict[str, str]  # zone -> material code
    facade_zones: dict[Facade, dict[str, str]] = Field(default_factory=dict)
    elements: list[DesignElement] = Field(default_factory=list)
    balcony_style: Literal["glass", "metal", "solid", "jaali"] = "glass"
    lighting: Lighting = Field(default_factory=Lighting)
    budget: Literal["budget", "standard", "premium", "luxury"] = "standard"
    rationale: str = ""
    structural_review_notes: list[str] = Field(default_factory=list)
    roof_override: RoofOverride | None = None
    parapet_config: ParapetConfig | None = None

    @model_validator(mode="after")
    def _zones(self):
        missing = [z for z in ZONES if z not in self.zones]
        if missing:
            raise ValueError(f"design is missing material zones: {', '.join(missing)}")
        return self
