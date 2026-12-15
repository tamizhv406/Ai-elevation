// Shared domain types — mirror backend/app/schemas (api.py, geometry.py).

export type Role = "designer" | "customer" | "admin";
export type Provenance = "measured" | "inferred" | "user_confirmed" | "model_import";
export type VerificationStatus = "detected" | "inferred" | "confirmed" | "unknown" | "needs_review";
export type DimensionUnit = "m" | "cm" | "mm";
export type DimensionSourceType =
  | "measured"
  | "floor_plan"
  | "user_entered"
  | "ai_inferred"
  | "unknown"
  | "drawing"
  | "estimated";
export type DimensionVerificationStatus = "unverified" | "needs_review" | "confirmed";
export type OpeningSubtype =
  | "main_entrance_door"
  | "internal_door"
  | "sliding_door"
  | "single_window"
  | "double_window"
  | "sliding_window"
  | "ventilation_opening"
  | "balcony_opening"
  | "large_facade_opening";
export type Facade = "front" | "rear" | "left" | "right";
export const FACADES: Facade[] = ["front", "rear", "left", "right"];

export interface Usage {
  plan: string;
  plan_name: string;
  status: string;
  generation_limit: number;
  generations_used: number;
  max_projects: number;
  projects_used: number;
  period_start: string;
}

export interface User {
  id: string;
  email: string;
  full_name: string;
  phone: string | null;
  company: string | null;
  role: Role;
  is_active: boolean;
  email_verified: boolean;
  created_at: string;
  last_login_at: string | null;
  usage?: Usage;
}

export interface AuthResponse {
  user: User;
  access_token: string;
  refresh_token: string;
  token_type: string;
  expires_in: number;
}

export interface Message {
  message: string;
  dev_token?: string | null;
}

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  page_size: number;
}

export interface Customer {
  id: string;
  full_name: string;
  email: string;
  phone: string | null;
  address: string | null;
  notes: string | null;
  has_portal_access: boolean;
  portal_activated: boolean;
  project_count: number;
  created_at: string;
}

export type ProjectStatus = "draft" | "structure_review" | "designing" | "shared" | "approved" | "completed" | "archived";
export const BUILDING_TYPES = [
  "residential", "villa", "apartment", "commercial", "mixed_use", "office", "retail", "institutional", "other",
] as const;
export type BuildingType = (typeof BUILDING_TYPES)[number];

