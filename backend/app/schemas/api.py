"""Request/response models for the REST API."""
from __future__ import annotations

from datetime import datetime
from typing import Any, Generic, Literal, TypeVar

from pydantic import AliasChoices, BaseModel, ConfigDict, EmailStr, Field, field_validator, model_validator

from app.schemas.geometry import ElevationDesign

T = TypeVar("T")


class ORM(BaseModel):
    model_config = ConfigDict(from_attributes=True)


def _clean(v: str | None) -> str | None:
    """Trim and strip control characters from free text (output is always escaped by the clients)."""
    if v is None:
        return None
    v = "".join(ch for ch in v if ch in "\n\t" or ord(ch) >= 32).strip()
    return v or None


class Page(BaseModel, Generic[T]):
    items: list[T]
    total: int
    page: int
    page_size: int


# ------------------------------------------------------------------ auth / users
class RegisterIn(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)
    full_name: str = Field(min_length=2, max_length=200)
    company: str | None = Field(default=None, max_length=200)
    clean_text = field_validator("full_name", "company")(lambda cls, v: _clean(v))


class LoginIn(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=128)


class RefreshIn(BaseModel):
    refresh_token: str | None = None


class TokenIn(BaseModel):
    token: str = Field(min_length=10, max_length=200)


class EmailIn(BaseModel):
    email: EmailStr


class ResetPasswordIn(BaseModel):
    token: str = Field(min_length=10, max_length=200)
    password: str = Field(min_length=8, max_length=128)


class ChangePasswordIn(BaseModel):
    current_password: str
    new_password: str = Field(min_length=8, max_length=128)


class UserOut(ORM):
    id: str
    email: str
    full_name: str
    phone: str | None
    company: str | None
    role: str = Field(validation_alias="role_name")
    is_active: bool
    email_verified: bool = False
    created_at: datetime
    last_login_at: datetime | None = None


class ProfileIn(BaseModel):
    full_name: str | None = Field(default=None, min_length=2, max_length=200)
    phone: str | None = Field(default=None, max_length=40)
    company: str | None = Field(default=None, max_length=200)
    clean_text = field_validator("full_name", "phone", "company")(lambda cls, v: _clean(v))


class AuthOut(BaseModel):
    user: UserOut
    access_token: str
    refresh_token: str
    token_type: str = "bearer"
    expires_in: int


class MessageOut(BaseModel):
    message: str
    dev_token: str | None = None  # only in development without SMTP


# ------------------------------------------------------------------ customers
class CustomerIn(BaseModel):
    full_name: str = Field(min_length=2, max_length=200)
    email: EmailStr
    phone: str | None = Field(default=None, max_length=40)
    address: str | None = Field(default=None, max_length=500)
    notes: str | None = Field(default=None, max_length=5000)
    clean_text = field_validator("full_name", "phone", "address", "notes")(lambda cls, v: _clean(v))


class CustomerPatch(BaseModel):
    full_name: str | None = Field(default=None, min_length=2, max_length=200)
    email: EmailStr | None = None
    phone: str | None = Field(default=None, max_length=40)
    address: str | None = Field(default=None, max_length=500)
    notes: str | None = Field(default=None, max_length=5000)
    clean_text = field_validator("full_name", "phone", "address", "notes")(lambda cls, v: _clean(v))


class CustomerOut(ORM):
    id: str
    full_name: str
    email: str
    phone: str | None
    address: str | None
    notes: str | None
    has_portal_access: bool = False
    portal_activated: bool = False
    project_count: int = 0
    created_at: datetime


# ------------------------------------------------------------------ projects
BUILDING_TYPES = ("residential", "villa", "apartment", "commercial", "mixed_use", "office", "retail", "institutional", "other")


class ProjectIn(BaseModel):
    name: str = Field(min_length=2, max_length=200)
    customer_id: str | None = None
    location: str | None = Field(default=None, max_length=300)
    building_type: Literal[BUILDING_TYPES] = "residential"  # type: ignore[valid-type]
    floors: int = Field(ge=1, le=60)
    plot_width: float | None = Field(default=None, gt=0, le=1000)
    plot_depth: float | None = Field(default=None, gt=0, le=1000)
    building_width: float | None = Field(default=None, gt=2, le=200)
    building_depth: float | None = Field(default=None, gt=2, le=200)
    description: str | None = Field(default=None, max_length=5000)
    clean_text = field_validator("name", "location", "description")(lambda cls, v: _clean(v))


