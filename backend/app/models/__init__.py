"""SQLAlchemy ORM models.

Portable across PostgreSQL (production) and SQLite (local dev/tests):
UUID primary keys are stored as 36-char strings, JSON columns use the generic JSON type.
"""
from __future__ import annotations

from datetime import datetime

from sqlalchemy import (
    JSON,
    Boolean,
    CheckConstraint,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base, IdMixin, SoftDeleteMixin, TimestampMixin, UTCDateTime, utcnow

# --------------------------------------------------------------------------- enums (as string constants)
ROLE_DESIGNER = "designer"
ROLE_CUSTOMER = "customer"
ROLE_ADMIN = "admin"
ROLES = (ROLE_DESIGNER, ROLE_CUSTOMER, ROLE_ADMIN)

PROJECT_STATUSES = ("draft", "structure_review", "designing", "shared", "approved", "completed", "archived")
INPUT_KINDS = ("floor_plan", "photo", "model3d")
PROVENANCES = ("measured", "inferred", "user_confirmed", "model_import")
VERIFICATION_STATUSES = ("detected", "inferred", "confirmed", "unknown", "needs_review")
ELEVATION_STATUSES = ("draft", "shared", "changes_requested", "approved", "rejected")
JOB_STATUSES = ("queued", "running", "succeeded", "failed", "cancelled")
JOB_KINDS = ("structure_analysis", "elevation_batch", "concept_render")


class Role(Base):
    __tablename__ = "roles"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    description: Mapped[str] = mapped_column(String(255), default="")


class User(IdMixin, TimestampMixin, SoftDeleteMixin, Base):
    __tablename__ = "users"
    email: Mapped[str] = mapped_column(String(320), unique=True, index=True, nullable=False)
    password_hash: Mapped[str | None] = mapped_column(String(255), nullable=True)  # null = invited, no password yet
    full_name: Mapped[str] = mapped_column(String(200), nullable=False)
    phone: Mapped[str | None] = mapped_column(String(40))
    company: Mapped[str | None] = mapped_column(String(200))
    role_id: Mapped[int] = mapped_column(ForeignKey("roles.id"), nullable=False, index=True)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    email_verified_at: Mapped[datetime | None] = mapped_column(UTCDateTime())
    last_login_at: Mapped[datetime | None] = mapped_column(UTCDateTime())
    token_version: Mapped[int] = mapped_column(Integer, default=0, nullable=False)  # bump to revoke all sessions

    role: Mapped[Role] = relationship(lazy="joined")
    subscription: Mapped["Subscription | None"] = relationship(back_populates="user", uselist=False)

    @property
    def role_name(self) -> str:
        return self.role.name


class AuthToken(IdMixin, Base):
    """One-time / refresh tokens. Only a SHA-256 hash of the token is stored."""

    __tablename__ = "auth_tokens"
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False)
    purpose: Mapped[str] = mapped_column(String(32), nullable=False)  # refresh | verify_email | reset_password | invite
    token_hash: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    expires_at: Mapped[datetime] = mapped_column(UTCDateTime(), nullable=False)
    used_at: Mapped[datetime | None] = mapped_column(UTCDateTime())
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow, nullable=False)


class Plan(IdMixin, TimestampMixin, Base):
    __tablename__ = "plans"
    code: Mapped[str] = mapped_column(String(40), unique=True, nullable=False)
    name: Mapped[str] = mapped_column(String(100), nullable=False)
    monthly_generation_limit: Mapped[int] = mapped_column(Integer, nullable=False)
    max_projects: Mapped[int] = mapped_column(Integer, nullable=False)
    price_cents: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)


class Subscription(IdMixin, TimestampMixin, Base):
    __tablename__ = "subscriptions"
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), unique=True, nullable=False)
    plan_id: Mapped[str] = mapped_column(ForeignKey("plans.id"), nullable=False, index=True)
    status: Mapped[str] = mapped_column(String(20), default="active", nullable=False)  # active | suspended | cancelled
    generation_limit_override: Mapped[int | None] = mapped_column(Integer)
    current_period_start: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow, nullable=False)

    user: Mapped[User] = relationship(back_populates="subscription")
    plan: Mapped[Plan] = relationship(lazy="joined")


