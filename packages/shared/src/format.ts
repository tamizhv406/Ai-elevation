// Display helpers shared by web and mobile.
import type { ElevationStatus, Provenance, ProjectStatus } from "./types";

export const PROVENANCE_LABEL: Record<Provenance, string> = {
  user_confirmed: "Confirmed",
  measured: "Measured",
  model_import: "From 3D model",
  inferred: "Inferred",
};

export const PROVENANCE_HELP: Record<Provenance, string> = {
  user_confirmed: "Entered or confirmed by the designer",
  measured: "Measured from a calibrated source",
  model_import: "Read from the uploaded 3D model",
  inferred: "Estimated by analysis — verify before relying on it",
};

export const PROJECT_STATUS_LABEL: Record<ProjectStatus, string> = {
  draft: "Draft",
  structure_review: "Structure review",
  designing: "Designing",
  shared: "Shared",
  approved: "Approved",
  completed: "Completed",
  archived: "Archived",
};

export const ELEVATION_STATUS_LABEL: Record<ElevationStatus, string> = {
  draft: "Draft",
  shared: "Awaiting decision",
  changes_requested: "Changes requested",
  approved: "Approved",
  rejected: "Rejected",
};

export const ZONE_LABEL: Record<string, string> = {
  walls_primary: "Main walls",
  walls_secondary: "Ground-floor walls",
  accent: "Accent",
  plinth: "Plinth",
  parapet: "Parapet",
  window_frames: "Window frames",
  glass: "Glazing",
  railing: "Railings",
  roof: "Roof",
  door: "Doors",
  trim: "Trim & slab edges",
};

export const ELEMENT_LABEL: Record<string, string> = {
  vertical_fins: "Vertical fins",
  horizontal_louvers: "Horizontal louvres",
  cladding_panel: "Cladding panel",
  frame_box: "Box frame",
  cornice: "Cornice",
  canopy: "Canopy / chajja",
  pergola: "Pergola",
  jaali_screen: "Jaali screen",
  pilaster: "Pilaster",
  band: "Floor band",
  planter_box: "Planter box",
  exterior_light: "Exterior sconce / light",
  feature_wall: "Feature wall",
  parapet_decor: "Parapet screen / coping",
  arched_portal: "Arched Entry Portal",
  wall_sconce: "Up/Down Wall Washer Sconce",
  cnc_screen: "CNC Laser-Cut Metal Screen",
  sloped_chajja: "Sloped Rain Chajja Hood",
  corner_pilaster: "Stone Corner Pilaster",
  green_wall: "Vertical Garden Panel",
  nameplate_plaque: "House Nameplate",
  compound_wall_gate: "Compound Wall & Sliding Main Gate",
  parking_pergola: "Car Parking Pergola Shed",
  rooftop_solar_array: "Rooftop Solar Panel Array",
  water_tank_screen: "Concealed Water Tank Louver Box",
  ac_louver_screen: "AC Outdoor Unit Louver Screen",
  balcony_planter_greens: "Balcony Planter Box with Greens",
  gate_pillar_lamp: "Gate Pillar Lamp & House Nameplate",
};

export const BUILDING_TYPE_LABEL: Record<string, string> = {
  residential: "Residential house",
  villa: "Villa",
  apartment: "Apartment building",
  commercial: "Commercial",
  mixed_use: "Mixed use",
  office: "Office",
  retail: "Retail",
  institutional: "Institutional",
  other: "Other",
};

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function formatMetres(v: number | null | undefined, digits = 2): string {
  return v === null || v === undefined ? "—" : `${v.toFixed(digits)} m`;
}

export function formatDate(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

export function formatDateTime(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

export function timeAgo(iso: string, now: number = Date.now()): string {
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 60) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  if (d < 30) return `${d} d ago`;
  return formatDate(iso);
}

const ACTION_LABEL: Record<string, string> = {
  "project.created": "created the project",
  "project.updated": "updated project details",
  "project.shared": "shared the project with the customer",
  "project.unshared": "revoked customer access",
  "project.exported": "exported a presentation",
  "input.uploaded": "uploaded a file",
  "input.deleted": "removed a file",
  "structure.draft_created": "created a structure draft",
  "structure.saved": "saved structure changes",
  "structure.confirmed": "confirmed the building structure",
  "elevations.requested": "requested new elevation concepts",
  "elevations.generated": "generated elevation concepts",
  "elevation.version_saved": "saved a new design version",
  "elevation.shared": "shared a design",
  "elevation.deleted": "deleted a design",
  "elevation.approved": "approved a design",
  "elevation.rejected": "rejected a design",
  "elevation.reopened": "reopened a design",
  "comment.created": "commented",
  "comment.resolved": "resolved a comment",
  "modification.requested": "requested a modification",
  "customer.created": "added a customer",
  "customer.updated": "updated a customer",
  "customer.invited": "invited a customer to the portal",
  "auth.login": "signed in",
  "auth.register": "registered",
};

export function describeAction(action: string): string {
  return ACTION_LABEL[action] ?? action.replace(/[._]/g, " ");
}

export function slugStyle(key: string): string {
  return key.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}