class ProjectPatch(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=200)
    customer_id: str | None = None
    location: str | None = Field(default=None, max_length=300)
    building_type: Literal[BUILDING_TYPES] | None = None  # type: ignore[valid-type]
    floors: int | None = Field(default=None, ge=1, le=60)
    plot_width: float | None = Field(default=None, gt=0, le=1000)
    plot_depth: float | None = Field(default=None, gt=0, le=1000)
    building_width: float | None = Field(default=None, gt=2, le=200)
    building_depth: float | None = Field(default=None, gt=2, le=200)
    description: str | None = Field(default=None, max_length=5000)
    status: Literal["draft", "structure_review", "designing", "shared", "approved", "completed", "archived"] | None = None
    allow_customer_downloads: bool | None = None
    clean_text = field_validator("name", "location", "description")(lambda cls, v: _clean(v))


class ProjectOut(ORM):
    id: str
    name: str
    customer_id: str | None
    customer_name: str | None = None
    designer_name: str | None = None
    location: str | None
    building_type: str
    floors: int
    plot_width: float | None
    plot_depth: float | None
    building_width: float | None
    building_depth: float | None
    description: str | None
    status: str
    shared_with_customer: bool = False
    allow_customer_downloads: bool
    elevation_count: int = 0
    input_count: int = 0
    approved_elevation_id: str | None = None
    thumbnail_version_id: str | None = None
    created_at: datetime
    updated_at: datetime


# ------------------------------------------------------------------ uploads
class ScaleCalibrationOut(ORM):
    id: str
    floor_plan_id: str
    method: str
    point1: dict | None = None
    point2: dict | None = None
    pixel_distance: float | None = None
    real_distance_m: float | None = None
    input_unit: str = "m"
    drawing_scale_ratio: str | None = None
    page_width_mm: float | None = None
    page_height_mm: float | None = None
    meters_per_pixel: float | None = None
    scaled_width_m: float | None = None
    scaled_depth_m: float | None = None
    status: str


class FloorPlanOut(ORM):
    id: str
    building_input_id: str
    page_number: int
    total_pages: int
    assigned_floor: int
    orientation_deg: int
    image_width: int | None = None
    image_height: int | None = None
    analysis_status: str
    scale_status: str
    detected_footprint: dict | None = None
    detected_walls: list | None = None
    detected_openings: list | None = None
    detected_dimensions: list | None = None
    confidence_summary: dict | None = None
    latest_calibration: ScaleCalibrationOut | None = None


class PhotographOut(ORM):
    id: str
    building_input_id: str
    view_direction: str
    classification_source: str
    resolution_width: int | None = None
    resolution_height: int | None = None
    perspective_corrected: bool
    detected_features: dict | None = None
    confidence_summary: dict | None = None


class InputOut(ORM):
    id: str
    project_id: str
    kind: str
    view: str
    original_filename: str
    mime_type: str
    file_format: str
    size_bytes: int
    status: str
    analysis: dict | None
    error: str | None
    floor_plan: FloorPlanOut | None = None
    photograph: PhotographOut | None = None
    created_at: datetime


class InputPatchIn(BaseModel):
    view: str | None = None
    assigned_floor: int | None = Field(default=None, ge=0, le=59)
    page_number: int | None = Field(default=None, ge=1, le=200)
    front_edge: Literal["bottom", "top", "left", "right"] | None = None
    reanalyze: bool = False


class CalibrateIn(BaseModel):
    method: Literal["two_point", "drawing_scale", "ocr_dimension"]
    point1: dict[str, float] | None = None
    point2: dict[str, float] | None = None
    real_distance: float | None = Field(default=None, gt=0, le=500000)
    input_unit: Literal["m", "cm", "mm"] = "m"
    drawing_scale_ratio: str | None = Field(default=None, max_length=20)
    apply_to_project: bool = True