class Customer(IdMixin, TimestampMixin, SoftDeleteMixin, Base):
    __tablename__ = "customers"
    __table_args__ = (UniqueConstraint("designer_id", "email", name="uq_customers_designer_email"),)
    designer_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True, nullable=False)
    user_id: Mapped[str | None] = mapped_column(ForeignKey("users.id"), index=True)  # linked portal account
    full_name: Mapped[str] = mapped_column(String(200), nullable=False)
    email: Mapped[str] = mapped_column(String(320), nullable=False)
    phone: Mapped[str | None] = mapped_column(String(40))
    address: Mapped[str | None] = mapped_column(String(500))
    notes: Mapped[str | None] = mapped_column(Text)

    user: Mapped[User | None] = relationship(foreign_keys=[user_id])
    projects: Mapped[list["Project"]] = relationship(back_populates="customer")


class Project(IdMixin, TimestampMixin, SoftDeleteMixin, Base):
    __tablename__ = "projects"
    __table_args__ = (
        CheckConstraint("floors >= 1 AND floors <= 60", name="floors_range"),
        Index("ix_projects_designer_status", "designer_id", "status"),
    )
    designer_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True, nullable=False)
    customer_id: Mapped[str | None] = mapped_column(ForeignKey("customers.id"), index=True)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    location: Mapped[str | None] = mapped_column(String(300))
    building_type: Mapped[str] = mapped_column(String(40), default="residential", nullable=False)
    floors: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    plot_width: Mapped[float | None] = mapped_column(Float)
    plot_depth: Mapped[float | None] = mapped_column(Float)
    building_width: Mapped[float | None] = mapped_column(Float)  # front width (m)
    building_depth: Mapped[float | None] = mapped_column(Float)
    description: Mapped[str | None] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(30), default="draft", nullable=False)
    shared_with_customer_at: Mapped[datetime | None] = mapped_column(UTCDateTime())
    allow_customer_downloads: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)

    designer: Mapped[User] = relationship(foreign_keys=[designer_id], lazy="joined")
    customer: Mapped[Customer | None] = relationship(back_populates="projects", lazy="joined")
    inputs: Mapped[list["BuildingInput"]] = relationship(back_populates="project")
    structure: Mapped["BuildingStructure | None"] = relationship(back_populates="project", uselist=False)
    elevations: Mapped[list["Elevation"]] = relationship(back_populates="project")


class BuildingInput(IdMixin, TimestampMixin, SoftDeleteMixin, Base):
    __tablename__ = "building_inputs"
    project_id: Mapped[str] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"), index=True, nullable=False)
    uploaded_by: Mapped[str] = mapped_column(ForeignKey("users.id"), nullable=False)
    kind: Mapped[str] = mapped_column(String(20), nullable=False)  # floor_plan | photo | model3d
    view: Mapped[str] = mapped_column(String(30), default="other", nullable=False)  # ground_floor, front, left...
    original_filename: Mapped[str] = mapped_column(String(255), nullable=False)
    storage_key: Mapped[str] = mapped_column(String(500), unique=True, nullable=False)
    mime_type: Mapped[str] = mapped_column(String(100), nullable=False)
    file_format: Mapped[str] = mapped_column(String(10), nullable=False)
    size_bytes: Mapped[int] = mapped_column(Integer, nullable=False)
    sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    status: Mapped[str] = mapped_column(String(20), default="uploaded", nullable=False)  # uploaded|analyzing|analyzed|failed
    analysis: Mapped[dict | None] = mapped_column(JSON)
    error: Mapped[str | None] = mapped_column(Text)

    project: Mapped[Project] = relationship(back_populates="inputs")
    floor_plan: Mapped["FloorPlan | None"] = relationship(back_populates="building_input", uselist=False, cascade="all, delete-orphan")
    photograph: Mapped["BuildingPhotograph | None"] = relationship(back_populates="building_input", uselist=False, cascade="all, delete-orphan")


class FloorPlan(IdMixin, TimestampMixin, Base):
    __tablename__ = "floor_plans"
    building_input_id: Mapped[str] = mapped_column(ForeignKey("building_inputs.id", ondelete="CASCADE"), unique=True, nullable=False)
    project_id: Mapped[str] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"), index=True, nullable=False)
    page_number: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    total_pages: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    assigned_floor: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    orientation_deg: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    image_width: Mapped[int | None] = mapped_column(Integer)
    image_height: Mapped[int | None] = mapped_column(Integer)
    analysis_status: Mapped[str] = mapped_column(String(20), default="uploaded", nullable=False)
    detected_footprint: Mapped[dict | None] = mapped_column(JSON)
    detected_walls: Mapped[list | None] = mapped_column(JSON)
    detected_openings: Mapped[list | None] = mapped_column(JSON)
    detected_dimensions: Mapped[list | None] = mapped_column(JSON)
    scale_status: Mapped[str] = mapped_column(String(24), default="uncalibrated", nullable=False)  # uncalibrated | calibrated | relative_only
    confidence_summary: Mapped[dict | None] = mapped_column(JSON)

    building_input: Mapped[BuildingInput] = relationship(back_populates="floor_plan")
    calibrations: Mapped[list["ScaleCalibration"]] = relationship(back_populates="floor_plan", cascade="all, delete-orphan")


