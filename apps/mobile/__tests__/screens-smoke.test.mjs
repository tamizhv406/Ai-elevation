import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

const MOBILE_ROOT = path.resolve(import.meta.dirname, "..");
const readRel = (rel) => fs.readFileSync(path.join(MOBILE_ROOT, rel), "utf8");

describe("mobile parity routes and viewer smoke checks", () => {
  it("wires registration screen from login and root layout", () => {
    assert.equal(fs.existsSync(path.join(MOBILE_ROOT, "src/app/register.tsx")), true);
    const login = readRel("src/app/login.tsx");
    const layout = readRel("src/app/_layout.tsx");
    assert.match(login, /\/register/);
    assert.match(layout, /name="register"/);
  });

  it("wires structure review screen from project detail and root layout", () => {
    assert.equal(fs.existsSync(path.join(MOBILE_ROOT, "src/app/project/structure.tsx")), true);
    const projectScreen = readRel("src/app/project/[id].tsx");
    const layout = readRel("src/app/_layout.tsx");
    assert.match(projectScreen, /\/project\/structure/);
    assert.match(layout, /name="project\/structure"/);
  });

  it("wires PDF page_number upload selector and 3D shadows + ImportedModelViewer", () => {
    const upload = readRel("src/app/project/upload.tsx");
    const media = readRel("src/lib/media.ts");
    const modelViewer = readRel("src/components/model-viewer.tsx");
    const projectScreen = readRel("src/app/project/[id].tsx");

    assert.match(upload, /pageNumber/);
    assert.match(upload, /ImportedModelViewer/);
    assert.match(media, /page_number/);
    assert.match(modelViewer, /shadowMap\.enabled/);
    assert.match(modelViewer, /castShadow/);
    assert.match(modelViewer, /receiveShadow/);
    assert.match(projectScreen, /ImportedModelViewer/);
  });

  it("wires Elevation Generation and AI Studio (Copilot, Advisor, Photoreal) and realtime hooks", () => {
    const projectScreen = readRel("src/app/project/[id].tsx");
    const elevationScreen = readRel("src/app/elevation/[id].tsx");
    const tabsLayout = readRel("src/app/(tabs)/_layout.tsx");
    const notifications = readRel("src/app/(tabs)/notifications.tsx");

    assert.match(projectScreen, /api\.elevations\.generate/);
    assert.match(projectScreen, /useJobStream/);
    assert.match(elevationScreen, /api\.elevations\.copilot/);
    assert.match(elevationScreen, /api\.elevations\.advisor/);
    assert.match(elevationScreen, /api\.elevations\.photorealRender/);
    assert.match(tabsLayout, /useRealtimeNotifications/);
    assert.match(notifications, /useRealtimeNotifications/);
  });

  it("wires mobile PhotoBoxEditor with type chips, 5 cm step controls, and scale form", () => {
    const photoEditor = readRel("src/components/photo-box-editor.tsx");
    const structureScreen = readRel("src/app/project/structure.tsx");
    const projectScreen = readRel("src/app/project/[id].tsx");

    assert.match(photoEditor, /updatePhotoCorrections/);
    assert.match(photoEditor, /Window/);
    assert.match(photoEditor, /Door/);
    assert.match(photoEditor, /Balcony/);
    assert.match(photoEditor, /-5 cm/);
    assert.match(photoEditor, /\+5 cm/);
    assert.match(photoEditor, /Tell me one real size/);
    assert.match(photoEditor, /Save & Re-Sync 3D/);
    assert.match(structureScreen, /PhotoBoxEditor/);
    assert.match(projectScreen, /Edit boxes & real size/);
  });

  it("wires mobile 2D Facade Editor, Element Bottom Sheet, +Add picker, and designer-only Edit tab", () => {
    const editor2d = readRel("src/components/facade-editor-2d.tsx");
    const sheet = readRel("src/components/facade-element-sheet.tsx");
    const workbench = readRel("src/components/facade-edit-workbench.tsx");
    const elevScreen = readRel("src/app/elevation/[id].tsx");

    assert.match(editor2d, /react-native-svg/);
    assert.match(editor2d, /onResponderMove/);
    assert.match(editor2d, /Back/);
    assert.match(sheet, /5 cm/);
    assert.match(sheet, /Change style/);
    assert.match(sheet, /Duplicate/);
    assert.match(workbench, /SYMBOL_CATEGORIES/);
    assert.match(workbench, /\+ Add/);
    assert.match(workbench, /Customize Zones/);
    assert.match(workbench, /getZoneOptions/);
    assert.match(workbench, /applyZone/);
    assert.match(workbench, /3D preview/);
    assert.match(elevScreen, /FacadeEditWorkbench/);
    assert.match(elevScreen, /onZoneApplied/);
    assert.match(elevScreen, /saveAsTemplate/);
    assert.match(elevScreen, /submitFeedback/);
    assert.match(elevScreen, /I understood:/);
    assert.match(elevScreen, /AI Intent/);
    assert.match(elevScreen, /!isCustomer && <Chip label="Edit"/);
  });

  it("wires mobile gallery filter chips, Like/Dislike buttons, and My templates list/apply", () => {
    const projectScreen = readRel("src/app/project/[id].tsx");
    assert.match(projectScreen, /MOBILE_FILTERS/);
    assert.match(projectScreen, /submitFeedback/);
    assert.match(projectScreen, /listTemplates/);
    assert.match(projectScreen, /applyTemplate/);
    assert.match(projectScreen, /My templates/);
  });

  it("wires mobile Outside / Inside dollhouse view toggle and interior subgroup rendering", () => {
    const modelViewer = readRel("src/components/model-viewer.tsx");
    const elevScreen = readRel("src/app/elevation/[id].tsx");

    assert.match(modelViewer, /buildInteriorSubgroup/);
    assert.match(modelViewer, /INTERIOR_FALLBACK_MATERIALS/);
    assert.match(modelViewer, /Inside interior view/);
    assert.match(modelViewer, /Outside exterior view/);
    assert.match(elevScreen, /api\.interiors\.get/);
    assert.match(elevScreen, /interiorDesign=\{interiorDesign\}/);
  });
});