class FootprintPatchIn(BaseModel):
    polygon_norm: list[tuple[float, float]] = Field(min_length=3, max_length=64)
    courtyards_norm: list[list[tuple[float, float]]] | None = None
    walls: list[dict] | None = None
    confirm: bool = True


class PhotoDetectionBoxIn(BaseModel):
    id: str | None = None
    x: float = Field(ge=0.0, le=1.0)
    y: float = Field(ge=0.0, le=1.0)
    w: float = Field(ge=0.01, le=1.0)
    h: float = Field(ge=0.01, le=1.0)
    type: Literal["door", "window", "balcony"] = "window"
    floor: int = Field(default=0, ge=0, le=59)
    provenance: Literal["IMAGE_DERIVED", "USER_ENTERED"] = "IMAGE_DERIVED"
    confidence: float | None = Field(default=None, ge=0.0, le=1.0)
    modified: bool = False
    occluded_inferred: bool = False

    @model_validator(mode="after")
    def _validate_bounds(self):
        if self.x + self.w > 1.0005 or self.y + self.h > 1.0005:
            raise ValueError("Box extends past image edge (x + w and y + h must be <= 1.0)")
        return self


class PhotoFacadeBoxIn(BaseModel):
    x0_frac: float = Field(ge=0.0, le=1.0)
    y0_frac: float = Field(ge=0.0, le=1.0)
    x1_frac: float = Field(ge=0.0, le=1.0)
    y1_frac: float = Field(ge=0.0, le=1.0)

    @model_validator(mode="after")
    def _validate_span(self):
        if self.x1_frac <= self.x0_frac or self.y1_frac <= self.y0_frac:
            raise ValueError("Facade bounds require x1_frac > x0_frac and y1_frac > y0_frac")
        return self


class ScaleReferenceIn(BaseModel):
    kind: Literal["facade_width", "building_height", "door_height", "floor_height"]
    value_m: float = Field(gt=0.0, lt=100.0)
    source: Literal["user", "assumed_standard_door"] = "user"


class PhotoDetectionsPatchIn(BaseModel):
    boxes: list[PhotoDetectionBoxIn] = Field(default_factory=list, max_length=200)
    facade_box: PhotoFacadeBoxIn | None = None
    scale_reference: ScaleReferenceIn | None = None
    resync_structure: bool = True


# ------------------------------------------------------------------ structure
class MeasurementOut(ORM):
    key: str
    value: float | None
    unit: str
    provenance: str
    confidence: float | None
    source_input_id: str | None
    note: str | None
    entered_value: float | None = None
    entered_unit: str | None = None
    measurement_source: str | None = None
    verification_status: str | None = None


class StructureValidationOut(ORM):
    status: str
    is_dimensionally_verified: bool
    tolerance_m: float = 0.02
    warnings: list[dict] = []
    checks: dict[str, Any] = {}


class StructureVersionOut(ORM):
    id: str
    version_number: int
    status: str
    source: str
    geometry: dict
    home_scene: dict[str, Any] | None = None
    notes: str | None
    created_at: datetime
    confirmed_at: datetime | None
    measurements: list[MeasurementOut] = []
    missing: list[str] = []
    elevation_count: int = 0
    validation: StructureValidationOut | None = None


class StructureOut(BaseModel):
    project_id: str
    current: StructureVersionOut | None
    versions: list[dict]
    latest_confirmed_id: str | None


class StructureSaveIn(BaseModel):
    geometry: dict
    notes: str | None = Field(default=None, max_length=2000)
    confirm: bool = False


class AnalyzeIn(BaseModel):
    input_ids: list[str] | None = None
    rebuild: bool = False


class Rebuild3dIn(BaseModel):
    accept_preliminary: bool = False
    preserve_manual_edits: bool = True


class PhotoDetectionsPatchOut(BaseModel):
    input: InputOut
    structure_version: StructureVersionOut | None = None


# ------------------------------------------------------------------ elevations
STYLE_KEYS = (
    "modern",
    "contemporary",
    "minimalist",
    "luxury",
    "traditional_indian",
    "neo_classical",
    "industrial",
    "tropical",
    "scandinavian",
    "premium_duplex",
    "modern_traditional",
    "budget_friendly",
    "premium_villa",
)