class BuildingPhotograph(IdMixin, TimestampMixin, Base):
    __tablename__ = "building_photographs"
    building_input_id: Mapped[str] = mapped_column(ForeignKey("building_inputs.id", ondelete="CASCADE"), unique=True, nullable=False)
    project_id: Mapped[str] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"), index=True, nullable=False)
    view_direction: Mapped[str] = mapped_column(String(40), default="other", nullable=False)
    classification_source: Mapped[str] = mapped_column(String(24), default="user", nullable=False)
    resolution_width: Mapped[int | None] = mapped_column(Integer)
    resolution_height: Mapped[int | None] = mapped_column(Integer)
    perspective_corrected: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    detected_features: Mapped[dict | None] = mapped_column(JSON)
    confidence_summary: Mapped[dict | None] = mapped_column(JSON)

    building_input: Mapped[BuildingInput] = relationship(back_populates="photograph")


class ScaleCalibration(IdMixin, TimestampMixin, Base):
    __tablename__ = "scale_calibrations"
    floor_plan_id: Mapped[str] = mapped_column(ForeignKey("floor_plans.id", ondelete="CASCADE"), index=True, nullable=False)
    project_id: Mapped[str] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"), index=True, nullable=False)
    method: Mapped[str] = mapped_column(String(30), nullable=False)  # two_point | drawing_scale | ocr_dimension | manual
    point1: Mapped[dict | None] = mapped_column(JSON)  # {"x": px, "y": px}
    point2: Mapped[dict | None] = mapped_column(JSON)
    pixel_distance: Mapped[float | None] = mapped_column(Float)
    real_distance_m: Mapped[float | None] = mapped_column(Float)
    input_unit: Mapped[str] = mapped_column(String(10), default="m", nullable=False)
    drawing_scale_ratio: Mapped[str | None] = mapped_column(String(20))  # e.g. 1:100
    page_width_mm: Mapped[float | None] = mapped_column(Float)
    page_height_mm: Mapped[float | None] = mapped_column(Float)
    meters_per_pixel: Mapped[float | None] = mapped_column(Float)
    scaled_width_m: Mapped[float | None] = mapped_column(Float)
    scaled_depth_m: Mapped[float | None] = mapped_column(Float)
    status: Mapped[str] = mapped_column(String(24), default="calibrated", nullable=False)  # calibrated | verified | needs_review
    confirmed_by: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))

    floor_plan: Mapped[FloorPlan] = relationship(back_populates="calibrations")


class BuildingStructure(IdMixin, TimestampMixin, Base):
    __tablename__ = "building_structures"
    project_id: Mapped[str] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"), unique=True, nullable=False)
    current_version_id: Mapped[str | None] = mapped_column(
        ForeignKey("structure_versions.id", use_alter=True, name="fk_structures_current_version"), nullable=True
    )

    project: Mapped[Project] = relationship(back_populates="structure")
    versions: Mapped[list["StructureVersion"]] = relationship(
        back_populates="structure", foreign_keys="StructureVersion.structure_id", order_by="StructureVersion.version_number"
    )
    current_version: Mapped["StructureVersion | None"] = relationship(foreign_keys=[current_version_id], post_update=True)