export interface Project {
  id: string;
  name: string;
  customer_id: string | null;
  customer_name: string | null;
  designer_name: string | null;
  location: string | null;
  building_type: BuildingType;
  floors: number;
  plot_width: number | null;
  plot_depth: number | null;
  building_width: number | null;
  building_depth: number | null;
  description: string | null;
  status: ProjectStatus;
  shared_with_customer: boolean;
  allow_customer_downloads: boolean;
  elevation_count: number;
  input_count: number;
  approved_elevation_id: string | null;
  thumbnail_version_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface ProjectInput {
  name: string;
  customer_id?: string | null;
  location?: string | null;
  building_type: BuildingType;
  floors: number;
  plot_width?: number | null;
  plot_depth?: number | null;
  building_width?: number | null;
  building_depth?: number | null;
  description?: string | null;
}

export type InputKind = "floor_plan" | "photo" | "model3d";

export interface AnalysisValue {
  value: number | string;
  provenance: Provenance;
  confidence?: number;
  note?: string;
}

export type PhotoBoxType = "door" | "window" | "balcony";
export type PhotoBoxProvenance = "IMAGE_DERIVED" | "USER_ENTERED";

export interface PhotoOverlayBox {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  type: PhotoBoxType;
  floor: number;
  provenance: PhotoBoxProvenance;
  confidence?: number;
  modified?: boolean;
  occluded_inferred?: boolean;
}

export interface PhotoFacadeBox {
  x0_frac: number;
  y0_frac: number;
  x1_frac: number;
  y1_frac: number;
}

export interface PhotoDetectionBoxPatch {
  id?: string;
  x: number;
  y: number;
  w: number;
  h: number;
  type: PhotoBoxType;
  floor: number;
  provenance?: PhotoBoxProvenance;
  confidence?: number;
  modified?: boolean;
  occluded_inferred?: boolean;
}

export type ScaleReferenceKind = "facade_width" | "building_height" | "door_height" | "floor_height";
export type ScaleReferenceSource = "user" | "assumed_standard_door";

export interface ScaleReference {
  kind: ScaleReferenceKind;
  value_m: number;
  source: ScaleReferenceSource;
}

export interface PhotoDimensionsPayload {
  width_m: number | null;
  height_m: number | null;
  floors: number;
  floor_height_m: number | null;
  scale_source: "user" | "assumed_standard_door" | "uncalibrated";
  scale_kind?: ScaleReferenceKind | null;
  scale_value_m?: number | null;
  provenance?: Provenance | null;
  confidence: number;
  error_hint_percent: number;
  depth_m: null;
  depth_note: string;
  note?: string | null;
}

export interface PhotoDetectionsPatchRequest {
  boxes: PhotoDetectionBoxPatch[];
  facade_box?: PhotoFacadeBox | null;
  scale_reference?: ScaleReference | null;
  resync_structure?: boolean;
}

export interface PhotoDetectionsPatchResponse {
  input: BuildingInput;
  structure_version?: StructureVersion | null;
}

export interface Analysis {
  method?: string;
  summary?: string;
  findings?: Record<string, unknown> & {
    width?: AnalysisValue;
    depth?: AnalysisValue;
    height?: AnalysisValue;
    floor_count?: AnalysisValue;
    openings?: unknown[];
    overlay_boxes?: PhotoOverlayBox[];
    detected_facade_box?: PhotoFacadeBox & { x0?: number; y0?: number; x1?: number; y1?: number };
    confidence_score?: number;
    quality_warnings?: string[];
    analysis_engine?: string;
    dimensions?: PhotoDimensionsPayload | null;
  };
  dimensions?: PhotoDimensionsPayload | null;
  warnings?: string[];
  overlay_key?: string | null;
  params?: Record<string, unknown>;
}

export interface FloorPlanMeta {
  id: string;
  building_input_id: string;
  page_number: number;
  total_pages: number;
  assigned_floor: number;
  orientation_deg: number;
  image_width: number | null;
  image_height: number | null;
  analysis_status: string;
  scale_status: "uncalibrated" | "calibrated" | "relative_only";
  detected_footprint?: {
    raw_polygon_norm?: [number, number][];
    polygon_norm?: [number, number][];
    polygon_m?: [number, number][];
    courtyards_norm?: [number, number][][];
    rectangularity?: number;
    is_rectangular?: boolean;
  } | null;
  detected_walls?: Record<string, unknown>[] | null;
  detected_openings?: Record<string, unknown>[] | null;
  detected_dimensions?: { text: string; value_m: number; unit: string; confidence?: number; center_norm?: [number, number] }[] | null;
  confidence_summary?: Record<string, unknown> | null;
  latest_calibration?: ScaleCalibration | null;
}

export interface ScaleCalibration {
  id: string;
  floor_plan_id: string;
  method: "two_point" | "drawing_scale" | "ocr_dimension" | "manual";
  point1: { x: number; y: number } | null;
  point2: { x: number; y: number } | null;
  pixel_distance: number | null;
  real_distance_m: number | null;
  input_unit: DimensionUnit;
  drawing_scale_ratio: string | null;
  page_width_mm: number | null;
  page_height_mm: number | null;
  meters_per_pixel: number | null;
  scaled_width_m: number | null;
  scaled_depth_m: number | null;
  status: string;
}

export interface PhotographMeta {
  id: string;
  building_input_id: string;
  view_direction: string;
  classification_source: string;
  resolution_width: number | null;
  resolution_height: number | null;
  perspective_corrected: boolean;
  detected_features?: Record<string, unknown> | null;
  confidence_summary?: Record<string, unknown> | null;
}

export interface BuildingInput {
  id: string;
  project_id: string;
  kind: InputKind;
  view: string;
  original_filename: string;
  mime_type: string;
  file_format: string;
  size_bytes: number;
  status: "uploaded" | "analyzing" | "analyzed" | "failed";
  analysis: Analysis | null;
  error: string | null;
  floor_plan?: FloorPlanMeta | null;
  photograph?: PhotographMeta | null;
  created_at: string;
}

// ------------------------------------------------------------------ geometry
export interface DimensionMeta {
  value: number | null;
  unit: DimensionUnit;
  entered_value: number | null;
  source_type: DimensionSourceType;
  status: VerificationStatus | DimensionVerificationStatus;
}

export interface WallSegment {
  id: string;
  floor: number;
  kind: "exterior" | "interior" | "projection";
  x1: number;
  z1: number;
  x2: number;
  z2: number;
  thickness: number;
  height?: number | null;
  provenance: Provenance;
  verification_status?: VerificationStatus;
  confidence?: number | null;
}

export interface Floor {
  index: number;
  height: number;
  label: string;
  elevation?: number | null;
  footprint_polygon?: [number, number][];
  verification_status?: VerificationStatus;
  plan_verified?: boolean;
  source_input_id?: string | null;
}
export type RoofType = "flat" | "gable" | "hip" | "shed";
export interface Roof {
  type: RoofType;
  pitch_deg: number;
  overhang: number;
  parapet_height: number;
}
export type OpeningType = "door" | "window" | "garage" | "ventilator" | "opening";
export interface Opening {
  id: string;
  facade: Facade;
  floor: number;
  type: OpeningType;
  x: number;
  width: number;
  sill: number;
  height: number;
  provenance: Provenance;
  subtype?: OpeningSubtype | null;
  wall_id?: string | null;
  height_known?: boolean;
  swing_direction?: string | null;
  verification_status?: VerificationStatus;
  evidence_source?: string | null;
  confidence?: number | null;
}
export interface Balcony {
  id: string;
  facade: Facade;
  floor: number;
  x: number;
  width: number;
  depth: number;
  kind?: "projected" | "recessed";
  has_supports?: boolean;
  provenance: Provenance;
  verification_status?: VerificationStatus;
}
export interface Staircase {
  position: "front_left" | "front_right" | "rear_left" | "rear_right" | "center" | "external_side";
  shape?: "straight" | "l_shaped" | "u_shaped";
  width: number;
  depth: number;
  x?: number | null;
  z?: number | null;
  external?: boolean;
  has_headroom?: boolean;
  stairwell_opening?: boolean;
  provenance: Provenance;
  verification_status?: VerificationStatus;
}
export interface Pillar {
  id: string;
  facade: Facade;
  floor: number;
  x: number;
  width: number;
  depth: number;
  offset: number;
  height?: number | null;
  style: "square" | "rectangular" | "round";
  align_floors?: boolean;
  provenance: Provenance;
  verification_status?: VerificationStatus;
}
export interface Porch {
  id: string;
  facade: Facade;
  x: number;
  width: number;
  depth: number;
  height?: number | null;
  roof_type: "flat" | "sloped";
  pillar_count: number;
  has_steps: boolean;
  provenance: Provenance;
  verification_status?: VerificationStatus;
}
export interface StructureGeometry {
  units: "m";
  width: number;
  depth: number;
  plinth_height: number;
  wall_thickness?: number;
  floors: Floor[];
  roof: Roof;
  footprint_polygon?: [number, number][];
  raw_footprint_polygon?: [number, number][];
  courtyards?: [number, number][][];
  walls?: WallSegment[];
  openings: Opening[];
  balconies: Balcony[];
  pillars?: Pillar[];
  porches?: Porch[];
  staircase: Staircase | null;
  provenance: Record<string, Provenance>;
  dimension_meta?: Record<string, DimensionMeta>;
  scale_calibrated?: boolean;
  width_known?: boolean;
  depth_known?: boolean;
  site_width?: number | null;
  site_depth?: number | null;
  site_width_known?: boolean;
  site_depth_known?: boolean;
  blueprint_specs?: {
    project_title?: string | null;
    site_bounds_text?: string | null;
    site_width_m?: number | null;
    site_depth_m?: number | null;
    specified_walls?: number | null;
    specified_rooms?: number | null;
    specified_doors?: number | null;
    specified_windows?: number | null;
    drawing_scale?: string | null;
    sheet?: string | null;
    paper_scaled_width_m?: number | null;
    paper_scaled_depth_m?: number | null;
  } | null;
  has_3d_model?: boolean;
  preliminary?: boolean;
  validation_status?: VerificationStatus;
}

export interface StructureValidationReport {
  status: "verified" | "needs_review" | "incomplete";
  is_dimensionally_verified: boolean;
  tolerance_m: number;
  warnings: { code: string; message: string; action?: string; label?: string }[];
  checks: Record<string, unknown>;
}

export interface Measurement {
  key: string;
  value: number | null;
  unit: string;
  provenance: Provenance;
  confidence: number | null;
  source_input_id: string | null;
  note: string | null;
}

export interface StructureVersion {
  id: string;
  version_number: number;
  status: "draft" | "confirmed";
  source: string;
  geometry: StructureGeometry;
  home_scene?: Record<string, unknown> | null;
  notes: string | null;
  created_at: string;
  confirmed_at: string | null;
  measurements: Measurement[];
  missing: string[];
  elevation_count: number;
  validation?: StructureValidationReport | null;
}

export interface StructureSummary {
  project_id: string;
  current: StructureVersion | null;
  versions: { id: string; version_number: number; status: string; source: string; created_at: string; confirmed_at: string | null }[];
  latest_confirmed_id: string | null;
}

// ------------------------------------------------------------------ design
export const ZONES = [
  "walls_primary", "walls_secondary", "accent", "plinth", "parapet", "window_frames", "glass", "railing", "roof", "door", "trim",
] as const;
export type Zone = (typeof ZONES)[number];

export type ElementType =
  | "vertical_fins" | "horizontal_louvers" | "cladding_panel" | "frame_box" | "cornice"
  | "canopy" | "pergola" | "jaali_screen" | "pilaster" | "band"
  | "planter_box" | "exterior_light" | "feature_wall" | "parapet_decor"
  | "arched_portal" | "wall_sconce" | "cnc_screen" | "sloped_chajja"
  | "corner_pilaster" | "green_wall" | "nameplate_plaque"
  | "compound_wall_gate" | "parking_pergola" | "rooftop_solar_array"
  | "water_tank_screen" | "ac_louver_screen" | "balcony_planter_greens" | "gate_pillar_lamp";

export interface DesignElement {
  id: string;
  type: ElementType;
  facade: Facade;
  x: number;
  width: number;
  y: number;
  height: number;
  depth: number;
  material: string;
  color?: string | null;
  rotation_deg?: number;
  count?: number | null;
  variant?: string | null;
  requires_review?: boolean;
  visible?: boolean;
  locked?: boolean;
  floor?: number | null;
  spacing_m?: number | null;
  lattice_density?: number | null;
  frame_thickness?: number | null;
  bracket_style?: "minimal" | "cantilever" | "gusset" | "none" | null;
  surface_treatment?: "flush" | "slotted" | "recessed" | "ribbed" | null;
}

export interface RoofOverride {
  profile?: RoofType;
  pitch_deg?: number;
  overhang_m?: number;
  fascia_material?: string | null;
  roof_material?: string | null;
  soffit_material?: string | null;
  ridge_trim?: boolean;
}

export type ParapetStyle = "solid" | "stepped" | "louvered" | "glass_railing" | "perforated";

export interface ParapetConfig {
  style?: ParapetStyle;
  height_m?: number;
  coping_cap?: boolean;
  coping_material?: string | null;
  terrace_railing_style?: BalconyStyle;
  terrace_railing_material?: string | null;
}

export interface Lighting {
  facade_uplights: boolean;
  cove_lighting: boolean;
  color_temperature_k: number;
  intensity: number;
}

export type BalconyStyle = "glass" | "metal" | "solid" | "jaali";
export type Budget = "budget" | "standard" | "premium" | "luxury";

export interface ElevationDesign {
  schema_version: number;
  style: string;
  design_language?: string | null;
  concept_title?: string | null;
  recipe_id?: string | null;
  recipe_name?: string | null;
  variant_seed: number;
  palette: Partial<Record<Zone, string>>;
  zones: Record<Zone, string>;
  facade_zones?: Partial<Record<Facade, Partial<Record<Zone, string>>>>;
  elements: DesignElement[];
  balcony_style: BalconyStyle;
  lighting: Lighting;
  budget: Budget;
  rationale: string;
  structural_review_notes?: string[];
  roof_override?: RoofOverride | null;
  parapet_config?: ParapetConfig | null;
}

export type ElevationStatus = "draft" | "shared" | "changes_requested" | "approved" | "rejected";

export interface ElevationVersion {
  id: string;
  version_number: number;
  design: ElevationDesign;
  change_summary: string | null;
  has_snapshot: boolean;
  has_concept: boolean;
  created_at: string;
  created_by: string;
}

export type CopilotFacadeScope = "front" | "all";
export type CopilotBudgetTier = Budget;
export type CopilotLightingMood = "daylight" | "golden_hour" | "dusk";
export type CopilotCreativityLevel = "balanced" | "bold";

export interface IntentElementAdd {
  symbol_id: string;
  facade: Facade;
  zone: CustomizeZoneId | string;
}

export interface DesignIntent {
  style: string | null;
  colour_mood: ColourMood | null;
  materials: Record<string, string>;
  balcony_style: BalconyStyle | null;
  budget_tier: "low" | "medium" | "high" | null;
  add_elements: IntentElementAdd[];
  remove_element_types: string[];
  lighting_mood?: CopilotLightingMood | null;
  roof_profile?: RoofType | null;
  parapet_style?: ParapetStyle | null;
  notes: string;
  clarifying_question: string | null;
  language_detected: "en" | "ta" | "tanglish" | "other";
}

export type CopilotIntentSource = "llm" | "rules";

export interface CopilotParseRequest {
  prompt: string;
  facade_scope?: CopilotFacadeScope;
  budget_tier?: CopilotBudgetTier | "economy";
  budget?: Budget;
  mode?: "auto" | "llm" | "rules";
}

export interface CopilotParseResponse {
  understood_intent: DesignIntent;
  intent_source: CopilotIntentSource;
  warnings: string[];
  allowed_catalog?: Record<string, string[]>;
}

export interface CopilotRequest {
  prompt: string;
  current_design: ElevationDesign;
  facade_scope?: CopilotFacadeScope;
  budget?: Budget;
  budget_tier?: CopilotBudgetTier | "economy";
  creativity_level?: CopilotCreativityLevel;
  confirmed_intent?: DesignIntent | null;
  mode?: "auto" | "llm" | "rules";
}

export interface CopilotChangeItem {
  category: string;
  description: string;
  facade?: string | null;
}

export interface CopilotResponse {
  proposed_design: ElevationDesign;
  lighting_mood: CopilotLightingMood | null;
  summary: string;
  changes: CopilotChangeItem[];
  warnings: string[];
  engine: string;
  intent_source?: CopilotIntentSource;
  understood_intent?: DesignIntent | null;
}

export type PhotorealLightingMood = "daylight" | "golden_hour" | "dusk";
export type PhotorealEnvironmentPreset =
  | "indian_residential"
  | "tropical_garden"
  | "urban_modern"
  | "minimal_courtyard";

export interface PhotorealRenderRequest {
  snapshot_data_url: string;
  depth_image_base64?: string | null;
  normal_image_base64?: string | null;
  lighting_mood?: PhotorealLightingMood;
  environment_preset?: PhotorealEnvironmentPreset;
  control_strength?: number;
  custom_notes?: string | null;
}

export interface PhotorealRenderOut {
  id: string;
  elevation_id: string;
  source_snapshot_url: string;
  photoreal_url: string;
  lighting_mood: PhotorealLightingMood | string;
  environment_preset: PhotorealEnvironmentPreset | string;
  control_strength: number;
  engine: string;
  prompt_used: string;
  structure_lock_note: string;
  conditioning_maps?: string[];
  created_at: string;
}

export type StyleTransferIntensity = "subtle" | "balanced" | "bold";

export interface StyleTransferRequest {
  image_data_url: string;
  current_design: ElevationDesign;
  facade_scope?: CopilotFacadeScope;
  intensity?: StyleTransferIntensity;
}

export interface MatchedMaterial {
  zone: string;
  material_id: string;
  label: string;
  hex: string;
}

export interface StyleTransferResponse {
  extracted_palette: string[];
  inferred_style: string;
  matched_materials: MatchedMaterial[];
  proposed_design: ElevationDesign;
  lighting_mood: CopilotLightingMood;
  summary: string;
  changes: CopilotChangeItem[];
  warnings: string[];
  engine: string;
}

export type FacingDirection =
  | "North"
  | "South"
  | "East"
  | "West"
  | "North-East"
  | "South-East"
  | "South-West"
  | "North-West";

export type ClimateZone = "hot_humid" | "hot_dry" | "composite" | "moderate";
export type AdvisorSeverity = "warning" | "tip" | "info";

export interface FacadeAdvisorRequest {
  current_design: ElevationDesign;
  facing_direction?: FacingDirection;
  climate_zone?: ClimateZone;
}

export interface AdvisorRecommendation {
  id: string;
  severity: AdvisorSeverity;
  title: string;
  reason: string;
  quick_fix_prompt: string | null;
}

export interface FacadeAdvisorResponse {
  sun_shading_score: number;
  visual_balance_score: number;
  finish_tier: "Economy" | "Standard" | "Luxury";
  summary: string;
  recommendations: AdvisorRecommendation[];
}

export interface Elevation {
  id: string;
  project_id: string;
  structure_version_id: string;
  structure_version_number: number | null;
  structure_outdated: boolean;
  requires_review?: boolean;
  name: string;
  style: string;
  status: ElevationStatus;
  shared: boolean;
  is_favorite: boolean;
  favorite_count: number;
  user_feedback?: "like" | "dislike" | null;
  current_version: ElevationVersion | null;
  version_count: number;
  created_at: string;
  updated_at: string;
}

export interface DesignChange {
  id: string;
  from_version_id: string | null;
  to_version_id: string;
  summary: string;
  diff: {
    zones: Record<string, { from: string | null; to: string }>;
    elements_added: string[];
    elements_removed: string[];
    elements_changed: string[];
    other: string[];
  };
  created_at: string;
}

export interface ElevationDetail {
  elevation: Elevation;
  versions: ElevationVersion[];
  changes: DesignChange[];
  structure: { id: string; version_number: number; geometry: StructureGeometry; status: string };
  project: { id: string; name: string; allow_customer_downloads: boolean };
}

export interface StyleInfo {
  key: string;
  label: string;
  treatments: string[];
  default_budget: Budget;
  balcony: BalconyStyle;
}

export type ColourMood = "light" | "dark" | "warm" | "earthy";
export type StylePackId =
  | "tamil_traditional_inspired"
  | "modern_indian_minimal"
  | "contemporary_box"
  | "colonial_arch";

export interface StylePackInfo {
  id: StylePackId | string;
  name: string;
  description: string;
}

export interface RecipeCatalogSummary {
  total: number;
  styles: number;
  style_packs?: StylePackInfo[];
  dimensions: string[];
}

export interface GeneratePreferences {
  palette?: Record<string, string>;
  materials?: Partial<Record<Zone, string>>;
  facade_zones?: Partial<Record<Facade, Partial<Record<Zone, string>>>>;
  budget?: Budget;
  budget_tier?: Budget;
  floors?: number;
  facing?: FacingDirection;
  colour_mood?: ColourMood;
  balcony?: "yes" | "no" | "any";
  style_pack?: StylePackId;
  balcony_treatment?: BalconyStyle;
  facade_treatment?: string;
  lighting?: Partial<Lighting>;
  notes?: string;
}

export interface ElevationFeedbackResponse {
  id: string;
  elevation_id: string;
  recipe_id?: string | null;
  value: "like" | "dislike";
  created_at: string;
}

export interface DesignTemplate {
  id: string;
  owner_id: string;
  name: string;
  recipe_params: Record<string, unknown>;
  zone_choices: Record<string, unknown>;
  custom_elements: Record<string, unknown>[];
  created_at: string;
}

export interface ApplyTemplateResponse {
  elevation: Elevation;
  version: ElevationVersion;
  dropped: DroppedElementItem[];
}

export interface Material {
  id: string;
  code: string;
  name: string;
  category: string;
  color_hex: string;
  roughness: number;
  metalness: number;
  opacity: number;
  texture: string;
  texture_scale: number;
  cost_tier: string;
  description: string | null;
  is_active: boolean;
}

export type JobStatus = "queued" | "running" | "succeeded" | "failed" | "cancelled";
export interface GenerationJob {
  id: string;
  project_id: string;
  requested_by: string;
  kind: "structure_analysis" | "elevation_batch" | "concept_render";
  status: JobStatus;
  params: Record<string, unknown>;
  result: Record<string, unknown> | null;
  error: string | null;
  progress: number;
  attempts: number;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
}

export interface Comment {
  id: string;
  project_id: string;
  elevation_id: string | null;
  elevation_version_id: string | null;
  author_id: string;
  author_name: string;
  author_role: Role | "";
  kind: "comment" | "modification_request";
  body: string;
  status: "open" | "resolved";
  created_at: string;
  resolved_at: string | null;
}

export interface Approval {
  id: string;
  elevation_id: string;
  elevation_name: string;
  elevation_version_id: string;
  decision: "approved" | "rejected";
  note: string | null;
  by: string;
  created_at: string;
}

export interface Notification {
  id: string;
  type: string;
  title: string;
  body: string;
  link: string | null;
  project_id: string | null;
  read_at: string | null;
  created_at: string;
}

export interface ActivityItem {
  id: string;
  action: string;
  entity_type: string;
  entity_id?: string | null;
  project_id?: string | null;
  details: Record<string, unknown>;
  actor_name: string;
  created_at: string;
  ip_address?: string | null;
}

export interface DashboardData {
  stats: {
    total_projects: number;
    active_projects: number;
    completed_projects: number;
    total_customers: number;
    generated_elevations: number;
    awaiting_decision: number;
  };
  recent_projects: Project[];
  recent_activity: ActivityItem[];
}

export interface Plan {
  id: string;
  code: string;
  name: string;
  monthly_generation_limit: number;
  max_projects: number;
  price_cents: number;
  is_active: boolean;
}

export interface Issue {
  id: string;
  subject: string;
  body: string;
  status: "open" | "in_progress" | "resolved";
  admin_note: string | null;
  project_id: string | null;
  reporter: string;
  reporter_email: string;
  created_at: string;
  updated_at: string;
}

export interface ApiErrorBody {
  error: { code: string; message: string; details: Record<string, unknown> };
}

export type CustomizeZoneId =
  | "ground_floor"
  | "entrance"
  | "windows"
  | "balcony"
  | "parapet"
  | "roof"
  | "columns";

export interface ZoneOption {
  id: string;
  label: string;
  description: string;
  budget_tier: "low" | "medium" | "high";
  preview_symbol: string;
  preview_swatch: string;
}

export interface ZoneDefinition {
  id: CustomizeZoneId;
  label: string;
  description: string;
  band_rule: string;
  design_zones: string[];
  controlled_types: string[];
  options: ZoneOption[];
}

export interface ApplyZoneRequest {
  zone: CustomizeZoneId;
  option_id: string;
  facade?: "front" | "all";
}

export interface MixDesignsRequest {
  base_id: string;
  donor_id: string;
  zones: CustomizeZoneId[];
  facade?: "front" | "all";
}

export interface DroppedElementItem {
  reason: string;
  element: DesignElement | Record<string, unknown>;
}

export interface MixDesignsResponse {
  version: ElevationVersion;
  dropped: DroppedElementItem[];
}

// ------------------------------------------------------------------ interior 3D studio
export type StudioViewMode = "outside" | "inside";

export type InteriorRoomType = "living" | "bedroom" | "kitchen" | "bath" | "foyer" | "study";

export type InteriorSymbolCategory =
  | "Living & Seating"
  | "Bedroom & Storage"
  | "Kitchen & Dining"
  | "Bath & Utility"
  | "Lighting & Decor";

export type InteriorSymbolId =
  | "sofa_l_shape"
  | "bed_queen"
  | "bed_king"
  | "dining_table_4"
  | "dining_table_6"
  | "kitchen_counter_l"
  | "wardrobe_sliding"
  | "tv_unit_console"
  | "study_desk_chair"
  | "pooja_mandap_unit"
  | "bathroom_vanity_wc"
  | "coffee_table"
  | "indoor_planter_ficus"
  | "ceiling_fan_modern"
  | "chandelier_warm"
  | "staircase_wooden"
  | "wash_basin_mirror"
  | "shoe_rack_entry"
  | "bookshelf_tall"
  | "rug_woven_area";

export interface InteriorSymbolSpec {
  id: InteriorSymbolId;
  label: string;
  category: InteriorSymbolCategory;
  width: number;
  depth: number;
  height: number;
  default_material: string;
  floor_hugging: boolean;
  ceiling_mounted: boolean;
  description: string;
}

export interface InteriorRoom {
  id: string;
  name: string;
  floor: number;
  room_type: InteriorRoomType;
  x: number;
  z: number;
  width: number;
  depth: number;
  wall_paint: string;
  flooring: string;
}

export interface InteriorElement {
  id: string;
  symbol_id: InteriorSymbolId;
  room_id?: string | null;
  floor: number;
  x_m: number;
  z_m: number;
  width: number;
  depth: number;
  height: number;
  rotation_deg: number;
  material?: string | null;
  color?: string | null;
  visible?: boolean;
  locked?: boolean;
}

export interface InteriorDesign {
  id: string;
  project_id: string;
  structure_version_id: string;
  rooms: InteriorRoom[];
  elements: InteriorElement[];
  updated_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface InteriorCatalog {
  categories: InteriorSymbolCategory[];
  symbols: InteriorSymbolSpec[];
  materials: Material[];
  furnish_presets: ("Warm Modern Indian" | "Chettinad Classic" | "Minimalist Studio")[];
}

export interface InteriorAiFurnishResponse {
  interior: InteriorDesign;
  summary: string;
}