class GeneratePreferences(BaseModel):
    palette: dict[str, str] | None = None
    materials: dict[str, str] | None = None
    facade_zones: dict[str, dict[str, str]] | None = None
    budget: Literal["budget", "standard", "premium", "luxury"] | None = None
    budget_tier: Literal["budget", "standard", "premium", "luxury"] | None = None
    floors: int | None = Field(default=None, ge=1, le=20)
    facing: Literal[
        "North", "South", "East", "West", "North-East", "South-East", "South-West", "North-West",
        "north", "south", "east", "west", "north_east", "south_east", "south_west", "north_west",
    ] | None = None
    colour_mood: Literal["light", "dark", "warm", "earthy"] | None = None
    balcony: Literal["yes", "no", "any"] | None = None
    style_pack: Literal[
        "tamil_traditional_inspired",
        "modern_indian_minimal",
        "contemporary_box",
        "colonial_arch",
    ] | None = None
    balcony_treatment: Literal["glass", "metal", "solid", "jaali"] | None = None
    facade_treatment: Literal[
        "fins", "louvers", "jaali", "cladding", "frames", "minimal",
        "pilasters", "cornice", "pergola", "chajja", "bands",
        "planter_box", "exterior_light", "feature_wall", "parapet_decor",
    ] | None = None
    lighting: dict[str, Any] | None = None
    notes: str | None = Field(default=None, max_length=2000)

    @model_validator(mode="after")
    def _sync_budget_and_balcony(self):
        if not self.budget and self.budget_tier:
            self.budget = self.budget_tier
        return self


class GenerateIn(BaseModel):
    styles: list[Literal[STYLE_KEYS]] = Field(min_length=1, max_length=13)  # type: ignore[valid-type]
    count: int = Field(default=6, ge=1, le=12)
    preferences: GeneratePreferences = Field(default_factory=GeneratePreferences)
    structure_version_id: str | None = None
    allow_preliminary: bool = False


class ElevationVersionOut(ORM):
    id: str
    version_number: int
    design: dict
    change_summary: str | None
    has_snapshot: bool = False
    has_concept: bool = False
    home_scene: dict | None = None
    created_at: datetime
    created_by: str


class ElevationOut(ORM):
    id: str
    project_id: str
    structure_version_id: str
    structure_version_number: int | None = None
    structure_outdated: bool = False
    requires_review: bool = False
    name: str
    style: str
    status: str
    shared: bool = False
    is_favorite: bool = False
    favorite_count: int = 0
    user_feedback: Literal["like", "dislike"] | None = None
    current_version: ElevationVersionOut | None = None
    version_count: int = 0
    created_at: datetime
    updated_at: datetime


class ElevationSaveIn(BaseModel):
    design: dict
    change_summary: str = Field(min_length=2, max_length=500)
    resolves_comment_id: str | None = None
    clean_text = field_validator("change_summary")(lambda cls, v: _clean(v))


class ElevationPatch(BaseModel):
    name: str = Field(min_length=2, max_length=200)
    clean_text = field_validator("name")(lambda cls, v: _clean(v))


class DecisionIn(BaseModel):
    decision: Literal["approved", "rejected"]
    note: str | None = Field(default=None, max_length=2000)
    clean_text = field_validator("note")(lambda cls, v: _clean(v))


class CopilotRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    prompt: str = Field(min_length=3, max_length=800)
    current_design: ElevationDesign
    facade_scope: Literal["front", "all"] = "front"
    budget_tier: Literal["budget", "standard", "premium", "luxury", "economy"] = Field(
        default="standard",
        validation_alias=AliasChoices("budget_tier", "budget"),
    )
    creativity_level: Literal["balanced", "bold"] = "balanced"
    confirmed_intent: dict[str, Any] | None = None
    mode: Literal["auto", "llm", "rules"] = "auto"

    @field_validator("budget_tier")
    @classmethod
    def _normalize_budget(cls, v: str) -> str:
        return "budget" if v == "economy" else v

    @property
    def budget(self) -> str:
        return self.budget_tier

    @field_validator("prompt")
    @classmethod
    def _clean_prompt(cls, v: str) -> str:
        cleaned = _clean(v) or ""
        if len(cleaned) < 3:
            raise ValueError("Prompt must be at least 3 characters")
        return cleaned