class StructureVersion(IdMixin, Base):
    """Immutable once confirmed. Edits always create a new version."""

    __tablename__ = "structure_versions"
    __table_args__ = (UniqueConstraint("structure_id", "version_number", name="uq_structure_versions_number"),)
    structure_id: Mapped[str] = mapped_column(ForeignKey("building_structures.id", ondelete="CASCADE"), index=True, nullable=False)
    version_number: Mapped[int] = mapped_column(Integer, nullable=False)
    status: Mapped[str] = mapped_column(String(20), default="draft", nullable=False)  # draft | confirmed
    source: Mapped[str] = mapped_column(String(30), nullable=False)  # project_fields | analysis | manual | model_import
    geometry: Mapped[dict] = mapped_column(JSON, nullable=False)
    notes: Mapped[str | None] = mapped_column(Text)
    created_by: Mapped[str] = mapped_column(ForeignKey("users.id"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow, nullable=False)
    confirmed_at: Mapped[datetime | None] = mapped_column(UTCDateTime())
    confirmed_by: Mapped[str | None] = mapped_column(ForeignKey("users.id"))

    structure: Mapped[BuildingStructure] = relationship(back_populates="versions", foreign_keys=[structure_id])
    measurements: Mapped[list["BuildingMeasurement"]] = relationship(back_populates="version", cascade="all, delete-orphan")
    validation: Mapped["StructureValidation | None"] = relationship(back_populates="version", uselist=False, cascade="all, delete-orphan")
    floors: Mapped[list["Floor"]] = relationship(back_populates="version", cascade="all, delete-orphan")
    footprints: Mapped[list["FootprintPolygon"]] = relationship(back_populates="version", cascade="all, delete-orphan")
    walls: Mapped[list["Wall"]] = relationship(back_populates="version", cascade="all, delete-orphan")
    openings: Mapped[list["Opening"]] = relationship(back_populates="version", cascade="all, delete-orphan")
    columns: Mapped[list["Column"]] = relationship(back_populates="version", cascade="all, delete-orphan")
    balconies: Mapped[list["Balcony"]] = relationship(back_populates="version", cascade="all, delete-orphan")
    staircases: Mapped[list["Staircase"]] = relationship(back_populates="version", cascade="all, delete-orphan")


class StructureAnalysis(IdMixin, TimestampMixin, Base):
    __tablename__ = "structure_analyses"
    project_id: Mapped[str] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"), index=True, nullable=False)
    status: Mapped[str] = mapped_column(String(24), default="ready", nullable=False)
    evidence_summary: Mapped[dict | None] = mapped_column(JSON)
    confidence_summary: Mapped[dict | None] = mapped_column(JSON)
    warnings: Mapped[list | None] = mapped_column(JSON)


class StructureValidation(IdMixin, TimestampMixin, Base):
    __tablename__ = "structure_validations"
    structure_version_id: Mapped[str] = mapped_column(
        ForeignKey("structure_versions.id", ondelete="CASCADE"), unique=True, nullable=False
    )
    status: Mapped[str] = mapped_column(String(24), default="needs_review", nullable=False)  # verified | needs_review | incomplete
    is_dimensionally_verified: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    tolerance_m: Mapped[float] = mapped_column(Float, default=0.02, nullable=False)
    warnings: Mapped[list | None] = mapped_column(JSON)
    checks: Mapped[dict | None] = mapped_column(JSON)

    version: Mapped[StructureVersion] = relationship(back_populates="validation")


class Floor(IdMixin, TimestampMixin, Base):
    __tablename__ = "floors"
    structure_version_id: Mapped[str] = mapped_column(ForeignKey("structure_versions.id", ondelete="CASCADE"), index=True, nullable=False)
    floor_index: Mapped[int] = mapped_column(Integer, nullable=False)
    label: Mapped[str] = mapped_column(String(80), default="", nullable=False)
    elevation_m: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    height_m: Mapped[float] = mapped_column(Float, default=3.1, nullable=False)
    unit: Mapped[str] = mapped_column(String(10), default="m", nullable=False)
    verification_status: Mapped[str] = mapped_column(String(24), default="inferred", nullable=False)
    confidence: Mapped[float | None] = mapped_column(Float)

    version: Mapped[StructureVersion] = relationship(back_populates="floors")


class FootprintPolygon(IdMixin, TimestampMixin, Base):
    __tablename__ = "footprint_polygons"
    structure_version_id: Mapped[str] = mapped_column(ForeignKey("structure_versions.id", ondelete="CASCADE"), index=True, nullable=False)
    floor_index: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    units: Mapped[str] = mapped_column(String(10), default="m", nullable=False)
    raw_vertices: Mapped[list | None] = mapped_column(JSON)
    vertices: Mapped[list] = mapped_column(JSON, nullable=False)
    courtyards: Mapped[list | None] = mapped_column(JSON)
    is_rectangular: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    area_sqm: Mapped[float | None] = mapped_column(Float)
    perimeter_m: Mapped[float | None] = mapped_column(Float)
    source_input_id: Mapped[str | None] = mapped_column(ForeignKey("building_inputs.id", ondelete="SET NULL"))
    verification_status: Mapped[str] = mapped_column(String(24), default="inferred", nullable=False)
    confidence: Mapped[float | None] = mapped_column(Float)

    version: Mapped[StructureVersion] = relationship(back_populates="footprints")


class Wall(IdMixin, TimestampMixin, Base):
    __tablename__ = "walls"
    structure_version_id: Mapped[str] = mapped_column(ForeignKey("structure_versions.id", ondelete="CASCADE"), index=True, nullable=False)
    floor_index: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    wall_code: Mapped[str] = mapped_column(String(60), nullable=False)
    kind: Mapped[str] = mapped_column(String(24), default="exterior", nullable=False)  # exterior | interior | projection
    x1: Mapped[float] = mapped_column(Float, nullable=False)
    z1: Mapped[float] = mapped_column(Float, nullable=False)
    x2: Mapped[float] = mapped_column(Float, nullable=False)
    z2: Mapped[float] = mapped_column(Float, nullable=False)
    thickness_m: Mapped[float] = mapped_column(Float, default=0.23, nullable=False)
    height_m: Mapped[float] = mapped_column(Float, default=3.1, nullable=False)
    unit: Mapped[str] = mapped_column(String(10), default="m", nullable=False)
    source_input_id: Mapped[str | None] = mapped_column(ForeignKey("building_inputs.id", ondelete="SET NULL"))
    verification_status: Mapped[str] = mapped_column(String(24), default="inferred", nullable=False)
    confidence: Mapped[float | None] = mapped_column(Float)

    version: Mapped[StructureVersion] = relationship(back_populates="walls")


class Opening(IdMixin, TimestampMixin, Base):
    __tablename__ = "openings"
    structure_version_id: Mapped[str] = mapped_column(ForeignKey("structure_versions.id", ondelete="CASCADE"), index=True, nullable=False)
    floor_index: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    wall_code: Mapped[str | None] = mapped_column(String(60))
    opening_code: Mapped[str] = mapped_column(String(60), nullable=False)
    facade: Mapped[str] = mapped_column(String(20), nullable=False)
    opening_type: Mapped[str] = mapped_column(String(30), nullable=False)
    opening_subtype: Mapped[str | None] = mapped_column(String(40))
    x_m: Mapped[float] = mapped_column(Float, nullable=False)
    width_m: Mapped[float] = mapped_column(Float, nullable=False)
    sill_m: Mapped[float] = mapped_column(Float, nullable=False)
    height_m: Mapped[float | None] = mapped_column(Float)
    height_known: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    unit: Mapped[str] = mapped_column(String(10), default="m", nullable=False)
    evidence_source: Mapped[str | None] = mapped_column(String(60))
    verification_status: Mapped[str] = mapped_column(String(24), default="inferred", nullable=False)
    confidence: Mapped[float | None] = mapped_column(Float)
    source_input_id: Mapped[str | None] = mapped_column(ForeignKey("building_inputs.id", ondelete="SET NULL"))

    version: Mapped[StructureVersion] = relationship(back_populates="openings")


class Column(IdMixin, TimestampMixin, Base):
    __tablename__ = "columns"
    structure_version_id: Mapped[str] = mapped_column(ForeignKey("structure_versions.id", ondelete="CASCADE"), index=True, nullable=False)
    floor_index: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    column_code: Mapped[str] = mapped_column(String(60), nullable=False)
    facade: Mapped[str] = mapped_column(String(20), default="front", nullable=False)
    x_m: Mapped[float] = mapped_column(Float, nullable=False)
    z_m: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    width_m: Mapped[float] = mapped_column(Float, nullable=False)
    depth_m: Mapped[float] = mapped_column(Float, nullable=False)
    height_m: Mapped[float | None] = mapped_column(Float)
    style: Mapped[str] = mapped_column(String(20), default="square", nullable=False)
    unit: Mapped[str] = mapped_column(String(10), default="m", nullable=False)
    verification_status: Mapped[str] = mapped_column(String(24), default="inferred", nullable=False)
    confidence: Mapped[float | None] = mapped_column(Float)
    source_input_id: Mapped[str | None] = mapped_column(ForeignKey("building_inputs.id", ondelete="SET NULL"))

    version: Mapped[StructureVersion] = relationship(back_populates="columns")


class Balcony(IdMixin, TimestampMixin, Base):
    __tablename__ = "balconies"
    structure_version_id: Mapped[str] = mapped_column(ForeignKey("structure_versions.id", ondelete="CASCADE"), index=True, nullable=False)
    floor_index: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    balcony_code: Mapped[str] = mapped_column(String(60), nullable=False)
    facade: Mapped[str] = mapped_column(String(20), default="front", nullable=False)
    x_m: Mapped[float] = mapped_column(Float, nullable=False)
    width_m: Mapped[float] = mapped_column(Float, nullable=False)
    depth_m: Mapped[float] = mapped_column(Float, nullable=False)
    unit: Mapped[str] = mapped_column(String(10), default="m", nullable=False)
    verification_status: Mapped[str] = mapped_column(String(24), default="inferred", nullable=False)
    confidence: Mapped[float | None] = mapped_column(Float)
    source_input_id: Mapped[str | None] = mapped_column(ForeignKey("building_inputs.id", ondelete="SET NULL"))

    version: Mapped[StructureVersion] = relationship(back_populates="balconies")


class Staircase(IdMixin, TimestampMixin, Base):
    __tablename__ = "staircases"
    structure_version_id: Mapped[str] = mapped_column(ForeignKey("structure_versions.id", ondelete="CASCADE"), index=True, nullable=False)
    position: Mapped[str] = mapped_column(String(30), nullable=False)
    width_m: Mapped[float] = mapped_column(Float, nullable=False)
    depth_m: Mapped[float] = mapped_column(Float, nullable=False)
    external: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    has_headroom: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    unit: Mapped[str] = mapped_column(String(10), default="m", nullable=False)
    verification_status: Mapped[str] = mapped_column(String(24), default="inferred", nullable=False)
    confidence: Mapped[float | None] = mapped_column(Float)
    source_input_id: Mapped[str | None] = mapped_column(ForeignKey("building_inputs.id", ondelete="SET NULL"))

    version: Mapped[StructureVersion] = relationship(back_populates="staircases")


class BuildingMeasurement(IdMixin, Base):
    __tablename__ = "building_measurements"
    __table_args__ = (UniqueConstraint("structure_version_id", "key", name="uq_measurements_version_key"),)
    structure_version_id: Mapped[str] = mapped_column(
        ForeignKey("structure_versions.id", ondelete="CASCADE"), index=True, nullable=False
    )
    key: Mapped[str] = mapped_column(String(60), nullable=False)
    value: Mapped[float | None] = mapped_column(Float)
    unit: Mapped[str] = mapped_column(String(10), default="m", nullable=False)
    entered_value: Mapped[float | None] = mapped_column(Float)
    entered_unit: Mapped[str | None] = mapped_column(String(10))
    measurement_source: Mapped[str | None] = mapped_column(String(24))  # measured | drawing | estimated | unknown
    verification_status: Mapped[str | None] = mapped_column(String(24))  # detected | inferred | confirmed | unknown | needs_review
    provenance: Mapped[str] = mapped_column(String(20), nullable=False)
    confidence: Mapped[float | None] = mapped_column(Float)
    source_input_id: Mapped[str | None] = mapped_column(ForeignKey("building_inputs.id", ondelete="SET NULL"))
    note: Mapped[str | None] = mapped_column(String(500))

    version: Mapped[StructureVersion] = relationship(back_populates="measurements")


class Material(IdMixin, TimestampMixin, Base):
    __tablename__ = "materials"
    code: Mapped[str] = mapped_column(String(60), unique=True, nullable=False)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    category: Mapped[str] = mapped_column(String(40), index=True, nullable=False)
    color_hex: Mapped[str] = mapped_column(String(7), nullable=False)
    roughness: Mapped[float] = mapped_column(Float, default=0.8, nullable=False)
    metalness: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    opacity: Mapped[float] = mapped_column(Float, default=1.0, nullable=False)
    texture: Mapped[str] = mapped_column(String(40), default="none", nullable=False)  # procedural pattern id
    texture_scale: Mapped[float] = mapped_column(Float, default=1.0, nullable=False)
    cost_tier: Mapped[str] = mapped_column(String(20), default="standard", nullable=False)
    description: Mapped[str | None] = mapped_column(String(500))
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)