class CopilotChangeItem(BaseModel):
    category: str
    description: str
    facade: str | None = None


class CopilotResponse(BaseModel):
    proposed_design: ElevationDesign
    lighting_mood: Literal["daylight", "golden_hour", "dusk"] | None = None
    summary: str
    changes: list[CopilotChangeItem] = []
    warnings: list[str] = []
    engine: str = "deterministic_architectural_v1"
    intent_source: Literal["llm", "rules"] = "rules"
    understood_intent: dict[str, Any] | None = None


class CopilotParseRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    prompt: str = Field(min_length=3, max_length=800)
    facade_scope: Literal["front", "all"] = "front"
    budget_tier: Literal["budget", "standard", "premium", "luxury", "economy"] = Field(
        default="standard",
        validation_alias=AliasChoices("budget_tier", "budget"),
    )
    mode: Literal["auto", "llm", "rules"] = "auto"

    @field_validator("budget_tier")
    @classmethod
    def _normalize_parse_budget(cls, v: str) -> str:
        return "budget" if v == "economy" else v

    @field_validator("prompt")
    @classmethod
    def _clean_parse_prompt(cls, v: str) -> str:
        cleaned = _clean(v) or ""
        if len(cleaned) < 3:
            raise ValueError("Prompt must be at least 3 characters")
        return cleaned


class CopilotParseResponse(BaseModel):
    understood_intent: dict[str, Any]
    intent_source: Literal["llm", "rules"]
    warnings: list[str] = []
    allowed_catalog: dict[str, list[str]] | None = None


class PhotorealRenderRequest(BaseModel):
    snapshot_data_url: str = Field(min_length=32, max_length=20_000_000)
    depth_image_base64: str | None = Field(default=None, max_length=20_000_000)
    normal_image_base64: str | None = Field(default=None, max_length=20_000_000)
    lighting_mood: Literal["daylight", "golden_hour", "dusk"] = "daylight"
    environment_preset: Literal[
        "indian_residential",
        "tropical_garden",
        "urban_modern",
        "minimal_courtyard",
    ] = "indian_residential"
    control_strength: float = Field(default=0.82, ge=0.65, le=0.95)
    custom_notes: str | None = Field(default=None, max_length=400)
    clean_text = field_validator("custom_notes")(lambda cls, v: _clean(v))


class PhotorealRenderOut(BaseModel):
    id: str
    elevation_id: str
    source_snapshot_url: str
    photoreal_url: str
    lighting_mood: str
    environment_preset: str
    control_strength: float
    engine: str
    prompt_used: str
    structure_lock_note: str
    conditioning_maps: list[str] = []
    created_at: str


class StyleTransferRequest(BaseModel):
    image_data_url: str = Field(min_length=32, max_length=14_500_000)
    current_design: ElevationDesign
    facade_scope: Literal["front", "all"] = "front"
    intensity: Literal["subtle", "balanced", "bold"] = "balanced"


class MatchedMaterialOut(BaseModel):
    zone: str
    material_id: str
    label: str
    hex: str


class StyleTransferResponse(BaseModel):
    extracted_palette: list[str]
    inferred_style: str
    matched_materials: list[MatchedMaterialOut]
    proposed_design: ElevationDesign
    lighting_mood: Literal["daylight", "golden_hour", "dusk"]
    summary: str
    changes: list[CopilotChangeItem] = []
    warnings: list[str] = []
    engine: str = "style_dna_local_v1"


class FacadeAdvisorRequest(BaseModel):
    current_design: ElevationDesign
    facing_direction: Literal[
        "North",
        "South",
        "East",
        "West",
        "North-East",
        "South-East",
        "South-West",
        "North-West",
    ] = "East"
    climate_zone: Literal["hot_humid", "hot_dry", "composite", "moderate"] = "hot_humid"


class AdvisorRecommendation(BaseModel):
    id: str
    severity: Literal["warning", "tip", "info"]
    title: str
    reason: str
    quick_fix_prompt: str | None = None


class FacadeAdvisorResponse(BaseModel):
    sun_shading_score: int = Field(ge=0, le=100)
    visual_balance_score: int = Field(ge=0, le=100)
    finish_tier: Literal["Economy", "Standard", "Luxury"]
    summary: str
    recommendations: list[AdvisorRecommendation] = []


class ZoneOptionOut(BaseModel):
    id: str
    label: str
    description: str
    budget_tier: Literal["low", "medium", "high"]
    preview_symbol: str
    preview_swatch: str


class ZoneDefinitionOut(BaseModel):
    id: str
    label: str
    description: str
    band_rule: str
    design_zones: list[str]
    controlled_types: list[str]
    options: list[ZoneOptionOut]


class ApplyZoneIn(BaseModel):
    zone: Literal["ground_floor", "entrance", "windows", "balcony", "parapet", "roof", "columns"]
    option_id: str = Field(min_length=2, max_length=80)
    facade: Literal["front", "all"] = "front"


class MixDesignsIn(BaseModel):
    base_id: str = Field(min_length=2, max_length=80)
    donor_id: str = Field(min_length=2, max_length=80)
    zones: list[Literal["ground_floor", "entrance", "windows", "balcony", "parapet", "roof", "columns"]] = Field(min_length=1)
    facade: Literal["front", "all"] = "front"


class DroppedElementOut(BaseModel):
    reason: str
    element: dict[str, Any]


class MixDesignsOut(BaseModel):
    version: ElevationVersionOut
    dropped: list[DroppedElementOut] = []


class ElevationFeedbackIn(BaseModel):
    value: Literal["like", "dislike"]


class ElevationFeedbackOut(ORM):
    id: str
    elevation_id: str
    recipe_id: str | None = None
    value: Literal["like", "dislike"]
    created_at: datetime


class SaveTemplateIn(BaseModel):
    name: str = Field(min_length=2, max_length=160)
    clean_text = field_validator("name")(lambda cls, v: _clean(v))


class DesignTemplateOut(ORM):
    id: str
    owner_id: str
    name: str
    recipe_params: dict[str, Any]
    zone_choices: dict[str, Any]
    custom_elements: list[dict[str, Any]]
    created_at: datetime


class ApplyTemplateOut(BaseModel):
    elevation: ElevationOut
    version: ElevationVersionOut
    dropped: list[DroppedElementOut] = []


# ------------------------------------------------------------------ comments / notifications / jobs
class CommentIn(BaseModel):
    body: str = Field(min_length=1, max_length=5000)
    elevation_id: str | None = None
    kind: Literal["comment", "modification_request"] = "comment"
    clean_text = field_validator("body")(lambda cls, v: _clean(v))


class CommentOut(ORM):
    id: str
    project_id: str
    elevation_id: str | None
    elevation_version_id: str | None
    author_id: str
    author_name: str = ""
    author_role: str = ""
    kind: str
    body: str
    status: str
    created_at: datetime
    resolved_at: datetime | None


class NotificationOut(ORM):
    id: str
    type: str
    title: str
    body: str
    link: str | None
    project_id: str | None
    read_at: datetime | None
    created_at: datetime


class JobOut(ORM):
    id: str
    project_id: str
    requested_by: str
    kind: str
    status: str
    params: dict
    result: dict | None
    error: str | None
    progress: float
    attempts: int
    created_at: datetime
    started_at: datetime | None
    finished_at: datetime | None


class MaterialOut(ORM):
    id: str
    code: str
    name: str
    category: str
    color_hex: str
    roughness: float
    metalness: float
    opacity: float
    texture: str
    texture_scale: float
    cost_tier: str
    description: str | None
    is_active: bool


class MaterialIn(BaseModel):
    code: str = Field(pattern=r"^[a-z0-9_]{3,60}$")
    name: str = Field(min_length=2, max_length=120)
    category: Literal["paint", "texture", "stone", "wood", "glass", "metal", "concrete", "tile", "cladding", "roofing"]
    color_hex: str = Field(pattern=r"^#[0-9A-Fa-f]{6}$")
    roughness: float = Field(default=0.8, ge=0, le=1)
    metalness: float = Field(default=0, ge=0, le=1)
    opacity: float = Field(default=1, ge=0.05, le=1)
    texture: Literal["none", "plaster", "stone", "stacked_stone", "wood", "wood_slat", "brick", "concrete", "tile",
                     "roof_tile", "standing_seam", "jaali", "marble"] = "none"
    texture_scale: float = Field(default=1, gt=0, le=10)
    cost_tier: Literal["budget", "standard", "premium", "luxury"] = "standard"
    description: str | None = Field(default=None, max_length=500)
    is_active: bool = True