class Elevation(IdMixin, TimestampMixin, SoftDeleteMixin, Base):
    __tablename__ = "elevations"
    __table_args__ = (Index("ix_elevations_project_status", "project_id", "status"),)
    project_id: Mapped[str] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"), index=True, nullable=False)
    structure_version_id: Mapped[str] = mapped_column(ForeignKey("structure_versions.id"), index=True, nullable=False)
    generation_job_id: Mapped[str | None] = mapped_column(ForeignKey("generation_jobs.id", ondelete="SET NULL"))
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    style: Mapped[str] = mapped_column(String(40), nullable=False)
    status: Mapped[str] = mapped_column(String(30), default="draft", nullable=False)
    current_version_id: Mapped[str | None] = mapped_column(
        ForeignKey("elevation_versions.id", use_alter=True, name="fk_elevations_current_version")
    )
    shared_at: Mapped[datetime | None] = mapped_column(UTCDateTime())
    created_by: Mapped[str] = mapped_column(ForeignKey("users.id"), nullable=False)

    project: Mapped[Project] = relationship(back_populates="elevations")
    structure_version: Mapped[StructureVersion] = relationship(lazy="joined")
    versions: Mapped[list["ElevationVersion"]] = relationship(
        back_populates="elevation", foreign_keys="ElevationVersion.elevation_id", order_by="ElevationVersion.version_number"
    )
    current_version: Mapped["ElevationVersion | None"] = relationship(foreign_keys=[current_version_id], post_update=True)