# ------------------------------------------------------------------ admin
class AdminUserPatch(BaseModel):
    role: Literal["designer", "customer", "admin"] | None = None
    is_active: bool | None = None
    plan_code: str | None = None
    generation_limit_override: int | None = Field(default=None, ge=0, le=100000)
    subscription_status: Literal["active", "suspended", "cancelled"] | None = None


class PlanIn(BaseModel):
    code: str = Field(pattern=r"^[a-z0-9_]{2,40}$")
    name: str = Field(min_length=2, max_length=100)
    monthly_generation_limit: int = Field(ge=0, le=1000000)
    max_projects: int = Field(ge=0, le=1000000)
    price_cents: int = Field(default=0, ge=0)
    is_active: bool = True


class PlanOut(ORM):
    id: str
    code: str
    name: str
    monthly_generation_limit: int
    max_projects: int
    price_cents: int
    is_active: bool


class IssueIn(BaseModel):
    subject: str = Field(min_length=3, max_length=200)
    body: str = Field(min_length=3, max_length=5000)
    project_id: str | None = None
    clean_text = field_validator("subject", "body")(lambda cls, v: _clean(v))


class IssuePatch(BaseModel):
    status: Literal["open", "in_progress", "resolved"]
    admin_note: str | None = Field(default=None, max_length=5000)


# ------------------------------------------------------------------ interior studio
class InteriorRoomSchema(BaseModel):
    id: str = Field(min_length=1, max_length=64)
    name: str = Field(min_length=1, max_length=80)
    floor: int = Field(ge=0, le=60)
    room_type: Literal["living", "bedroom", "kitchen", "bath", "foyer", "study"] = "living"
    x: float
    z: float
    width: float = Field(gt=0.3, le=200)
    depth: float = Field(gt=0.3, le=200)
    wall_paint: str = Field(default="int_paint_ivory_silk", min_length=2, max_length=64)
    flooring: str = Field(default="int_floor_vitrified_beige", min_length=2, max_length=64)


class InteriorElementSchema(BaseModel):
    id: str = Field(min_length=1, max_length=64)
    symbol_id: str = Field(min_length=2, max_length=64)
    room_id: str | None = Field(default=None, max_length=64)
    floor: int = Field(default=0, ge=0, le=60)
    x_m: float
    z_m: float
    width: float = Field(gt=0.05, le=30)
    depth: float = Field(gt=0.05, le=30)
    height: float = Field(gt=0.01, le=20)
    rotation_deg: float = Field(default=0.0, ge=-360, le=360)
    material: str | None = Field(default=None, max_length=64)
    color: str | None = Field(default=None, pattern=r"^#[0-9A-Fa-f]{6}$")
    visible: bool = True
    locked: bool = False


class InteriorDesignIn(BaseModel):
    structure_version_id: str | None = None
    rooms: list[InteriorRoomSchema] = Field(max_length=120)
    elements: list[InteriorElementSchema] = Field(max_length=300)


class InteriorDesignOut(BaseModel):
    id: str
    project_id: str
    structure_version_id: str
    rooms: list[InteriorRoomSchema]
    elements: list[InteriorElementSchema]
    updated_by: str | None = None
    created_at: datetime
    updated_at: datetime


class InteriorAiFurnishIn(BaseModel):
    preset: Literal["Warm Modern Indian", "Chettinad Classic", "Minimalist Studio"] = "Warm Modern Indian"
    structure_version_id: str | None = None


class InteriorAiFurnishOut(BaseModel):
    interior: InteriorDesignOut
    summary: str


class InteriorSymbolOut(BaseModel):
    id: str
    label: str
    category: str
    width: float
    depth: float
    height: float
    default_material: str
    floor_hugging: bool
    ceiling_mounted: bool
    description: str


class InteriorCatalogOut(BaseModel):
    categories: list[str]
    symbols: list[InteriorSymbolOut]
    materials: list[MaterialOut]
    furnish_presets: list[str]