class ElevationVersion(IdMixin, Base):
    __tablename__ = "elevation_versions"
    __table_args__ = (UniqueConstraint("elevation_id", "version_number", name="uq_elevation_versions_number"),)
    elevation_id: Mapped[str] = mapped_column(ForeignKey("elevations.id", ondelete="CASCADE"), index=True, nullable=False)
    version_number: Mapped[int] = mapped_column(Integer, nullable=False)
    design: Mapped[dict] = mapped_column(JSON, nullable=False)
    change_summary: Mapped[str | None] = mapped_column(String(500))
    snapshot_key: Mapped[str | None] = mapped_column(String(500))  # PNG render of the 3D design (from the workspace)
    concept_image_key: Mapped[str | None] = mapped_column(String(500))  # AI photoreal concept preview (optional)
    created_by: Mapped[str] = mapped_column(ForeignKey("users.id"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow, nullable=False)

    elevation: Mapped[Elevation] = relationship(back_populates="versions", foreign_keys=[elevation_id])


class DesignChange(IdMixin, Base):
    __tablename__ = "design_changes"
    elevation_id: Mapped[str] = mapped_column(ForeignKey("elevations.id", ondelete="CASCADE"), index=True, nullable=False)
    from_version_id: Mapped[str | None] = mapped_column(ForeignKey("elevation_versions.id", ondelete="SET NULL"))
    to_version_id: Mapped[str] = mapped_column(ForeignKey("elevation_versions.id", ondelete="CASCADE"), nullable=False)
    changed_by: Mapped[str] = mapped_column(ForeignKey("users.id"), nullable=False)
    summary: Mapped[str] = mapped_column(String(500), nullable=False)
    diff: Mapped[dict] = mapped_column(JSON, nullable=False)
    resolves_comment_id: Mapped[str | None] = mapped_column(ForeignKey("comments.id", ondelete="SET NULL"))
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow, nullable=False)


class Favorite(IdMixin, Base):
    __tablename__ = "favorites"
    __table_args__ = (UniqueConstraint("user_id", "elevation_id", name="uq_favorites_user_elevation"),)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False)
    elevation_id: Mapped[str] = mapped_column(ForeignKey("elevations.id", ondelete="CASCADE"), index=True, nullable=False)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow, nullable=False)


class Comment(IdMixin, TimestampMixin, SoftDeleteMixin, Base):
    __tablename__ = "comments"
    project_id: Mapped[str] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"), index=True, nullable=False)
    elevation_id: Mapped[str | None] = mapped_column(ForeignKey("elevations.id", ondelete="CASCADE"), index=True)
    elevation_version_id: Mapped[str | None] = mapped_column(ForeignKey("elevation_versions.id", ondelete="SET NULL"))
    author_id: Mapped[str] = mapped_column(ForeignKey("users.id"), nullable=False)
    kind: Mapped[str] = mapped_column(String(30), default="comment", nullable=False)  # comment | modification_request
    body: Mapped[str] = mapped_column(Text, nullable=False)
    status: Mapped[str] = mapped_column(String(20), default="open", nullable=False)  # open | resolved
    resolved_at: Mapped[datetime | None] = mapped_column(UTCDateTime())

    author: Mapped[User] = relationship(lazy="joined")


class Approval(IdMixin, Base):
    __tablename__ = "approvals"
    elevation_id: Mapped[str] = mapped_column(ForeignKey("elevations.id", ondelete="CASCADE"), index=True, nullable=False)
    elevation_version_id: Mapped[str] = mapped_column(ForeignKey("elevation_versions.id", ondelete="CASCADE"), nullable=False)
    decided_by: Mapped[str] = mapped_column(ForeignKey("users.id"), nullable=False)
    decision: Mapped[str] = mapped_column(String(20), nullable=False)  # approved | rejected
    note: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow, nullable=False)

    decider: Mapped[User] = relationship(lazy="joined")


class Notification(IdMixin, Base):
    __tablename__ = "notifications"
    __table_args__ = (Index("ix_notifications_user_read", "user_id", "read_at"),)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    type: Mapped[str] = mapped_column(String(40), nullable=False)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    body: Mapped[str] = mapped_column(String(1000), default="")
    link: Mapped[str | None] = mapped_column(String(500))
    project_id: Mapped[str | None] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"))
    read_at: Mapped[datetime | None] = mapped_column(UTCDateTime())
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow, nullable=False, index=True)


class GenerationJob(IdMixin, TimestampMixin, Base):
    __tablename__ = "generation_jobs"
    __table_args__ = (Index("ix_generation_jobs_status_created", "status", "created_at"),)
    project_id: Mapped[str] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"), index=True, nullable=False)
    requested_by: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True, nullable=False)
    kind: Mapped[str] = mapped_column(String(30), nullable=False)
    status: Mapped[str] = mapped_column(String(20), default="queued", nullable=False)
    params: Mapped[dict] = mapped_column(JSON, default=dict, nullable=False)
    result: Mapped[dict | None] = mapped_column(JSON)
    error: Mapped[str | None] = mapped_column(Text)
    progress: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    attempts: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    started_at: Mapped[datetime | None] = mapped_column(UTCDateTime())
    finished_at: Mapped[datetime | None] = mapped_column(UTCDateTime())


class ActivityLog(IdMixin, Base):
    __tablename__ = "activity_logs"
    actor_id: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), index=True)
    project_id: Mapped[str | None] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"), index=True)
    action: Mapped[str] = mapped_column(String(60), nullable=False)
    entity_type: Mapped[str] = mapped_column(String(40), nullable=False)
    entity_id: Mapped[str | None] = mapped_column(String(36))
    details: Mapped[dict] = mapped_column(JSON, default=dict, nullable=False)
    ip_address: Mapped[str | None] = mapped_column(String(64))
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow, nullable=False, index=True)

    actor: Mapped[User | None] = relationship(lazy="joined")


class IssueReport(IdMixin, TimestampMixin, Base):
    __tablename__ = "issue_reports"
    reporter_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True, nullable=False)
    project_id: Mapped[str | None] = mapped_column(ForeignKey("projects.id", ondelete="SET NULL"))
    subject: Mapped[str] = mapped_column(String(200), nullable=False)
    body: Mapped[str] = mapped_column(Text, nullable=False)
    status: Mapped[str] = mapped_column(String(20), default="open", nullable=False)  # open | in_progress | resolved
    admin_note: Mapped[str | None] = mapped_column(Text)

    reporter: Mapped[User] = relationship(lazy="joined")


class DesignFeedback(IdMixin, Base):
    __tablename__ = "design_feedback"
    __table_args__ = (UniqueConstraint("user_id", "elevation_id", name="uq_design_feedback_user_elevation"),)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False)
    project_id: Mapped[str] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"), index=True, nullable=False)
    elevation_id: Mapped[str] = mapped_column(ForeignKey("elevations.id", ondelete="CASCADE"), index=True, nullable=False)
    recipe_id: Mapped[str | None] = mapped_column(String(40))
    value: Mapped[str] = mapped_column(String(16), nullable=False)  # like | dislike
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow, nullable=False)


class DesignTemplate(IdMixin, Base):
    __tablename__ = "design_templates"
    owner_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False)
    name: Mapped[str] = mapped_column(String(160), nullable=False)
    recipe_params: Mapped[dict] = mapped_column(JSON, default=dict, nullable=False)
    zone_choices: Mapped[dict] = mapped_column(JSON, default=dict, nullable=False)
    custom_elements: Mapped[list] = mapped_column(JSON, default=list, nullable=False)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow, nullable=False)


class InteriorDesign(IdMixin, TimestampMixin, Base):
    """Per-project interior layout & room finishes tied to a StructureVersion, isolated from exterior ElevationDesign."""

    __tablename__ = "interior_designs"
    __table_args__ = (UniqueConstraint("project_id", "structure_version_id", name="uq_interior_project_structure"),)
    project_id: Mapped[str] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"), index=True, nullable=False)
    structure_version_id: Mapped[str] = mapped_column(
        ForeignKey("structure_versions.id", ondelete="CASCADE"), index=True, nullable=False
    )
    rooms_json: Mapped[list] = mapped_column(JSON, default=list, nullable=False)
    elements_json: Mapped[list] = mapped_column(JSON, default=list, nullable=False)
    updated_by: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
